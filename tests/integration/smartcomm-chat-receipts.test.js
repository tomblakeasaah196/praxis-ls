"use strict";
/**
 * Smart Comms chat, on the real schema (15030, owner decisions of 8 Dec 2026):
 *
 *   - the list is ordered by last ACTIVITY (a message or a call), pinned first;
 *   - a missed call counts toward the unread badge until the chat is read;
 *   - delivered and read are per-member watermarks, ticks are derived from
 *     them, and in a group they move only when EVERY member has it;
 *   - Message Info gives the exact time a person received and read a message;
 *   - an optimistic send retried with the same client_ref is one message.
 *
 * Everything runs in one transaction and is rolled back. `now()` is constant
 * inside a transaction, so every row that needs an order carries an explicit
 * time in the past.
 *
 * Runs only with DATABASE_URL pointing at a provisioned tenant; self-skips
 * otherwise, like every suite in this directory.
 */
const hasDb = !!process.env.DATABASE_URL;
const d = hasDb ? describe : describe.skip;

d("chat receipts and list order (real schema, 15030)", () => {
  let pool;
  let client;
  const repo = require("../../src/modules/smartcomm/smartcomm.repo");
  const receipts = require("../../src/modules/smartcomm/smartcomm.receipts");
  const callRepo = require("../../src/modules/smartcomm/smartcomm.call.repo");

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

  async function people(...names) {
    const tag = `${Date.now()}-${Math.random()}`;
    const out = [];
    for (const n of names) {
      const { rows } = await client.query(
        "INSERT INTO app_user (email, full_name, password_hash) VALUES ($1, $2, 'x') RETURNING user_id",
        [`${n}-${tag}@example.test`, n],
      );
      out.push(rows[0].user_id);
    }
    return out;
  }
  async function channel(kind, members, createdAgo = "30 days") {
    const { rows } = await client.query(
      `INSERT INTO comms_group (kind, name, created_at) VALUES ($1, $2, now() - $3::interval) RETURNING group_id`,
      [kind, kind.toLowerCase(), createdAgo],
    );
    const g = rows[0].group_id;
    for (const u of members) {
      await client.query(
        "INSERT INTO comms_member (group_id, user_id, joined_at) VALUES ($1, $2, now() - $3::interval)",
        [g, u, createdAgo],
      );
    }
    return g;
  }
  async function say(g, from, ago, body = "hi") {
    const { rows } = await client.query(
      `INSERT INTO comms_message (group_id, sender_user_id, body, created_at)
       VALUES ($1, $2, $3, now() - $4::interval) RETURNING *`,
      [g, from, body, ago],
    );
    return rows[0];
  }
  async function call(g, caller, callee, status, ago) {
    await client.query(
      `INSERT INTO comms_call (group_id, caller_id, callee_id, status, started_at, created_at)
       VALUES ($1, $2, $3, $4, now() - $5::interval, now() - $5::interval)`,
      [g, caller, callee, status, ago],
    );
  }

  test("a message moves its chat to the top; pinned chats stay above it", async () => {
    const [me, timothee, joel] = await people("Me", "Timothee", "Joel");
    const test = await channel("PROJECT", [me, joel]);
    const dm = await channel("DIRECT", [me, timothee]);
    const pinned = await channel("DIRECT", [me, joel]);
    await say(test, joel, "20 days");
    await say(pinned, joel, "25 days");
    await say(dm, timothee, "40 days");
    await client.query("UPDATE comms_member SET is_pinned = true WHERE group_id = $1 AND user_id = $2", [pinned, me]);

    const order = async () => (await repo.listChannelsForUser(client, me, {}))
      .map((r) => r.group_id).filter((id) => [test, dm, pinned].includes(id));
    expect(await order()).toEqual([pinned, test, dm]);

    // Timothee writes now: he goes to the top of the unpinned ones.
    await say(dm, timothee, "2 hours");
    expect(await order()).toEqual([pinned, dm, test]);
  });

  test("a call moves its chat up, rides on the row, and a missed one is unread", async () => {
    const [me, timothee, joel] = await people("Me", "Timothee", "Joel");
    const dm = await channel("DIRECT", [me, timothee]);
    const other = await channel("PROJECT", [me, joel]);
    await say(dm, timothee, "10 days");
    await say(other, joel, "5 days");
    await call(dm, timothee, me, "NO_ANSWER", "1 hour");
    await call(dm, me, timothee, "NO_ANSWER", "2 hours"); // I called, he missed: not MY missed call
    await call(dm, timothee, me, "DECLINED", "3 hours"); // I declined: a choice, not missed

    const rows = await repo.listChannelsForUser(client, me, {});
    const ids = rows.map((r) => r.group_id).filter((id) => [dm, other].includes(id));
    expect(ids).toEqual([dm, other]);
    const row = rows.find((r) => r.group_id === dm);
    expect(row.last_call).toEqual(expect.objectContaining({ status: "NO_ANSWER", caller_id: timothee, callee_id: me }));
    expect(row.missed_calls).toBe(1);
    expect(row.unread).toBe(2); // the message and the one missed call
    const badge = (await repo.unreadCountForUser(client, me)).find((r) => r.group_id === dm);
    expect(badge.unread).toBe(2);

    await repo.markChannelRead(client, dm, me);
    const after = (await repo.listChannelsForUser(client, me, {})).find((r) => r.group_id === dm);
    expect(after.unread).toBe(0);
    expect(after.missed_calls).toBe(0);
  });

  test("a call that came while I was on another one is a missed call too", async () => {
    const [me, timothee, joel] = await people("Me", "Timothee", "Joel");
    const dm = await channel("DIRECT", [me, timothee]);
    const other = await channel("DIRECT", [me, joel]);
    await call(other, joel, me, "IN_CALL", "3 minutes"); // the call I am on
    const row = await callRepo.insertBusyCall(client, { groupId: dm, callerId: timothee, calleeId: me });
    expect(row).toMatchObject({ status: "BUSY", end_reason: "busy", connected_at: null });

    const mine = (await repo.listChannelsForUser(client, me, {})).find((r) => r.group_id === dm);
    expect(mine).toMatchObject({ missed_calls: 1, unread: 1 });
    // The one who rang has missed nothing.
    const theirs = (await repo.listChannelsForUser(client, timothee, {})).find((r) => r.group_id === dm);
    expect(theirs.missed_calls).toBe(0);
  });

  test("a direct message goes SENT, then DELIVERED, then READ", async () => {
    const [me, timothee] = await people("Me", "Timothee");
    const dm = await channel("DIRECT", [me, timothee]);
    const mine = await say(dm, me, "1 minute", "Please create an operations file");
    const ticks = async () => receipts.deriveDelivery([mine], await repo.receiptMembers(client, dm), me)[0].delivery;

    expect(await ticks()).toBe("SENT");

    // Timothee's device connects: delivered, logged once, and only once.
    expect(await repo.markDelivered(client, timothee)).toEqual([dm]);
    expect(await repo.markDelivered(client, timothee)).toEqual([]);
    expect(await ticks()).toBe("DELIVERED");
    // The sender's own messages never deliver anything TO the sender.
    expect(await repo.markDelivered(client, me)).toEqual([]);

    // He reads it: advanced once, then a second read moves nothing.
    expect(await repo.markChannelRead(client, dm, timothee)).toBe(true);
    expect(await repo.markChannelRead(client, dm, timothee)).toBe(false);
    expect(await ticks()).toBe("READ");

    const info = await repo.messageReceipts(client, mine);
    expect(info).toHaveLength(1);
    expect(info[0]).toEqual(expect.objectContaining({ user_id: timothee, is_delivered: true, is_read: true }));
    expect(info[0].read_at).toBeTruthy();
    expect(info[0].delivered_at).toBeTruthy();
  });

  test("in a group the ticks wait for EVERY member, and a later joiner does not hold them", async () => {
    const [me, a, b, late] = await people("Me", "Alice", "Bob", "Late");
    const g = await channel("PROJECT", [me, a, b]);
    const mine = await say(g, me, "1 minute");
    await client.query("INSERT INTO comms_member (group_id, user_id, joined_at) VALUES ($1, $2, now())", [g, late]);
    const ticks = async () => receipts.deriveDelivery([mine], await repo.receiptMembers(client, g), me)[0].delivery;

    await repo.markChannelRead(client, g, a);
    expect(await ticks()).toBe("SENT"); // Bob has nothing yet
    await repo.markDelivered(client, b);
    expect(await ticks()).toBe("DELIVERED"); // both have it, one has read it
    await repo.markChannelRead(client, g, b);
    expect(await ticks()).toBe("READ"); // Late joined after: not counted

    const info = await repo.messageReceipts(client, mine);
    expect(info.map((r) => r.full_name)).toEqual(["Alice", "Bob"]);
  });

  test("the calls of a page come back oldest first, inside the page", async () => {
    const [me, timothee] = await people("Me", "Timothee");
    const dm = await channel("DIRECT", [me, timothee]);
    await call(dm, timothee, me, "ENDED", "3 hours");
    await call(dm, me, timothee, "NO_ANSWER", "1 hour");
    const all = await repo.listCallsForThread(client, dm, {});
    expect(all.map((c) => c.status)).toEqual(["ENDED", "NO_ANSWER"]);
    const since = (await client.query("SELECT now() - interval '2 hours' AS t")).rows[0].t;
    expect((await repo.listCallsForThread(client, dm, { since })).map((c) => c.status)).toEqual(["NO_ANSWER"]);
  });

  test("a send retried with the same client_ref is one message", async () => {
    const [me, timothee] = await people("Me", "Timothee");
    const dm = await channel("DIRECT", [me, timothee]);
    const ref = "8b1d1c5e-2f43-4c6e-9d9a-3c1f5b7a2e10";
    const first = await repo.insertMessage(client, { group_id: dm, sender_user_id: me, body: "one", client_ref: ref });
    expect((await repo.findMessageByClientRef(client, me, ref)).message_id).toBe(first.message_id);
    await client.query("SAVEPOINT dup");
    await expect(
      repo.insertMessage(client, { group_id: dm, sender_user_id: me, body: "one", client_ref: ref }),
    ).rejects.toMatchObject({ code: "23505" });
    await client.query("ROLLBACK TO SAVEPOINT dup");
    // Another person's ref may coincide: the index is per sender.
    await repo.insertMessage(client, { group_id: dm, sender_user_id: timothee, body: "two", client_ref: ref });
  });
});
