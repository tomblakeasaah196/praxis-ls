"use strict";

/**
 * A backup and an update never hold each other up (26/12/2026: a deploy stood
 * still for 18 minutes). These are the rules without a database; the same with
 * real locks is in tests/integration/backup-and-update.test.js.
 */

const fs = require("fs");
const os = require("os");
const path = require("path");

const m = require("../../src/services/platform/migrator");
const { lockPatience, inPatientTransaction, ALLOWANCE } = require("../../src/services/platform/lock-patience");
const objects = require("../../src/services/platform/standby/objects");
const { _internal } = require("../../src/services/platform/backup-set.service");

const busy = () => Object.assign(new Error("canceling statement due to lock timeout"), { code: "55P03" });

/** A client that remembers what it was asked; `answer(sql)` may throw or give rows. */
function fakeClient(answer = () => []) {
  const sql = [];
  return {
    sql,
    count: (re) => sql.filter((s) => re.test(s)).length,
    async query(text) {
      sql.push(text);
      return { rows: answer(text) || [] };
    },
  };
}

describe("waiting for a busy table", () => {
  const quick = (over) => lockPatience({ lockMs: 50, pauseMs: 1, totalMs: 5_000, ...over });

  test("a try that finds it busy is rolled back whole, then the work runs again", async () => {
    const cli = fakeClient();
    let calls = 0;
    const out = await inPatientTransaction(cli, async () => {
      calls += 1;
      if (calls < 3) throw busy();
      return "done";
    }, { patience: quick() });

    expect(out).toBe("done");
    expect(cli.count(/^BEGIN$/)).toBe(3);
    expect(cli.count(/^SET LOCAL lock_timeout = 50$/)).toBe(3);
    expect(cli.count(/^ROLLBACK$/)).toBe(2);
    expect(cli.count(/^COMMIT$/)).toBe(1);
  });

  test("any other error stops at once: a wrong migration is not tried again", async () => {
    const cli = fakeClient();
    const wrong = Object.assign(new Error("column does not exist"), { code: "42703" });
    await expect(inPatientTransaction(cli, async () => { throw wrong; }, { patience: quick() })).rejects.toBe(wrong);
    expect(cli.count(/^BEGIN$/)).toBe(1);
    expect(cli.count(/^ROLLBACK$/)).toBe(1);
  });

  test("when its time is up it says what was busy, who had it open, and that nothing was applied", async () => {
    const cli = fakeClient((sql) => (/pg_stat_activity/.test(sql) ? [{ name: "praxis-backup-set", since: "19:01" }] : []));
    const run = inPatientTransaction(cli, async () => { throw busy(); }, {
      patience: quick({ totalMs: 3 }),
      what: "tenant/9999_example.sql",
    });
    await expect(run).rejects.toThrow(
      /tenant\/9999_example\.sql needs a table for itself.*Nothing of it was applied.*praxis-backup-set since 19:01 UTC/,
    );
    expect(cli.count(/^COMMIT$/)).toBe(0);
  });

  test("the allowance is shared, so ten busy files do not wait ten times as long", async () => {
    const patience = quick({ pauseMs: 2, totalMs: 1_000 });
    const once = () => {
      let first = true;
      return async () => { if (first) { first = false; throw busy(); } };
    };
    await inPatientTransaction(fakeClient(), once(), { patience });
    const left = patience.leftMs;
    expect(left).toBeLessThan(1_000);
    await inPatientTransaction(fakeClient(), once(), { patience });
    expect(patience.leftMs).toBeLessThan(left);
  });
});

describe("what a deploy may spend waiting", () => {
  const MINUTE = 60_000;

  test("half of its 30 minutes in all, and longer than a round of backups for the companies", () => {
    expect(ALLOWANCE.platform + ALLOWANCE.companies + ALLOWANCE.liveCopy).toBeLessThanOrEqual(15 * MINUTE);
    expect(ALLOWANCE.companies).toBeGreaterThan(7 * MINUTE);
    // A step that names no allowance gets no more than the largest one.
    expect(lockPatience().totalMs).toBe(ALLOWANCE.companies);
  });
});

describe("the live copy's step", () => {
  afterEach(() => {
    jest.restoreAllMocks();
    jest.resetModules();
  });

  test("never fails the deploy, and says in Faults which database it could not prepare", async () => {
    jest.resetModules();
    const report = jest.fn().mockResolvedValue({ reported: true });
    jest.doMock("../../src/config/env", () => ({ config: { STANDBY_PUBLISH: true } }));
    jest.doMock("../../src/services/platform/standby/publisher", () => ({
      ensureAll: async () => ({
        role: { role: true },
        results: [{ db: "tenant_one", ok: true }, { db: "tenant_two", ok: false, error: "kept it busy" }],
      }),
    }));
    jest.doMock("../../src/shared/observability/error-reporter", () => ({ report }));
    jest.doMock("../../src/shared/observability/shutdown-flush", () => ({ flushTelemetry: async () => {} }));
    jest.spyOn(console, "warn").mockImplementation(() => {});
    const code = await new Promise((resolve) => {
      jest.spyOn(process, "exit").mockImplementation(resolve);
      require("../../scripts/db/standby-publish");
    });
    expect(code).toBe(0);
    expect(report).toHaveBeenCalledTimes(1);
    const [err, meta] = report.mock.calls[0];
    expect(err.message).toContain("tenant_two");
    expect(meta).toMatchObject({ severity: "warning", route: "deploy/standby-publish", extra: { error: "kept it busy" } });
  });
});

