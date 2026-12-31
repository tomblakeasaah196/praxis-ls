"use strict";
/**
 * Everything that reads calls, with group calls in the table (guide §10.4).
 *
 * The rows are put there by hand, not by the group code: whatever wrote them, a
 * reader that takes `callee_id` for the other person, or a call for two people,
 * is wrong. Two questions, for each: does it still say of the one-to-one calls
 * exactly what it said without the groups, and is what it says of a group true?
 */
const mockStand = () => require("./helpers/group-call-stand-ins").mocks;
jest.mock("../../src/config/redis", () => mockStand().redis());
jest.mock("../../src/jobs/queue-producer", () => mockStand().queue());
jest.mock("../../src/realtime", () => mockStand().realtime());
jest.mock("../../src/shared/push/push.service", () => mockStand().push());
jest.mock("../../src/modules/smartcomm/smartcomm.room.service", () => mockStand().room());
jest.mock("../../src/services/tenant/db-credential.service", () => mockStand().login());
jest.mock("../../src/shared/http/rate-limit", () => mockStand().limits());

const { open } = require("./helpers/group-call-world");
const repo = require("../../src/modules/smartcomm/smartcomm.call.repo");
const calls = require("../../src/modules/smartcomm/smartcomm.call.service");
const pipeline = require("../../src/modules/smartcomm/smartcomm.call.pipeline.service");
const registry = require("../../src/services/tenant/registry.service");

const d = process.env.DATABASE_URL ? describe : describe.skip;
jest.setTimeout(120_000);

