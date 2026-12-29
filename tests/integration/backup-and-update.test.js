"use strict";

/**
 * A backup holds its snapshot open, and an update runs beside it: with real
 * locks, in a database of its own (made and dropped here).
 *
 * On 26/12/2026 a deploy stood still for 18 minutes on the first of these
 * (src/services/platform/lock-patience.js tells it whole). Needs DATABASE_URL
 * like every suite here, the server's superuser (the DB settings the migrator
 * uses) and a pg_dump no older than the server, on the PATH or in PG_DUMP_BIN.
 */

// The encryption is not what is tested, and `age` is not on every machine.
jest.mock("../../src/services/platform/backup-crypto.service", () => {
  const { PassThrough } = require("stream");
  return {
    encryptStream: () => {
      const through = new PassThrough();
      return { input: through, output: through, exited: Promise.resolve() };
    },
  };
});

// Lets a test stand at one exact statement of the backup's own session, and
// replace it: `before` gets each statement and returns the one that is sent.
const mockSession = { before: async (text) => text };
jest.mock("../../src/shared/db/db-outage", () => {
  const actual = jest.requireActual("../../src/shared/db/db-outage");
  return {
    ...actual,
    guardClient: (client) => {
      const guarded = actual.guardClient(client);
      const send = guarded.query.bind(guarded);
      guarded.query = async (text, params) => send(await mockSession.before(text), params);
      return guarded;
    },
  };
});

const fs = require("fs");
const os = require("os");
const path = require("path");

const d = process.env.DATABASE_URL ? describe : describe.skip;

