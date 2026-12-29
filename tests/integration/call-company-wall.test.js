"use strict";
/**
 * One-to-one calls with the company wall on (ACC-09).
 *
 * A call is only shown to somebody who may see both people on it. A CEO is seen
 * by both companies, so their call with one company is hidden from the other,
 * and a caller from the other side cannot read that the CEO is on it. They must
 * still be told, and the CEO must still find the missed call: the database's
 * own "one live call per person" is what knows.
 *
 * And the key to one call: a connection nobody was named on finds no call, so
 * the key names the person it was signed for.
 *
 * One transaction, rolled back. Each statement has its own savepoint, because a
 * request runs its statements one by one and a refused insert must not end the
 * rest. Self-skips without DATABASE_URL.
 */
jest.mock("../../src/config/redis", () => {
  const fake = require("../helpers/fake-redis").createFakeRedis();
  return { getClient: () => fake };
});
jest.mock("../../src/jobs/queue-producer", () => ({ enqueue: jest.fn(async () => null) }));
const mockRings = [];
jest.mock("../../src/realtime", () => ({
  publish: jest.fn(),
  publishToUser: jest.fn(),
  publishToCommsUser: jest.fn((...args) => mockRings.push(args)),
}));

const { ensureRole, world, turn, reader } = require("./helpers/company-wall");
const requestContext = require("../../src/config/request-context");
const repo = require("../../src/modules/smartcomm/smartcomm.call.repo");
const calls = require("../../src/modules/smartcomm/smartcomm.call.service");

const hasDb = !!process.env.DATABASE_URL;
const d = hasDb ? describe : describe.skip;

d("calls with the company wall on", () => {
  let su;
  let db;
  let as;
  let w;

  beforeAll(async () => {
    const { Client } = require("pg");
    su = new Client({ connectionString: process.env.DATABASE_URL });
    await su.connect();
    await su.query("BEGIN");
    await ensureRole(su);
    w = await world(su, `K${Date.now().toString(36)}`);
    await turn(su, true, { inTransaction: true });
    ({ as } = reader(su));
    let n = 0;
    db = {
      query: async (...args) => {
        const point = `one_statement_${(n += 1)}`;
        await su.query(`SAVEPOINT ${point}`);
        try {
          const out = await su.query(...args);
          await su.query(`RELEASE SAVEPOINT ${point}`);
          return out;
        } catch (err) {
          await su.query(`ROLLBACK TO SAVEPOINT ${point}`);
          throw err;
        }
      },
    };
  }, 60_000);

  afterAll(async () => {
    if (!su) return;
    await su.query("ROLLBACK");
    await su.end();
  });

  async function direct(a, b) {
    const { rows } = await su.query("INSERT INTO live.comms_group (kind, name) VALUES ('DIRECT', 'wall') RETURNING group_id");
    await su.query("INSERT INTO live.comms_member (group_id, user_id) VALUES ($1, $2), ($1, $3)", [rows[0].group_id, a.user, b.user]);
    return rows[0].group_id;
  }
  async function onCall(a, b) {
    const { rows } = await su.query(
      `INSERT INTO live.comms_call (group_id, caller_id, callee_id, status, connected_at)
       VALUES ($1, $2, $3, 'IN_CALL', now()) RETURNING call_id`, [await direct(a, b), a.user, b.user]);
    return rows[0].call_id;
  }

  test("a caller is told the CEO is on another call, though that call is hidden from them", async () => {
    const hidden = await onCall(w.sam, w.ceo);
    const groupId = await direct(w.ann, w.ceo);
    expect(await as(w.ann, () => repo.findCall(db, hidden))).toBeNull();

    mockRings.length = 0;
    const refusal = await requestContext.run({ tenant: "walltest" }, () =>
      as(w.ann, () => calls.createCall(db, { groupId, actor: { user_id: w.ann.user } }).catch((e) => e)));
    expect(refusal.code).toBe("CALLEE_BUSY");

    // The CEO has it as a missed call, and nobody's phone rang.
    const [missed] = await as(w.ceo, async () => (await db.query("SELECT * FROM comms_call WHERE group_id = $1", [groupId])).rows);
    expect(missed).toMatchObject({ caller_id: w.ann.user, callee_id: w.ceo.user, status: "BUSY", end_reason: "busy" });
    expect(mockRings.map(([, userId, event]) => [userId, event])).toEqual([[w.ceo.user, "call:busy"], [w.ann.user, "call:busy"]]);
    // What she was told names nobody of the other company.
    expect(JSON.stringify([refusal.message, mockRings])).not.toMatch(new RegExp(`${w.sam.name}|${w.sam.user}|${hidden}`));
  });

  test("a call is found only by a connection somebody was named on, so the key names its person", async () => {
    const mine = await onCall(w.ann, w.abe);
    expect(await as(null, () => repo.findCall(db, mine))).toBeNull();
    expect(await as(w.ann, () => repo.findCall(db, mine))).toMatchObject({ call_id: mine });
    expect(await as(w.ann, () => repo.currentCallForUser(db, w.ann.user))).toMatchObject({ call_id: mine, callee_name: w.abe.name });
  });
});
