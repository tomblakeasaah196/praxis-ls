"use strict";
/**
 * Two things at the same moment on a group call (guide §5, G2). Each race is
 * run many times on connections of its own, because one pass proves nothing: a
 * lock taken in the wrong order is a deadlock once in a while.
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
const { lockPeople } = require("../../src/modules/smartcomm/smartcomm.call.repo");

const d = process.env.DATABASE_URL ? describe : describe.skip;
jest.setTimeout(120_000);

d("at the same moment", () => {
  let w;
  let ann; let bob; let cat; let dan;
  let crowd;
  let chat; let other;

  beforeAll(async () => {
    w = await open();
    [ann, bob, cat, dan] = await w.hire("Ann", "Bob", "Cat", "Dan");
    crowd = await w.hire("E1", "E2", "E3", "E4", "E5", "E6");
    chat = await w.chat("Everybody", [ann, bob, cat, dan, ...crowd]);
    other = await w.chat("Some", [cat, dan, ...crowd]);
  });
  afterEach(() => w.clean());
  afterAll(() => w && w.close());

  const times = async (n, fn) => { for (let i = 0; i < n; i += 1) { await fn(i); await w.clean(); } };
  /** Every answer is one the API means to give: never a 500. */
  const calm = (...answers) => { for (const a of answers) expect([a.status, a.code]).not.toEqual([500, expect.anything()]); };
  const join = (who, id) => who.post(`/calls/${id}/join`, { app: 3 });
  /** Nobody may be on, or be rung by, two calls that are not one becoming the other. */
  async function callsOf(who) {
    const { rows } = await w.su.query(
      `SELECT call_id, 'DIRECT ' || status AS how FROM comms_call WHERE (caller_id = $1 OR callee_id = $1) AND kind = 'DIRECT' AND status IN ('RINGING','IN_CALL')
       UNION ALL
       SELECT call_id, 'GROUP ' || state FROM comms_call_participant WHERE user_id = $1 AND state IN ('JOINED','RINGING','WAITING')`, [who.id]);
    return rows.map((r) => r.how);
  }

  it("two people take the last place: one is in, the other reads that it is full", () => times(15, async () => {
    const a = await ann.start(chat);
    for (const p of [bob, ...crowd.slice(0, 5)]) await join(p, a.callId);
    const [x, y] = await Promise.all([join(cat, a.callId), join(dan, a.callId)]);
    expect([x, y].map((r) => r.status).sort()).toEqual([200, 409]);
    expect([x, y].find((r) => r.status === 409).code).toBe("CALL_FULL");
    expect(Object.values(await w.states(a.callId)).filter((s) => s === "JOINED")).toHaveLength(8);
  }));

  it("two people start a call in one conversation: one call, and the other is told which", () => times(15, async () => {
    // Nobody is in both lists: only the conversation itself keeps the two apart.
    const [x, y] = await Promise.all([[ann, cat], [bob, dan]].map(([p, q]) => p.post("/calls/group", { app: 3, group_id: chat, ring: [q.id] })));
    expect([x, y].map((r) => r.status).sort()).toEqual([201, 409]);
    const [won, lost] = x.status === 201 ? [x, y] : [y, x];
    expect(lost).toMatchObject({ code: "GROUP_CALL_RUNNING", error: { details: { call_id: won.data.call_id } } });
    // The room made for the one that did not start is closed again.
    expect([...w.sfu.open.keys()]).toEqual([won.data.call_id]);
  }));

  it("the answer and the end of the ring: the answer counts, whichever is first", () => times(15, async () => {
    const a = await ann.start(chat, [bob]);
    w.state.jobs.length = 0;
    await w.pass(60.5);
    const tick = w.run({ queue: "comms-call-clock", name: "group", data: { callId: a.callId, env: "live", tenantMeta: await meta() } });
    const [b] = await Promise.all([join(bob, a.callId), tick]);
    expect(b.status).toBe(200);
    expect(await w.states(a.callId)).toEqual({ Ann: "JOINED", Bob: "JOINED" });
    expect((await w.row(a.callId)).status).toBe("IN_CALL");
  }));

  it("one person is dialled by one colleague and added to a group by another: one of the two rings", () => times(20, async () => {
    const a = await ann.start(chat, [bob]);
    await bob.join(a.callId);
    const theirs = await w.direct(dan, cat);
    const [dial, added] = await Promise.all([
      dan.post("/calls", { group_id: theirs, app: 3 }), ann.post(`/calls/${a.callId}/people`, { user_ids: [cat.id], app: 3 }),
    ]);
    calm(dial, added);
    expect(await callsOf(cat)).toHaveLength(1);
    const inGroup = (await w.states(a.callId)).Cat;
    if (dial.status === 201) expect(inGroup).toBe("BUSY");
    else expect([dial.status, inGroup]).toEqual([409, "RINGING"]);
  }));

  it("somebody answers a colleague and joins a group with two devices: they are on one of them", () => times(20, async () => {
    const a = await ann.start(chat, []);
    const ring = await dan.ok.post("/calls", { group_id: await w.direct(dan, cat), app: 3 });
    const [one, two] = await Promise.all([cat.post(`/calls/${ring.call_id}/accept`, { app: 3 }), join(cat, a.callId)]);
    calm(one, two);
    const on = await callsOf(cat);
    expect(on).toHaveLength(1);
    expect(one.status === 200 ? "DIRECT IN_CALL" : "GROUP JOINED").toBe(on[0]);
  }));

  it("somebody joins two groups with two devices: they are on one of them", () => times(20, async () => {
    const [a, b] = [await ann.start(chat, []), await dan.start(other, [])];
    const both = await Promise.all([join(cat, a.callId), join(cat, b.callId)]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(both.find((r) => r.status === 409).code).toBe("ON_ANOTHER_CALL");
    expect(await callsOf(cat)).toEqual(["GROUP JOINED"]);
  }));

  it("somebody is dialled at the moment they join a group: they are on the group, and nothing rings", async () => {
    const theirs = await w.direct(dan, cat);
    await times(20, async () => {
      const a = await ann.start(chat, []);
      const [dial, came] = await Promise.all([dan.post("/calls", { group_id: theirs, app: 3 }), join(cat, a.callId)]);
      calm(dial, came);
      expect(came.status).toBe(200);
      expect(await callsOf(cat)).toEqual(["GROUP JOINED"]);
    });
  });

  // The races above meet only now and then. This does not leave it to luck:
  // somebody else holds the person, and every door has to wait for them.
  describe("one thing at a time for one person: each of these waits while something else is changing what they are on", () => {
    const doors = {
      "dialling them": async () => { const g = await w.direct(dan, cat); return () => dan.post("/calls", { group_id: g, app: 3 }); },
      "their answer to a colleague": async () => {
        const ring = await dan.ok.post("/calls", { group_id: await w.direct(dan, cat), app: 3 });
        return () => cat.post(`/calls/${ring.call_id}/accept`, { app: 3 });
      },
      "their joining a group": async () => { const a = await ann.start(chat, []); return () => join(cat, a.callId); },
      "a group that starts by calling them": async () => () => ann.post("/calls/group", { app: 3, group_id: chat, ring: [cat.id] }),
      "a group that calls them in": async () => { const a = await ann.start(chat, []); return () => ann.post(`/calls/${a.callId}/people`, { user_ids: [cat.id], app: 3 }); },
      "a call of two that calls them in": async () => { const two = await w.talking(ann, bob); return () => ann.post(`/calls/${two}/people`, { user_ids: [cat.id], app: 3 }); },
      "a call of two that they are on, and that becomes a group": async () => { const two = await w.talking(ann, cat); return () => ann.post(`/calls/${two}/people`, { user_ids: [bob.id], app: 3 }); },
    };
    for (const [door, prepare] of Object.entries(doors)) {
      it(door, async () => {
        const go = await prepare();
        const holder = new Client({ connectionString: process.env.DATABASE_URL });
        await holder.connect();
        try {
          await holder.query("BEGIN");
          await lockPeople(holder, [cat.id]);
          let done = false;
          const asked = go().then((r) => { done = true; return r; });
          await new Promise((r) => { setTimeout(r, 500); });
          expect(done).toBe(false);
          await holder.query("ROLLBACK");
          expect([200, 201]).toContain((await asked).status);
        } finally { await holder.end(); }
      });
    }
  });

  it("both press Add Someone: one group, with everybody either of them named", () => times(20, async () => {
    const two = await w.talking(ann, bob);
    const [x, y] = await Promise.all([
      ann.post(`/calls/${two}/people`, { user_ids: [cat.id], app: 3 }), bob.post(`/calls/${two}/people`, { user_ids: [dan.id], app: 3 }),
    ]);
    expect([x.status, y.status]).toEqual([200, 200]);
    expect(x.data.call_id).toBe(y.data.call_id);
    expect(await w.states(x.data.call_id)).toEqual({ Ann: "WAITING", Bob: "WAITING", Cat: "RINGING", Dan: "RINGING" });
    expect((await w.row(x.data.call_id)).host_id).toBe(ann.id);
    expect(w.sfu.open.size).toBe(1);
  }));

  it("one of the two hangs up in the middle of the move, a hundred times: nothing waits for ever, and nobody is on two calls", () => times(100, async (i) => {
    const two = await w.talking(ann, bob);
    const id = (await ann.ok.post(`/calls/${two}/people`, { user_ids: [cat.id], app: 3 })).call_id;
    // Before the answer, at the answer, and while they arrive, in turn.
    if (i % 3) await cat.join(id);
    if (i % 3 === 2) await ann.join(id);
    const bobGoes = bob.post(`/calls/${two}/hangup`);
    const theRest = i % 3 === 0 ? [join(cat, id)]
      : i % 3 === 1 ? [join(ann, id), join(bob, id)]
        : [join(bob, id).then(async (r) => (r.status === 200 ? (await w.page(bob, r.data, { enter: false })).alive().then(() => r) : r))];
    const answers = await Promise.all([bobGoes, ...theRest]);
    calm(...answers);
    for (const p of [ann, bob]) {
      const on = await callsOf(p);
      expect(on.length).toBeLessThanOrEqual(1);
    }
    expect((await w.row(two)).status).toBe("ENDED");
    const group = await w.row(id);
    if (group.status === "IN_CALL") expect((await w.states(id)).Cat).toBe("JOINED");
    else expect(["CANCELLED", "ENDED"]).toContain(group.status);
  }));

  it("the host ends it for everybody while somebody comes in and somebody is added", () => times(20, async () => {
    const a = await ann.start(chat, [bob]);
    await bob.join(a.callId);
    const answers = await Promise.all([
      ann.post(`/calls/${a.callId}/end`), join(cat, a.callId), bob.post(`/calls/${a.callId}/people`, { user_ids: [dan.id], app: 3 }),
    ]);
    calm(...answers);
    expect((await w.row(a.callId))).toMatchObject({ status: "ENDED", end_reason: "ended_by_host" });
    expect(Object.values(await w.states(a.callId)).filter((s) => ["JOINED", "RINGING", "WAITING"].includes(s))).toEqual([]);
    await w.settle();
    expect(w.sfu.inside(a.callId)).toBeNull();
  }));

  it("everybody does something at once: the counter of the call only goes up, and every state adds up", () => times(5, async () => {
    const a = await ann.start(chat, crowd);
    w.forget();
    await Promise.all(crowd.map((p, i) => (i % 3 === 2 ? p.post(`/calls/${a.callId}/decline`) : join(p, a.callId))));
    const states = await w.states(a.callId);
    expect(Object.values(states).filter((s) => s === "JOINED")).toHaveLength(5);
    expect(Object.values(states).filter((s) => s === "DECLINED")).toHaveLength(2);
    const row = await w.row(a.callId);
    // One change each, and none lost.
    const revs = w.state.events.filter((e) => e.event === "call:group_state" && e.userId === ann.id).map((e) => e.payload.rev);
    expect(Math.max(...revs)).toBe(row.people_rev);
    const last = w.lastTo(ann, "call:group_state");
    const newest = w.state.events.filter((e) => e.event === "call:group_state" && e.payload.rev === row.people_rev).pop().payload;
    expect(newest.people.filter((p) => p.state === "JOINED")).toHaveLength(5);
    expect(last.rev).toBeLessThanOrEqual(row.people_rev);
  }));

  async function meta() {
    const m = await require("../../src/services/tenant/registry.service").resolveBySlug(w.slug);
    return m;
  }
});
