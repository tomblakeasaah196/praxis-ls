"use strict";
/**
 * Group calls with the company wall on (ACC-09; guide §0.1 point 12): two
 * companies in one workspace, and a call holds people of one of them.
 *
 * Driven by requests, with the wall really switched on: every answer below went
 * through the row rules of a login they bind. It commits, and takes away what
 * it made.
 */
const mockStand = () => require("./helpers/group-call-stand-ins").mocks;
jest.mock("../../src/config/redis", () => mockStand().redis());
jest.mock("../../src/jobs/queue-producer", () => mockStand().queue());
jest.mock("../../src/realtime", () => mockStand().realtime());
jest.mock("../../src/shared/push/push.service", () => mockStand().push());
jest.mock("../../src/modules/smartcomm/smartcomm.room.service", () => mockStand().room());
jest.mock("../../src/services/tenant/db-credential.service", () => mockStand().login());
jest.mock("../../src/shared/http/rate-limit", () => mockStand().limits());

const { Client } = require("pg");
const { open } = require("./helpers/group-call-world");
const { world, turn, reader } = require("./helpers/company-wall");

const d = process.env.DATABASE_URL ? describe : describe.skip;
jest.setTimeout(120_000);

d("group calls with the company wall on", () => {
  let w;
  /** Ann and Abe work for NORTH, Sue and Sam for SOUTH, Cleo leads both. */
  let ann; let abe; let sue; let sam; let cleo;
  let north; let south;

  beforeAll(async () => {
    w = await open();
    const co = await world(w.su, `G${Date.now().toString(36)}`);
    w.made.companies.push(co.north.id, co.south.id);
    const rights = await w.role("WALL", { "MOD-64T": ["read", "create"], "MOD-64V": ["read", "create"] });
    [ann, abe, sue, sam, cleo] = await Promise.all([co.ann, co.abe, co.sue, co.sam, co.ceo].map(async (p) => {
      w.made.users.push(p.user);
      w.made.staff.push(p.staff);
      await w.su.query("INSERT INTO user_role (user_id, role_id) VALUES ($1, $2)", [p.user, rights]);
      return w.known({ id: p.user, name: p.name });
    }));
    north = await w.chat("North team", [ann, abe, cleo]);
    south = await w.chat("South team", [sue, sam, cleo]);
    await turn(w.su, true);
  });
  afterEach(() => w.clean());
  afterAll(async () => {
    if (!w) return;
    await turn(w.su, false);
    await w.close();
  });

  const NOBODY = "00000000-0000-4000-8000-000000000000";

  it("one company's call works from start to end, clock and pushes included", async () => {
    const a = await ann.start(north, [abe, cleo]);
    await w.pass(4);
    expect(w.told("call:group_ringing")).toEqual([abe.name, cleo.name].sort());
    expect(w.state.pushes.map((p) => p.user_id).sort()).toEqual([abe.id, cleo.id].sort());
    await abe.join(a.callId);
    await w.pass(62);
    expect(await w.states(a.callId)).toEqual({ [ann.name]: "JOINED", [abe.name]: "JOINED", [cleo.name]: "MISSED" });
    await cleo.join(a.callId);
    await w.pass(60);
    expect(Object.values(await w.states(a.callId))).toEqual(["JOINED", "JOINED", "JOINED"]);
    await ann.ok.post(`/calls/${a.callId}/end`);
    expect((await w.row(a.callId)).status).toBe("ENDED");
    expect((await abe.ok.get("/calls?app=2"))[0].people.map((p) => p.name).sort()).toEqual([ann.name, abe.name, cleo.name].sort());
  });

  it("the other company reads nothing of it, even with their CEO on it", async () => {
    const a = await ann.start(north, [abe]);
    await cleo.join(a.callId);
    await w.pass(3);
    expect(await sue.get(`/calls/${a.callId}?app=2`)).toMatchObject({ status: 404, code: "NOT_FOUND" });
    expect(await sue.post(`/calls/${a.callId}/join`, { app: 2 })).toMatchObject({ status: 404 });
    expect(await sue.ok.get("/calls?app=2")).toEqual([]);
    expect((await sue.ok.get("/channels?limit=50")).map((c) => c.group_call)).toEqual([null]);
    const reached = w.state.events.filter((e) => [sue.id, sam.id].includes(e.userId));
    expect(reached).toEqual([]);
  });

  it("the alerts and the history of a call are read by those who may see everybody on it", async () => {
    const a = await ann.start(north, [abe]);
    await ann.ok.post(`/calls/${a.callId}/end`);
    const about = `comms_call:${a.callId}`;
    // An alert of each side about this same call: the other side's must not be read.
    for (const p of [abe, sue]) {
      await w.su.query("INSERT INTO notification (user_id, entity_ref, title) VALUES ($1, $2, 'Missed')", [p.id, about]);
    }
    const seen = async (who, sql) => {
      await w.su.query("BEGIN");
      try { return (await reader(w.su).rows({ user: who.id }, sql, [about])).length; } finally { await w.su.query("ROLLBACK"); }
    };
    const history = "SELECT 1 FROM ledger_seen WHERE entity_ref = $1";
    const alerts = "SELECT 1 FROM notification WHERE entity_ref = $1";
    try {
      expect(await seen(ann, history)).toBeGreaterThanOrEqual(2);
      expect(await seen(sue, history)).toBe(0);
      expect(await seen(abe, alerts)).toBe(1);
      expect(await seen(sue, alerts)).toBe(0);
    } finally { await w.su.query("DELETE FROM notification WHERE entity_ref = $1", [about]); }
  });

  it("nobody of the other company can be added, and the refusal does not say that they exist", async () => {
    const a = await ann.start(north, [abe]);
    await abe.join(a.callId);
    const theirs = await ann.post(`/calls/${a.callId}/people`, { user_ids: [sue.id], app: 2 });
    const nobody = await ann.post(`/calls/${a.callId}/people`, { user_ids: [NOBODY], app: 2 });
    expect(theirs).toMatchObject({ status: 422, code: "CANNOT_ADD" });
    expect(nobody.error.message).toBe(theirs.error.message);
    expect(Object.keys(await w.states(a.callId))).toHaveLength(2);
    expect(await ann.post("/calls/group", { app: 2, group_id: north, ring: [sue.id] })).toMatchObject({ status: 422, code: "CANNOT_ADD" });
  });

  it("a CEO, who sees both, still makes no call of both", async () => {
    const a = await cleo.start(north, [ann]);
    await ann.join(a.callId);
    const both = await cleo.post(`/calls/${a.callId}/people`, { user_ids: [sue.id], app: 2 });
    expect(both).toMatchObject({ status: 422, code: "COMPANIES_APART" });
    expect(both.error.message).toBe("Your companies are kept apart, so one call cannot hold people of both.");
    expect(w.told("call:group_ringing")).toEqual([ann.name]);
    // From a call of two as well.
    await cleo.ok.post(`/calls/${a.callId}/end`);
    const two = await w.talking(cleo, ann);
    expect(await cleo.post(`/calls/${two}/people`, { user_ids: [sam.id], app: 2 })).toMatchObject({ code: "COMPANIES_APART" });
    expect((await cleo.post(`/calls/${two}/people`, { user_ids: [abe.id], app: 2 })).status).toBe(200);
  });

  it("a conversation from before the wall: with a CEO alone on its call, one of each company come in at once, and one is let in", async () => {
    const both = await w.chat("From before", [cleo, ann, sue]);
    const a = await cleo.start(both, []);
    // Each of them has asked who is on it, and seen only Cleo, before either is let in.
    const holder = new Client({ connectionString: process.env.DATABASE_URL });
    await holder.connect();
    try {
      await holder.query("BEGIN");
      await holder.query("SELECT 1 FROM comms_call WHERE call_id = $1 FOR UPDATE", [a.callId]);
      const asked = [ann, sue].map((p) => p.post(`/calls/${a.callId}/join`, { app: 2 }));
      await new Promise((r) => { setTimeout(r, 500); });
      await holder.query("ROLLBACK");
      const answers = await Promise.all(asked);
      expect(answers.map((r) => r.status).sort()).toEqual([200, 404]);
    } finally { await holder.end(); }
    expect(Object.values(await w.states(a.callId))).toEqual(["JOINED", "JOINED"]);
  });

  it("a CEO on a call the caller cannot see is still busy, and nobody reads with whom", async () => {
    const a = await ann.start(north, [cleo]);
    await cleo.join(a.callId);
    w.forget();
    const s = await sue.start(south, [cleo, sam]);
    expect(s.entry.not_rung).toEqual([{ user_id: cleo.id, name: cleo.name, why: "busy" }]);
    expect(w.told("call:group_ringing")).toEqual([sam.name]);
    await sam.ok.post(`/calls/${s.callId}/decline`);
    const dial = await sam.post("/calls", { group_id: await w.direct(sam, cleo), app: 2 });
    expect([dial.status, dial.code]).toEqual([409, "CALLEE_BUSY"]);
    // And their own call is not in Ann's sight either.
    expect(await ann.get(`/calls/${s.callId}?app=2`)).toMatchObject({ status: 404 });
    // Cleo reads that South called, and joins when North's is over.
    await cleo.ok.post(`/calls/${a.callId}/leave`);
    expect((await cleo.join(s.callId)).entry.status).toBe("IN_CALL");
  });
});