d("a backup and an update side by side", () => {
  const { config } = require("../../src/config/env");
  const m = require("../../src/services/platform/migrator");
  const { lockPatience } = require("../../src/services/platform/lock-patience");
  const publisher = require("../../src/services/platform/standby/publisher");
  const { _internal } = require("../../src/services/platform/backup-set.service");

  const DB = `giveway_${process.pid}`;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "praxis-giveway-"));
  const clients = [];
  let watch;

  async function open(name) {
    const cli = m.client(DB, { superuser: true });
    await cli.connect();
    await cli.query("SELECT set_config('application_name', $1, false)", [name]);
    clients.push(cli);
    return cli;
  }
  async function close(cli) {
    clients.splice(clients.indexOf(cli), 1);
    await cli.end();
  }

  /** What dumpDatabase's own session does: a snapshot, and a read of `table`. */
  async function backupReads(table) {
    const cli = await open("praxis-backup-set");
    await cli.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    await cli.query(`SELECT count(*) FROM ${table}`);
    return cli;
  }

  async function until(what, sql, params) {
    for (let i = 0; i < 400; i += 1) {
      const { rows } = await watch.query(sql, params);
      if (rows[0].yes) return;
      await new Promise((r) => setTimeout(r, 25));
    }
    throw new Error(`never happened: ${what}`);
  }
  const someoneWaitsAlone = (table) =>
    until(
      `somebody waits to have ${table} alone`,
      "SELECT EXISTS (SELECT 1 FROM pg_locks WHERE relation = $1::regclass AND mode = 'AccessExclusiveLock' AND NOT granted) AS yes",
      [table],
    );

  const file = (name, sql) => {
    const p = path.join(dir, name);
    fs.writeFileSync(p, sql);
    return p;
  };
  const update = async (files, patience) => {
    const cli = await open("praxis-update");
    try {
      return await m.applyTracked(cli, files, { scope: "db", patience });
    } finally {
      await close(cli);
    }
  };
  const hasColumn = async (table, column) =>
    (
      await watch.query(
        "SELECT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = $1::regclass AND attname = $2 AND NOT attisdropped) AS yes",
        [table, column],
      )
    ).rows[0].yes;
  const recorded = async (name) =>
    (await watch.query("SELECT count(*)::int AS n FROM public.schema_migration WHERE filename LIKE '%' || $1", [name])).rows[0].n;

  beforeAll(async () => {
    await m.ensureDatabase(DB);
    watch = await open("watch");
    await update([
      file("01.sql", "CREATE TABLE a_first (id int PRIMARY KEY, n int); INSERT INTO a_first VALUES (1, 1);"),
      file("02.sql", "CREATE TABLE z_last (id int PRIMARY KEY);"),
    ]);
  }, 60_000);

  afterAll(async () => {
    for (const cli of [...clients]) await close(cli).catch(() => {});
    const admin = m.client("postgres", { superuser: true });
    await admin.connect();
    await admin.query(`DROP DATABASE IF EXISTS "${DB}" WITH (FORCE)`);
    await admin.end();
    fs.rmSync(dir, { recursive: true, force: true });
  }, 60_000);

  test("a backup that has read the list of updates does not stop the next update", async () => {
    const backup = await backupReads("public.schema_migration");
    const patience = lockPatience({ lockMs: 300, pauseMs: 50, totalMs: 3_000 });
    expect(await update([file("03.sql", "CREATE TABLE brand_new (id int PRIMARY KEY);")], patience)).toBe(1);
    expect(patience.leftMs).toBe(3_000); // it never had to wait
    await close(backup);
  }, 30_000);

  test("an update that needs a table the backup reads lets people through, and ends once the backup has", async () => {
    const backup = await backupReads("a_first");
    const person = await open("person");
    const change = update(
      [file("04.sql", "ALTER TABLE a_first ADD COLUMN added int;")],
      lockPatience({ lockMs: 500, pauseMs: 300, totalMs: 20_000 }),
    );
    await someoneWaitsAlone("a_first");
    // Queued behind the update, and answered while the backup still runs.
    await person.query("SELECT count(*) FROM a_first");
    expect(await hasColumn("a_first", "added")).toBe(false);
    await backup.query("COMMIT");
    expect(await change).toBe(1);
    expect(await hasColumn("a_first", "added")).toBe(true);
    expect(await recorded("04.sql")).toBe(1);
    await close(backup);
    await close(person);
  }, 40_000);

  test("an update that never gets the table stops, says who has it, and leaves nothing behind", async () => {
    const backup = await backupReads("a_first");
    await expect(
      update(
        [file("05.sql", "CREATE TABLE half_done (id int PRIMARY KEY); ALTER TABLE a_first ADD COLUMN never int;")],
        lockPatience({ lockMs: 300, pauseMs: 100, totalMs: 2_500 }),
      ),
    ).rejects.toThrow(/05\.sql needs a table for itself.*Nothing of it was applied.*praxis-backup-set since/);
    expect((await watch.query("SELECT to_regclass('public.half_done') IS NULL AS gone")).rows[0].gone).toBe(true);
    expect(await recorded("05.sql")).toBe(0);
    await close(backup);
  }, 30_000);

  test("a change inside a block that catches every error is made, not skipped", async () => {
    const backup = await backupReads("a_first");
    const change = update(
      [file("06.sql", "DO $$ BEGIN ALTER TABLE a_first ADD COLUMN quiet int; EXCEPTION WHEN OTHERS THEN NULL; END $$;")],
      lockPatience({ lockMs: 200, pauseMs: 50, totalMs: 10_000 }),
    );
    await someoneWaitsAlone("a_first");
    await new Promise((r) => setTimeout(r, 600)); // three times the limit
    await backup.query("COMMIT");
    expect(await change).toBe(1);
    expect(await hasColumn("a_first", "quiet")).toBe(true);
    await close(backup);
  }, 30_000);

  test("the live copy's step only looks when nothing has to change, and gives way when something has", async () => {
    await publisher.ensureDatabase(DB);
    const right = "SELECT tgenabled = 'A' AS yes FROM pg_trigger WHERE tgrelid = 'praxis_standby.ddl_log'::regclass AND tgname = 'replay'";
    expect((await watch.query(right)).rows).toEqual([{ yes: true }]);

    let backup = await backupReads("praxis_standby.ddl_log");
    const patience = lockPatience({ lockMs: 300, pauseMs: 50, totalMs: 3_000 });
    await publisher.ensureDatabase(DB, { patience });
    expect(patience.leftMs).toBe(3_000);
    await close(backup);

    await watch.query("ALTER TABLE praxis_standby.ddl_log DISABLE TRIGGER replay");
    backup = await backupReads("praxis_standby.ddl_log");
    const step = publisher.ensureDatabase(DB, { patience: lockPatience({ lockMs: 300, pauseMs: 100, totalMs: 20_000 }) });
    await someoneWaitsAlone("praxis_standby.ddl_log");
    await backup.query("COMMIT");
    await step;
    expect((await watch.query(right)).rows).toEqual([{ yes: true }]);
    await close(backup);
  }, 60_000);

  describe("the backup's own half", () => {
    const conn = {
      host: config.TENANT_DB_HOST_DEFAULT,
      port: config.TENANT_DB_PORT_DEFAULT,
      user: config.TENANT_DB_SUPERUSER,
      password: config.TENANT_DB_SUPERUSER_PASSWORD,
      database: DB,
    };

    /** Every statement of the backup's session, and `at(text)` before each. */
    function listen(at) {
      const said = [];
      mockSession.before = async (text) => {
        if (/pg_export_snapshot|pg_relation_size|count\(\*\)::bigint/.test(text)) said.push(text);
        return (await at(text, said)) || text;
      };
      return { said, tries: () => said.filter((t) => /pg_export_snapshot/.test(t)).length };
    }
    afterEach(() => {
      mockSession.before = async (text) => text;
    });

    test("caught between its own session and a change, it lets go, and the next try has the change in it", async () => {
      const dest = path.join(dir, "whole.dump");
      const change = await open("change"); // no time limit of its own, like one made by hand
      let alone = null;
      // z_last is counted last: by then the session holds a_first, and pg_dump
      // has not begun. The change is put in the queue exactly there.
      const session = listen(async (text) => {
        if (alone || !/count\(\*\)::bigint.*"public"\."z_last"/.test(text)) return;
        await change.query("BEGIN");
        alone = change.query("LOCK TABLE a_first IN ACCESS EXCLUSIVE MODE");
        await someoneWaitsAlone("a_first");
      });
      const dump = _internal.dumpDatabase(conn, "unused", dest, { tries: 4, pauseMs: 300, lockWaitMs: 2_000 });
      dump.catch(() => {}); // awaited below
      for (let i = 0; i < 400 && !alone; i += 1) await new Promise((r) => setTimeout(r, 25));

      await alone; // only the backup letting go can end this wait
      await change.query("INSERT INTO a_first (id, n) VALUES (2, 2)");
      await change.query("COMMIT");

      const out = await dump;
      expect(session.tries()).toBe(2);
      expect(out.tables["public.a_first"]).toBe(2);
      expect(out.bytes).toBe(fs.statSync(dest).size);
      expect(fs.readFileSync(dest).subarray(0, 5).toString()).toBe("PGDMP");
      await close(change);
    }, 60_000);

    test("asked to stop while pg_dump waits, it lets go of everything at once (fault 10197f7c)", async () => {
      const dest = path.join(dir, "stopped.dump");
      const change = await open("change");
      const stop = new AbortController();
      let alone = null;
      const session = listen(async (text) => {
        if (alone || !/count\(\*\)::bigint.*"public"\."z_last"/.test(text)) return;
        await change.query("BEGIN");
        alone = change.query("LOCK TABLE a_first IN ACCESS EXCLUSIVE MODE");
        await someoneWaitsAlone("a_first");
      });
      const dump = _internal.dumpDatabase(conn, "unused", dest, { tries: 4, pauseMs: 20_000, lockWaitMs: 8_000, signal: stop.signal });
      const ended = dump.then(() => null, (err) => err);
      await until(
        "pg_dump waits for the table",
        "SELECT EXISTS (SELECT 1 FROM pg_locks WHERE relation = 'a_first'::regclass AND mode = 'AccessShareLock' AND NOT granted) AS yes",
      );
      stop.abort();
      expect((await ended).name).toBe("BackupInterrupted");
      expect(session.tries()).toBe(1);
      expect(fs.existsSync(dest)).toBe(false);
      expect(fs.existsSync(`${dest}.partial`)).toBe(false);
      await alone; // the snapshot and every table went with it
      await change.query("ROLLBACK");
      await until("neither session is left", "SELECT NOT EXISTS (SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND application_name IN ('praxis-backup-set', 'pg_dump')) AS yes");
      await close(change);
    }, 60_000);

    test("a table held alone while the sizes are measured is a reason to start again, not a broken dump", async () => {
      const change = await open("change");
      await change.query("BEGIN");
      await change.query("LOCK TABLE a_first IN ACCESS EXCLUSIVE MODE");
      const session = listen(async (text, said) => {
        // The change ends just before the second try.
        if (/pg_export_snapshot/.test(text) && said.length > 1) await change.query("COMMIT");
      });
      const out = await _internal.dumpDatabase(conn, "unused", path.join(dir, "measured.dump"), {
        tries: 3, pauseMs: 50, lockWaitMs: 400,
      });
      expect(session.tries()).toBe(2);
      // The first try ended at the measuring: nothing was counted in it.
      const first = session.said.slice(0, session.said.findIndex((t, i) => i > 0 && /pg_export_snapshot/.test(t)));
      expect(first.some((t) => /pg_relation_size/.test(t))).toBe(true);
      expect(first.some((t) => /count\(/.test(t))).toBe(false);
      expect(out.largest.table).not.toBeNull();
      expect(out.tables["public.a_first"]).toBe(2);
      await close(change);
    }, 30_000);

    test("sizes that cannot be measured cost only the sizes: the dump goes on", async () => {
      const session = listen(async (text) => (/pg_relation_size/.test(text) ? "SELECT 1 / 0 AS n" : null));
      const dest = path.join(dir, "unmeasured.dump");
      const out = await _internal.dumpDatabase(conn, "unused", dest, { tries: 3, pauseMs: 50, lockWaitMs: 2_000 });
      expect(session.tries()).toBe(1);
      expect(out.largest).toBeNull();
      expect(out.tables["public.a_first"]).toBe(2);
      expect(fs.readFileSync(dest).subarray(0, 5).toString()).toBe("PGDMP");
    }, 30_000);

    test("a change that never ends: it fails with the reason and leaves no half file", async () => {
      const dest = path.join(dir, "none.dump");
      const change = await open("change");
      await change.query("BEGIN");
      await change.query("LOCK TABLE a_first IN ACCESS EXCLUSIVE MODE");
      await expect(
        _internal.dumpDatabase(conn, "unused", dest, { tries: 2, pauseMs: 50, lockWaitMs: 300 }),
      ).rejects.toThrow(/during all 2 tries, so it was not backed up/);
      expect(fs.existsSync(dest)).toBe(false);
      expect(fs.existsSync(`${dest}.partial`)).toBe(false);
      await close(change);
    }, 30_000);
  });
});