describe("the update looks before it changes anything", () => {
  test("a ledger that has its columns is only read", async () => {
    const cli = fakeClient(() => [{ has_table: true, has_hash: true }]);
    await m.ensureLedger(cli);
    expect(cli.sql).toHaveLength(1);
    expect(cli.sql[0]).toMatch(/^SELECT/);
  });

  test("a new database gets the whole ledger, the hash included, in one go", async () => {
    const cli = fakeClient(() => [{ has_table: false, has_hash: false }]);
    await m.ensureLedger(cli);
    expect(cli.count(/CREATE TABLE IF NOT EXISTS public\.schema_migration .*sha256 text/)).toBe(1);
    expect(cli.count(/ALTER TABLE/)).toBe(0);
  });

  test("an old ledger gains the column with a limit on the wait, and inside the caller's transaction without one", async () => {
    const old = () => [{ has_table: true, has_hash: false }];
    const own = fakeClient(old);
    await m.ensureLedger(own);
    expect(own.count(/^SET LOCAL lock_timeout/)).toBe(1);
    expect(own.count(/ALTER TABLE public\.schema_migration ADD COLUMN/)).toBe(1);

    const caller = fakeClient(old);
    await m.ensureLedger(caller, { ownTransaction: false });
    expect(caller.count(/^(BEGIN|COMMIT|SET LOCAL)/)).toBe(0);
    expect(caller.count(/ALTER TABLE public\.schema_migration ADD COLUMN/)).toBe(1);
  });

  test("the live copy's trigger is only made again when it is not already right", () => {
    const sql = objects.COMMON_SQL;
    const at = sql.indexOf("DROP TRIGGER IF EXISTS replay");
    expect(sql.indexOf("DROP TRIGGER IF EXISTS replay", at + 1)).toBe(-1);
    expect(sql.slice(at - 420, at)).toMatch(/IF NOT EXISTS \(SELECT 1 FROM pg_trigger[\s\S]*tgenabled = 'A'\) THEN\s+$/);
  });
});

describe("a statement that catches every error", () => {
  const run = async (statement, opts) => {
    const cli = fakeClient();
    await m.runFileSql(cli, statement, null, opts);
    return cli.sql;
  };
  const CATCHES = "DO $$ BEGIN ALTER TABLE a ADD b int; EXCEPTION WHEN OTHERS THEN NULL; END $$;";

  test("has no time limit, or the limit would be swallowed and the file recorded as applied", async () => {
    const sql = await run(`${CATCHES}\nALTER TABLE a ADD c int;`, { lockMs: 3000 });
    expect(sql[0]).toBe("SET LOCAL lock_timeout = 0");
    expect(sql[1]).toContain("WHEN OTHERS");
    expect(sql[2]).toBe("SET LOCAL lock_timeout = 3000");
    expect(sql[3]).toContain("ADD c int");
    expect(sql).toHaveLength(4);
  });

  test("is sent as it is when the caller set no limit", async () => {
    expect(await run(CATCHES, {})).toHaveLength(1);
  });
});

describe("which failed dumps are tried again", () => {
  const { metAChange, run } = _internal;

  test("a busy table, a deadlock, and a table that went while the dump was starting", () => {
    for (const code of ["55P03", "40P01", "42P01"]) expect(metAChange(Object.assign(new Error("x"), { code }))).toBe(true);
    expect(metAChange(new Error("pg_dump exited 1: pg_dump: error: query failed: ERROR:  canceling statement due to statement timeout"))).toBe(true);
    expect(metAChange(new Error('pg_dump exited 1: pg_dump: error: query failed: ERROR:  relation "sandbox.x" does not exist'))).toBe(true);
  });

  test("never one that would fail the same way again", () => {
    expect(metAChange(new Error("pg_dump exited 1: permission denied for schema praxis_standby"))).toBe(false);
    expect(metAChange(new Error("pg_dump not found on this server"))).toBe(false);
    expect(metAChange(new Error("short write: 10 bytes streamed, 9 on disk"))).toBe(false);
    expect(metAChange(null)).toBe(false);
  });

  test("the reason survives a message longer than what is kept", async () => {
    // pg_dump names every table of the database after the reason.
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "praxis-said-"));
    const script = path.join(dir, "says.js");
    fs.writeFileSync(
      script,
      "process.stderr.write('ERROR: canceling statement due to statement timeout\\nLOCK TABLE ' + 'live.some_table, '.repeat(2000) + 'IN ACCESS SHARE MODE'); process.exitCode = 1;",
    );
    try {
      const { child, exited } = run(process.execPath, [script]);
      child.stdout.resume();
      const err = await exited.then(() => null, (e) => e);
      expect(err.message).toMatch(/exited 1: ERROR: canceling statement due to statement timeout/);
      expect(err.message).toMatch(/IN ACCESS SHARE MODE$/);
      expect(err.message.length).toBeLessThan(4_200);
      expect(metAChange(err)).toBe(true);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
