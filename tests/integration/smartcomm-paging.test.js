"use strict";
/**
 * Paging Smart Comms on the real schema (8 Dec 2026): a conversation's
 * messages and the conversation list both page, and neither drops a row at a
 * page boundary. One transaction, rolled back.
 *
 * The two boundaries that broke the obvious cursor are built on purpose:
 * messages a few hundred MICROseconds apart (JSON keeps milliseconds, so a
 * time read back off the screen compared wrong), and a forward's rows written
 * by one statement (one now(), so a strict `<` on time alone skips them).
 *
 * Runs only with DATABASE_URL pointing at a provisioned tenant; self-skips
 * otherwise, like every suite in this directory.
 */
const hasDb = !!process.env.DATABASE_URL;
const d = hasDb ? describe : describe.skip;

d("Smart Comms paging (real schema)", () => {
  let pool;
  let client;
  const repo = require("../../src/modules/smartcomm/smartcomm.repo");
  beforeAll(async () => {
    const { Pool } = require("pg");
    pool = new Pool({ connectionString: process.env.DATABASE_URL });
    client = await pool.connect();
  });
  afterAll(async () => {
    if (client) client.release();
    if (pool) await pool.end();
  });
  beforeEach(() => client.query("BEGIN"));
  afterEach(() => client.query("ROLLBACK"));

  const me = async () => {
    const tag = `${Date.now()}-${Math.random()}`;
    return (await client.query(
      "INSERT INTO app_user (email, full_name, password_hash) VALUES ($1, 'Me', 'x') RETURNING user_id",
      [`me-${tag}@example.test`],
    )).rows[0].user_id;
  };

  test("every message is on exactly one page, in order", async () => {
    const g = (await client.query("INSERT INTO comms_group (kind, name) VALUES ('PROJECT', 'ops') RETURNING group_id")).rows[0].group_id;
    await client.query(
      `INSERT INTO comms_message (group_id, body, created_at)
       SELECT $1, 'msg ' || i, timestamptz '2026-12-08 09:00:00.000100+00' + (i * interval '317 microseconds')
         FROM generate_series(1, 123) i`,
      [g],
    );
    await client.query(
      `INSERT INTO comms_message (group_id, body, created_at)
       SELECT $1, 'fwd ' || i, timestamptz '2026-12-08 09:00:00.020000+00' FROM generate_series(1, 7) i`,
      [g],
    );
    const seen = [];
    let cursor = null;
    for (let guard = 0; guard < 10; guard++) {
      const p = await repo.listMessagesPage(client, g, { limit: 50, beforeId: cursor });
      seen.unshift(...p.messages.map((m) => m.message_id));
      if (!p.hasMore) break;
      cursor = p.messages[0].message_id;
    }
    const all = (await client.query(
      "SELECT message_id FROM comms_message WHERE group_id = $1 ORDER BY created_at, message_id", [g],
    )).rows.map((r) => r.message_id);
    expect(seen).toEqual(all);
  });

  test("the list walks every conversation once, even when one moves to the top mid-walk", async () => {
    const user = await me();
    await client.query(
      `WITH g AS (
         INSERT INTO comms_group (kind, name, created_at)
         SELECT 'PROJECT', 'Room ' || i, timestamptz '2026-11-01 00:00:00.000001+00' + ((i / 3) * interval '1 minute 0.000007 second')
           FROM generate_series(1, 130) i RETURNING group_id, name)
       INSERT INTO comms_member (group_id, user_id, is_pinned) SELECT group_id, $1, name IN ('Room 7', 'Room 99') FROM g`,
      [user],
    );
    const walk = async (afterFirstPage) => {
      const got = [];
      let after = null;
      for (let n = 0; n < 10; n++) {
        const rows = await repo.listChannelsForUser(client, user, { limit: "50", ...(after ? { after } : {}) });
        got.push(...rows.map((r) => r.group_id));
        if (n === 0 && afterFirstPage) await afterFirstPage();
        if (rows.length < 50) break;
        after = rows[rows.length - 1].list_cursor;
      }
      return got;
    };
    const plain = await walk();
    expect(plain).toHaveLength(130);
    expect(new Set(plain).size).toBe(130);

    const deep = plain[120];
    const moved = await walk(() =>
      client.query("INSERT INTO comms_message (group_id, body, created_at) VALUES ($1, 'ping', now())", [deep]));
    expect(plain.filter((id) => id !== deep && !moved.includes(id))).toEqual([]);
  });

  test("a search finds any conversation, folded, with LIKE wildcards literal", async () => {
    const user = await me();
    await client.query(
      `WITH g AS (INSERT INTO comms_group (kind, name) VALUES ('PROJECT', 'Timothée Massomba'), ('PROJECT', '50%_off'), ('PROJECT', '500 off')
                  RETURNING group_id)
       INSERT INTO comms_member (group_id, user_id) SELECT group_id, $1 FROM g`,
      [user],
    );
    expect((await repo.listChannelsForUser(client, user, { q: "timothee" })).map((r) => r.name)).toEqual(["Timothée Massomba"]);
    expect((await repo.listChannelsForUser(client, user, { q: "50%_" })).map((r) => r.name)).toEqual(["50%_off"]);
  });
});