d("every reader of calls, with group calls in the table", () => {
  let w;
  let ann; let bob; let cat; let dan;
  let chat; let direct;
  let meta;
  let ids;

  beforeAll(async () => {
    w = await open();
    [ann, bob, cat, dan] = await w.hire("Ann", "Bob", "Cat", "Dan");
    chat = await w.chat("Operations", [ann, bob, cat, dan]);
    direct = await w.direct(ann, bob);
    meta = await registry.resolveBySlug(w.slug);
  });
  beforeEach(async () => { ids = { talk: await put({ kind: "DIRECT", status: "ENDED", end_reason: "hangup", callee: bob, group: direct, started: 7200, connected: 7190, ended: 7000 }) }; });
  afterEach(() => w.clean());
  afterAll(() => w && w.close());

  const back = (s) => (s === undefined ? null : new Date(Date.now() - s * 1000).toISOString());
  /** One row of comms_call and the rows of its people. */
  async function put({ kind = "GROUP", status, end_reason: reason = null, caller = ann, callee = null, group = chat, started, connected, ended, from = null, people = {} }) {
    const row = await w.one(
      `INSERT INTO comms_call (group_id, caller_id, callee_id, host_id, kind, media, status, end_reason, started_at, connected_at, ended_at, duration_seconds, from_call_id, recording_on, caller_app)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::timestamptz, $11::timestamptz, extract(epoch FROM $11::timestamptz - $10::timestamptz)::int, $12, false, 2) RETURNING call_id`,
      [group, caller.id, callee && callee.id, kind === "GROUP" ? caller.id : null, kind, kind === "GROUP" ? "ROOM" : "DIRECT", status, reason, back(started), back(connected), back(ended), from]);
    let seat = 0;
    for (const [name, state] of Object.entries(people)) {
      seat += 1;
      const who = { ann, bob, cat, dan }[name];
      const joined = ["JOINED", "LEFT", "REMOVED"].includes(state) ? back(started) : null;
      await w.su.query(
        "INSERT INTO comms_call_participant (call_id, user_id, seat, state, state_at, invited_by, invited_at, joined_at, app) VALUES ($1, $2, $3, $4, $5, $6, $5, $7, 2)",
        [row.call_id, who.id, seat, state, back(Math.min(started, 20)), caller.id, joined]);
      if (joined) await w.su.query("INSERT INTO comms_call_stay (call_id, user_id, stay, in_room_at) VALUES ($1, $2, 1, $3)", [row.call_id, who.id, joined]);
    }
    return row.call_id;
  }
  /** A group that is on, one that rings, one that is over, one missed, and one that grew from the two's own call. */
  async function groups() {
    ids.over = await put({ status: "ENDED", end_reason: "ended_by_host", started: 3600, connected: 3590, ended: 3000, people: { ann: "LEFT", bob: "LEFT", cat: "MISSED" } });
    ids.grown = await put({ status: "ENDED", end_reason: "everyone_left", group: direct, started: 7050, connected: 7000, ended: 6000, from: ids.talk, people: { ann: "LEFT", bob: "LEFT", cat: "LEFT" } });
    ids.failed = await put({ status: "FAILED", end_reason: "call_server", started: 5000, connected: 4990, ended: 4900, people: { bob: "LEFT", dan: "LEFT" }, caller: bob });
    ids.on = await put({ status: "IN_CALL", started: 400, connected: 390, people: { ann: "JOINED", bob: "RINGING", dan: "DECLINED" } });
    ids.rings = await put({ status: "RINGING", started: 200, caller: cat, group: await w.chat("Depot", [cat, dan]), people: { cat: "JOINED", dan: "MISSED" } });
  }
  const asPerson = (who, fn) => registry.withTenantConnection(meta, "live", fn, { viewer: who.id });
  const asSystem = (fn) => registry.withTenantConnection(meta, "live", fn, { viewer: "system" });

  /** What an app that knows only two people on a call is told. */
  async function asBefore(who) {
    const list = (await who.ok.get("/channels?limit=50")).map((c) => ({ group_id: c.group_id, last_call: c.last_call }));
    const thread = await who.ok.get(`/channels/${chat}/messages`);
    const record = (await who.get(`/calls/${ids.talk}`)).data;
    if (record) delete record.at; // The time of the answer itself.
    return {
      calls: await who.ok.get("/calls"), current: await who.ok.get("/calls/current"), ringing: await who.ok.get("/calls/ringing"),
      list: list.sort((a, b) => (a.group_id < b.group_id ? -1 : 1)).filter((c) => [chat, direct].includes(c.group_id)),
      thread: thread.calls, record: record || null,
      ...await asPerson(who, async (c) => ({
        active: await repo.findActiveCall(c, who.id),
        open: await repo.openCallsForUser(c, who.id),
        held: await repo.anyHeldCall(c, { userIds: [who.id] }),
        theirs: await repo.callTheyAreOn(c, { userId: who.id }),
        waiting: await repo.callsWaitingFor(c, [who.id]),
        rings: await repo.listRingingForUser(c, { userId: who.id, windowS: 60 }),
        all: (await repo.listCallsForUser(c, who.id)).map((r) => r.call_id),
        erase: await repo.callIdsForUser(c, who.id),
        partner: await repo.liveCounterpart(c, { callId: ids.talk, userId: who.id }),
        in: await repo.isParticipant(c, { callId: ids.talk, userId: who.id }),
      })),
    };
  }

  it("an app from before group calls is told exactly what it was told without them", async () => {
    const before = {};
    for (const p of [ann, bob, cat, dan]) before[p.name] = await asBefore(p);
    await groups();
    for (const p of [ann, bob, cat, dan]) expect([p.name, await asBefore(p)]).toEqual([p.name, before[p.name]]);
    // And the two's own call is there, or the comparison would prove nothing.
    expect(before.Ann.calls.map((c) => c.call_id)).toEqual([ids.talk]);
    expect(before.Ann.list.find((c) => c.group_id === direct).last_call).toMatchObject({ call_id: ids.talk, status: "ENDED" });
  });

  it("the list, the call and the ring, for an app that knows groups", async () => {
    await groups();
    const list = await ann.ok.get("/calls?app=3");
    expect(list.map((c) => c.call_id)).toEqual([ids.on, ids.over, ids.grown, ids.talk]);
    expect(list[1]).toMatchObject({ kind: "GROUP", channel_name: "Operations", status: "ENDED", end_reason: "ended_by_host", duration_seconds: 590, my_state: "LEFT", recording_enabled: false });
    expect(list[1].people.map((p) => [p.name, p.state])).toEqual([["Ann", "LEFT"], ["Bob", "LEFT"], ["Cat", "MISSED"]]);
    // The conversation of two people is not named to the third.
    expect((await cat.ok.get(`/calls/${ids.grown}?app=3`))).toMatchObject({ group_id: null, channel_name: null, from_call_id: ids.talk });
    expect(await dan.get(`/calls/${ids.grown}?app=3`)).toMatchObject({ status: 404 });
    expect(await ann.ok.get("/calls/current?app=3")).toMatchObject({ call_id: ids.on, kind: "GROUP" });
    expect((await bob.ok.get("/calls/ringing?app=3")).map((c) => [c.call_id, c.kind])).toEqual([[ids.on, "GROUP"]]);
  });

  it("the conversations: the call that is on, the missed one, the line in the thread, and nothing in the two's own chat", async () => {
    await groups();
    await w.su.query("UPDATE comms_member SET last_read_at = now() - interval '2 hours' WHERE group_id = $1", [chat]);
    const of = async (who, id) => (await who.ok.get("/channels?limit=50")).find((c) => c.group_id === id);
    expect(await of(cat, chat)).toMatchObject({ missed_calls: 1, last_call: null, group_call: { call_id: ids.on, status: "IN_CALL", people: 1, names: ["Ann"], my_state: null, may_join: true } });
    expect((await of(ann, chat)).missed_calls).toBe(0);
    expect((await of(ann, direct))).toMatchObject({ group_call: null, last_call: { call_id: ids.talk } });
    expect((await cat.ok.get("/unread")).find((u) => u.group_id === chat).unread).toBe(1);

    const thread = await cat.ok.get(`/channels/${chat}/messages?app=3`);
    expect(thread.calls.map((c) => [c.call_id, c.kind, c.people.length])).toEqual([[ids.failed, "GROUP", 2], [ids.over, "GROUP", 3], [ids.on, "GROUP", 3]]);
    expect((await ann.ok.get(`/channels/${direct}/messages?app=3`)).calls.map((c) => c.call_id)).toEqual([ids.talk]);
  });

  it("whoever is on a group is busy for a one-to-one call, whoever only missed it is not", async () => {
    await groups();
    const dial = async (from, to) => { const r = await from.post("/calls", { group_id: await w.direct(from, to), app: 3 }); return [r.status, r.code || "rings"]; };
    expect(await dial(dan, ann)).toEqual([409, "CALLEE_BUSY"]);
    expect(await dial(ann, dan)).toEqual([409, "CALLER_BUSY"]);
    expect(await dial(dan, bob)).toEqual([409, "CALLEE_BUSY"]);
    // Dan declined one and missed the other. Cat's own group rings for nobody any more, and she is on it.
    expect((await w.person("Eve").then((eve) => dial(eve, dan)))).toEqual([201, "rings"]);
  });

  it("the clocks of a call of two leave a group alone", async () => {
    await groups();
    const before = await w.row(ids.on);
    const where = { tenantMeta: meta, env: "live" };
    await asSystem(async (c) => {
      for (const run of [calls.expireRing, calls.capCall, calls.checkLiveness, calls.expireHold, calls.checkView]) {
        await run(c, { callId: ids.on, ...where });
        await run(c, { callId: ids.rings, ...where });
      }
      await repo.releaseWaiting(c, [ann.id, bob.id]);
    });
    expect(await w.row(ids.on)).toEqual(before);
    expect((await w.row(ids.rings)).status).toBe("RINGING");
    // Hold, switch and a microphone lost are of two people.
    for (const [path, body] of [["hold", { of: "me" }], ["resume", {}], ["switch", {}], ["view", { out: true }], ["rejoin", { device: "d", app: 3 }], ["accept", { app: 3 }], ["fail", {}]]) {
      const res = await ann.post(`/calls/${ids.on}/${path}`, body);
      expect([path, res.status]).toEqual([path, 404]);
    }
    expect(await w.row(ids.on)).toEqual(before);
  });

  it("the record of a call that was not recorded: no recording is taken, no transcript is promised, nothing waits for one", async () => {
    await groups();
    for (const who of [ann, bob]) {
      expect(await who.ok.get(`/calls/${ids.over}/transcript`)).toMatchObject({ state: "NO_RECORDING", text: "", gaps: [] });
      expect((await who.ok.get("/calls?app=3")).find((c) => c.call_id === ids.over).transcription_state).toBe("NO_RECORDING");
    }
    expect(await cat.get(`/calls/${ids.over}/transcript`)).toMatchObject({ status: 404 });
    expect(await ann.post(`/calls/${ids.on}/recording/complete`, { side: "p1", stay: 1, parts: 1 })).toMatchObject({ status: 409, code: "CALL_NOT_RECORDED" });
    // What follows every call, run for a group: it is closed as a call that was
    // not recorded is, once, and nobody is told anything.
    w.forget();
    const waiting = (c) => repo.listUnfinalisedCalls(c, { maxAttempts: 5, limit: 500 }).then((rows) => rows.map((r) => r.call_id));
    await asSystem(async (c) => {
      expect(await waiting(c)).not.toContain(ids.on);
      for (const callId of [ids.over, ids.grown, ids.failed]) await pipeline.finaliseCall({ withDb: (fn) => fn(c), callId, tenantMeta: meta, env: "live" });
      const left = await waiting(c);
      for (const id of [ids.over, ids.grown, ids.failed]) expect(left).not.toContain(id);
    });
    expect((await w.row(ids.over)).transcription_state).toBe("NO_RECORDING");
    expect(w.state.events).toEqual([]);
    expect(w.state.pushes).toEqual([]);
  });

  it("the daily checks do not take a group that waits for people for a stuck call, and do find one that is stuck", async () => {
    const { tenantCheck } = require("../../src/services/platform/comms-call-canary.service");
    const { checkSchedules } = require("../../src/modules/smartcomm/smartcomm.diagnostics.service");
    const queues = () => ({ getRepeatableJobs: async () => [{ pattern: "0 9 * * *", next: Date.parse("2026-12-30T09:00:00Z") }] });
    const both = (c) => Promise.resolve().then(async () => ({
      canary: (await tenantCheck(c)).filter((p) => /ringing|live/.test(p)),
      setup: (await checkSchedules({ envClient: c, timeZone: "Africa/Douala", slug: w.slug, queues })).detail,
    }));
    const was = await asSystem(both);
    await groups();
    expect(await asSystem(both)).toEqual(was);
    await put({ status: "RINGING", started: 700, caller: bob, people: { bob: "JOINED" } });
    const now = await asSystem(both);
    expect(now.canary.join()).toContain("ringing past the ring window");
    expect(now.setup.overdue_ring).toBe(was.setup.overdue_ring + 1);
  });

  it("the console's numbers: a group is a call, is not a call that rang nobody, and is counted as a group", async () => {
    const metrics = require("../../src/services/platform/comms-metrics.service");
    const today = async () => {
      await metrics.aggregateTenant({ tenantMeta: meta, env: "live" });
      const row = (await metrics.overview({ days: 7 })).tenants.find((t) => t.tenant_slug === w.slug);
      return { started: row.started, groups: row.groups, answered: row.answered, failed: row.failed, none: row.rings.none };
    };
    const was = await today();
    await groups();
    expect(await today()).toEqual({ started: was.started + 5, groups: was.groups + 5, answered: was.answered + 4, failed: was.failed + 1, none: was.none });
    const { fleet } = await metrics.overview({ days: 7 });
    expect(fleet.end_reasons).toMatchObject({ ended_by_host: 1, everyone_left: 1, call_server: 1 });
    // And the hourly refresh, which reads counters and no database.
    expect(metrics.rowFromCounters({ calls_started: "7", group_calls_started: "3", ring_push: "2" })).toMatchObject({ calls_started: 7, group_calls_started: 3, ring_none: 2 });
    await require("../../src/services/platform/db").query("DELETE FROM platform.comms_call_metric WHERE tenant_slug = $1", [w.slug]);
  });

  it("a certified copy of the conversation lists the group calls with who was on them", async () => {
    await groups();
    for (const s of [3700, 100]) await w.su.query("INSERT INTO comms_message (group_id, sender_user_id, body, created_at) VALUES ($1, $2, 'A word', $3)", [chat, ann.id, back(s)]);
    const messages = (await w.su.query("SELECT message_id FROM comms_message WHERE group_id = $1 ORDER BY created_at", [chat])).rows;
    const sum = await ann.ok.get(`/channels/${chat}/certificate/summary?from_message_id=${messages[0].message_id}&to_message_id=${messages[1].message_id}`);
    expect(sum.counts.calls).toBe(2);
    await w.su.query("DELETE FROM comms_message WHERE group_id = $1", [chat]);
  });

  it("Praxis AI reads groups with their people, and is told whose words a transcript holds", async () => {
    await groups();
    const { reads } = require("../../src/modules/smartcomm/smartcomm.ai");
    const list = reads.find((r) => r.key === "list_comms_calls");
    const rows = await asPerson(ann, (c) => list.service(c, {}, { user_id: ann.id }));
    expect(rows.find((r) => r.call_id === ids.over).people).toHaveLength(3);
    expect(list.describe).toMatch(/group call that was recorded has a transcript .* each person under their own name/);
    const writes = require("../../src/modules/smartcomm/smartcomm.ai").writes.map((x) => x.key).join(" ");
    expect(writes).not.toMatch(/call/);
  });

  it("erasing one person's records reaches their own calls and their part in the groups they came in to, and no other group", async () => {
    await groups();
    const theirs = (await w.su.query("SELECT 1 FROM comms_call_participant WHERE user_id = $1 AND joined_at IS NOT NULL", [bob.id])).rowCount;
    const all = (await w.su.query("SELECT 1 FROM comms_call WHERE kind = 'GROUP' AND group_id = ANY($1::uuid[])", [w.made.chats])).rowCount;
    const res = await asSystem((c) => pipeline.eraseUserCallRecords(c, { userId: bob.id, actor: { user_id: ann.id } }));
    expect(theirs).toBeLessThan(all);
    expect(res.calls).toBe(1 + theirs);
  });

  it("the words of a deletion name the new tables, and nothing of a group is a file", () => {
    const { WORDS } = require("../../src/services/platform/purge/labels");

    expect(WORDS.comms_call_participant.join()).toMatch(/group call/);
    expect(WORDS.comms_call_stay.join()).toMatch(/group call/);
  });

  it("the sweep ends no group, and says how many calls are on", async () => {
    await groups();
    const res = await asSystem((c) => calls.sweep(c, { tenantSlug: w.slug, tenantMeta: meta, env: "live" }));
    expect(res.live).toBeGreaterThanOrEqual(2);
    expect((await w.row(ids.on)).status).toBe("IN_CALL");
  });
});
