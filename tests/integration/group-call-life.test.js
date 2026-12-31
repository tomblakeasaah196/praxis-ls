"use strict";
/**
 * The whole life of a group call (guide §3.5, §3.6), driven by requests alone
 * against the real database: everything a page can do, everything the clock
 * does by itself, and what everybody is told.
 *
 * Stand-ins: Redis, the queue, the live connections, push and the call server
 * (helpers/group-call-stand-ins.js). Self-skips without DATABASE_URL.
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

const d = process.env.DATABASE_URL ? describe : describe.skip;
jest.setTimeout(120_000);

d("a group call, from the first ring to the end", () => {
  let w;
  let ann; let bob; let cat; let dan; let eve; let zoe;
  let chat;

  beforeAll(async () => {
    w = await open();
    [ann, bob, cat, dan, eve, zoe] = await w.hire("Ann", "Bob", "Cat", "Dan", "Eve", "Zoe");
    chat = await w.chat("Operations", [ann, bob, cat, dan]);
  });
  afterEach(() => w.clean());
  afterAll(() => w && w.close());

  /** Ann, Bob and Cat on one call, each in the room. */
  async function three() {
    const a = await ann.start(chat, [bob, cat]);
    const b = await bob.join(a.callId);
    const c = await cat.join(a.callId);
    w.forget();
    return { id: a.callId, a, b, c };
  }
  const live = async (id) => (await w.row(id)).status;

  describe("starting", () => {
    it("rings whoever is ticked, on every screen and on the phone, and is a call when the second person comes in", async () => {
      const a = await ann.start(chat, [bob, cat]);
      await w.settle();
      expect(a.entry).toMatchObject({
        kind: "GROUP", status: "RINGING", channel_name: "Operations", caller_id: ann.id, host_id: ann.id, seat: 1, stay: 1,
        recording_enabled: false, max_people: 8, connected_at: null, not_rung: [], url: `ws://${w.slug}.praxisls.com/sfu`,
      });
      expect(await w.states(a.callId)).toEqual({ Ann: "JOINED", Bob: "RINGING", Cat: "RINGING" });
      expect(w.told("call:group_ringing")).toEqual(["Bob", "Cat"]);
      expect(w.lastTo(bob, "call:group_ringing")).toMatchObject({
        call_id: a.callId, channel_name: "Operations", from: { user_id: ann.id, name: "Ann" }, people: 2, recording_enabled: false,
      });
      const push = w.state.pushes.find((p) => p.user_id === bob.id);
      expect(push).toMatchObject({ title: "Ann is calling Operations", tag: `call:${a.callId}`, data: { kind: "group_ring", people: 2 } });
      expect(push.body).toBe("Incoming group call, 2 people. This call is not recorded.");

      await w.pass(10);
      const b = await bob.join(a.callId);
      expect(b.entry).toMatchObject({ status: "IN_CALL", seat: 2, stay: 1 });
      const row = await w.row(a.callId);
      expect(row.connected_at).not.toBeNull();
      expect(Date.parse(b.entry.ends_at) - Date.parse(b.entry.connected_at)).toBe(30 * 60_000);
      expect(await w.states(a.callId)).toEqual({ Ann: "JOINED", Bob: "JOINED", Cat: "RINGING" });
      expect(w.sfu.inside(a.callId).sort()).toEqual([ann.id, bob.id].sort());
      expect(w.lastTo(ann, "call:group_state").people.map((p) => [p.name, p.state, p.in_room])).toEqual([
        ["Ann", "JOINED", true], ["Bob", "JOINED", true], ["Cat", "RINGING", false],
      ]);
    });

    it("gives the seats in the order people were ticked, whatever order the database has them in", async () => {
      for (const ticked of [[bob, cat, dan], [dan, cat, bob], [cat, dan, bob]]) {
        const a = await ann.start(chat, ticked);
        expect(Object.keys(await w.states(a.callId))).toEqual(["Ann", ...ticked.map((p) => p.name)]);
        await a.leave();
      }
    });

    it("needs nobody ticked: every member reads that a call is on, and joins from the conversation", async () => {
      const a = await ann.start(chat);
      expect(w.told("call:group_ringing")).toEqual([]);
      expect(w.told("call:group_progress")).toEqual(["Ann", "Bob", "Cat", "Dan"]);
      const seen = (await dan.ok.get("/channels?limit=50")).find((c) => c.group_id === chat);
      expect(seen.group_call).toMatchObject({ call_id: a.callId, people: 1, names: ["Ann"], my_state: null, may_join: true });
      const p = await dan.join(a.callId);
      expect(p.entry.status).toBe("IN_CALL");
      await w.pass(3);
      expect(w.lastTo(bob, "call:group_progress")).toMatchObject({ call_id: a.callId, live: true, people: 2, names: ["Ann", "Dan"] });
    });

    it("is one per conversation: a second start is told to join the one that is on", async () => {
      const a = await ann.start(chat, [bob]);
      const second = await cat.post("/calls/group", { app: 3, group_id: chat, ring: [dan.id] });
      expect(second).toMatchObject({ status: 409, code: "GROUP_CALL_RUNNING" });
      expect(second.error.details).toMatchObject({ call_id: a.callId });
      expect(w.told("call:group_ringing")).toEqual(["Bob"]);
    });

    it("rings nobody when the call server is away, or full", async () => {
      w.sfu.up = false;
      expect(await ann.post("/calls/group", { app: 3, group_id: chat, ring: [bob.id] })).toMatchObject({ status: 424, code: "GROUP_CALLS_UNAVAILABLE" });
      w.sfu.up = true;
      for (let i = 0; i < 20; i += 1) await w.sfu.service.makeRoom({ callId: `other-${i}`, maxPeople: 8 });
      expect(await ann.post("/calls/group", { app: 3, group_id: chat, ring: [bob.id] })).toMatchObject({ status: 409, code: "GROUP_CALLS_FULL" });
      expect(w.told("call:group_ringing")).toEqual([]);
      expect(w.state.pushes).toEqual([]);
    });

    it("is for colleagues, from a conversation of a department, a project or a file", async () => {
      const code = async (kind) => (await ann.post("/calls/group", { app: 3, group_id: await w.chat(`A ${kind}`, [ann, bob], kind), ring: [] })).code || "started";
      expect(await code("CLIENT")).toBe("STAFF_CALLS_ONLY");
      expect(await code("AUDITOR")).toBe("STAFF_CALLS_ONLY");
      expect(await code("DIRECT")).toBe("NOT_A_GROUP_CHANNEL");
      expect((await ann.post("/calls/group", { app: 3, group_id: chat, ring: [zoe.id] })).code).toBe("CANNOT_ADD");
      expect((await zoe.post("/calls/group", { app: 3, group_id: chat, ring: [] })).status).toBe(403);
    });

    it("does not start with the switch off, and whoever is on one can still leave", async () => {
      const a = await ann.start(chat, [bob]);
      await w.flip("group_calls", false);
      try {
        const refused = await cat.post("/calls/group", { app: 3, group_id: chat, ring: [] });
        expect(refused).toMatchObject({ status: 403, code: "FEATURE_DISABLED" });
        expect(refused.error.message).toBe("Group calls are switched off for your company.");
        expect((await ann.ok.get("/calls/capabilities")).group).toBeNull();
        expect((await a.alive()).here).toBe(true);
        expect(await a.leave()).toMatchObject({ my_state: "LEFT", status: "CANCELLED" });
      } finally {
        await w.flip("group_calls", true);
      }
      expect((await ann.ok.get("/calls/capabilities")).group).toEqual({ available: true, max_people: 8 });
    });
  });

  describe("being asked", () => {
    it("a no on one device stops the others, and the rest go on being called", async () => {
      const a = await ann.start(chat, [bob, cat]);
      await w.settle();
      w.forget();
      expect(await bob.ok.post(`/calls/${a.callId}/decline`)).toMatchObject({ my_state: "DECLINED", status: "RINGING" });
      await w.settle();
      expect(w.lastTo(bob, "call:group_state").people.find((p) => p.user_id === bob.id).state).toBe("DECLINED");
      expect(w.state.pushes.filter((p) => p.user_id === bob.id)).toMatchObject([{ title: "Call ended", data: { kind: "group_cancel" } }]);
      expect(await w.states(a.callId)).toEqual({ Ann: "JOINED", Bob: "DECLINED", Cat: "RINGING" });
      expect(await bob.ok.get("/calls/ringing?app=3")).toEqual([]);
      // They may change their mind.
      expect((await bob.join(a.callId)).entry.status).toBe("IN_CALL");
    });

    it("answered on one device, the others stop, and a late no there changes nothing", async () => {
      const a = await ann.start(chat, [bob]);
      await w.settle();
      w.forget();
      await bob.join(a.callId);
      await w.settle();
      expect(w.state.pushes.filter((p) => p.user_id === bob.id)).toMatchObject([{ title: "Answered on another device" }]);
      expect(await bob.post(`/calls/${a.callId}/decline`)).toMatchObject({ status: 409, code: "CALL_MOVED_ON" });
      expect((await w.states(a.callId)).Bob).toBe("JOINED");
    });

    it("a ring lasts sixty seconds, is said five times, and is a missed call after that", async () => {
      const a = await ann.start(chat, [bob, cat]);
      await w.pass(59);
      expect((await w.states(a.callId)).Bob).toBe("RINGING");
      expect((await bob.ok.get("/calls/ringing?app=3"))[0]).toMatchObject({ kind: "GROUP", call_id: a.callId });
      expect(w.state.pushes.filter((p) => p.user_id === bob.id && p.data.kind === "group_ring").map((p) => p.data.alert)).toEqual([0, 1, 2, 3]);
      await w.pass(3);
      expect(await w.states(a.callId)).toEqual({ Ann: "JOINED", Bob: "MISSED", Cat: "MISSED" });
      expect(w.state.pushes.filter((p) => p.user_id === bob.id).pop()).toMatchObject({ title: "Missed group call: Ann", data: { outcome: "missed" } });
      // A member reads it as a missed call of the conversation, not in the bell.
      expect((await bob.ok.get("/channels?limit=50")).find((c) => c.group_id === chat).missed_calls).toBe(1);
      expect((await w.su.query("SELECT 1 FROM notification WHERE user_id = $1", [bob.id])).rowCount).toBe(0);
      // Nobody came and nobody rings: two minutes later it is over.
      await w.pass(115);
      expect(await live(a.callId)).toBe("RINGING");
      await w.pass(10);
      expect(await w.row(a.callId)).toMatchObject({ status: "NO_ANSWER", end_reason: "no_answer" });
      expect(w.lastTo(bob, "call:group_ended")).toMatchObject({ call_id: a.callId, status: "NO_ANSWER" });
      expect(w.sfu.inside(a.callId)).toBeNull();
    });

    it("do not disturb: not rung, no missed call, and free to come in", async () => {
      await w.su.query("INSERT INTO user_preference (user_id, section, key, value) VALUES ($1, 'calls', 'do_not_disturb', 'true')", [bob.id]);
      const a = await ann.start(chat, [bob, cat]);
      expect(a.entry.not_rung).toEqual([{ user_id: bob.id, name: "Bob", why: "dnd" }]);
      expect(await w.states(a.callId)).toEqual({ Ann: "JOINED", Bob: "DND", Cat: "RINGING" });
      expect(w.told("call:group_ringing")).toEqual(["Cat"]);
      expect((await bob.ok.get("/calls?app=3")).filter((c) => c.call_id === a.callId)).toEqual([]);
      expect((await bob.join(a.callId)).entry.status).toBe("IN_CALL");
      await w.su.query("DELETE FROM user_preference WHERE user_id = $1", [bob.id]);
    });

    it("somebody on another call is not rung: they read that one is on, and join it when theirs is over", async () => {
      const other = await w.talking(bob, zoe);
      const a = await ann.start(chat, [bob, cat]);
      expect(a.entry.not_rung).toEqual([{ user_id: bob.id, name: "Bob", why: "busy" }]);
      expect((await w.states(a.callId)).Bob).toBe("BUSY");
      expect(w.told("call:group_ringing")).toEqual(["Cat"]);
      expect(w.told("call:group_state")).toEqual(["Ann", "Bob", "Cat"]);
      expect(await bob.post(`/calls/${a.callId}/join`, { app: 3 })).toMatchObject({ status: 409, code: "ON_ANOTHER_CALL" });
      await bob.ok.post(`/calls/${other}/hangup`);
      expect((await bob.join(a.callId)).entry.status).toBe("IN_CALL");
    });

    it("whoever rings or waits for me when I join a group is told I am on a call", async () => {
      const a = await ann.start(chat, [bob]);
      const theirs = await zoe.ok.post("/calls", { group_id: await w.direct(zoe, bob), app: 3 }).catch((e) => e);
      // Bob is being rung by the group, so Zoe hears busy at once.
      expect(String(theirs)).toMatch(/409/);
      await bob.ok.post(`/calls/${a.callId}/decline`);
      const ring = await zoe.ok.post("/calls", { group_id: await w.direct(zoe, bob), app: 3 });
      await bob.join(a.callId);
      expect(await w.row(ring.call_id)).toMatchObject({ status: "BUSY" });
      expect(w.lastTo(zoe, "call:busy") || w.lastTo(zoe, "call:ended") || w.lastTo(zoe, "call:declined")).toBeTruthy();
    });

    it("a group that rings me while I come into another one stops, and reads that I am on a call", async () => {
      const a = await ann.start(chat, [bob, cat]);
      const other = await w.chat("Accounts", [eve, bob]);
      const theirs = await eve.start(other, [bob]);
      expect(theirs.entry.not_rung).toEqual([{ user_id: bob.id, name: "Bob", why: "busy" }]);
      w.forget();
      await bob.join(theirs.callId);
      expect(await w.states(a.callId)).toEqual({ Ann: "JOINED", Bob: "BUSY", Cat: "RINGING" });
      // Those calling him read it, and so do his other screens, which stop ringing.
      for (const who of [ann, bob]) {
        const said = w.state.events.filter((e) => e.userId === who.id && e.event === "call:group_state" && e.payload.call_id === a.callId).pop().payload;
        expect(said.people.find((p) => p.user_id === bob.id).state).toBe("BUSY");
      }
      await w.pass(62);
      // Not a missed call: he was on one, and reads that this one is going on.
      expect(await w.states(a.callId)).toEqual({ Ann: "JOINED", Bob: "BUSY", Cat: "MISSED" });
    });
  });

  describe("on it", () => {
    it("somebody from outside the conversation is added, and reads who was on the call they missed", async () => {
      const { id } = await three();
      expect(await zoe.get(`/calls/${id}?app=3`)).toMatchObject({ status: 404 });
      const answer = await bob.ok.post(`/calls/${id}/people`, { user_ids: [zoe.id], app: 3 });
      expect(answer.people.find((p) => p.user_id === zoe.id)).toMatchObject({ state: "RINGING", invited_by: bob.id, seat: 4 });
      expect(w.lastTo(zoe, "call:group_ringing")).toMatchObject({ from: { name: "Bob" }, people: 3, channel_name: "Operations" });
      expect(w.lastTo(cat, "call:group_notice")).toMatchObject({ what: "added", by: { name: "Bob" }, who: { name: "Zoe" } });
      await w.pass(62);
      expect((await w.states(id)).Zoe).toBe("MISSED");
      const bell = (await w.su.query("SELECT title, body, link_url AS url FROM notification WHERE user_id = $1", [zoe.id])).rows;
      expect(bell).toEqual([{ title: "Missed group call: Bob", body: "It came from Operations. Open the call to see who was on it.", url: `/comms/calls/${id}` }]);
      expect((await zoe.ok.get(`/calls/${id}?app=3`)).people.map((p) => p.name)).toEqual(["Ann", "Bob", "Cat", "Zoe"]);
      expect((await zoe.join(id)).entry.status).toBe("IN_CALL");
      await w.su.query("DELETE FROM notification WHERE user_id = $1", [zoe.id]);
    });

    it("the host takes somebody out: they are gone from the room, and come back only when they are asked again", async () => {
      const { id, c } = await three();
      expect(await bob.del(`/calls/${id}/people/${cat.id}`)).toMatchObject({ status: 403, code: "NOT_HOST" });
      await ann.ok.del(`/calls/${id}/people/${cat.id}`);
      expect(w.sfu.inside(id)).not.toContain(cat.id);
      expect(w.lastTo(cat, "call:group_notice")).toMatchObject({ what: "removed", by: { name: "Ann" } });
      expect(w.lastTo(cat, "call:group_state").people.find((p) => p.user_id === cat.id).state).toBe("REMOVED");
      expect(await cat.post(`/calls/${id}/join`, { app: 3 })).toMatchObject({ status: 403, code: "CALL_REMOVED" });
      // The pass in her hand opens nothing.
      expect(() => w.sfu.enter(c.entry.pass)).toThrow(/cancelled/);
      expect((await c.alive()).here).toBe(false);
      await bob.ok.post(`/calls/${id}/people`, { user_ids: [cat.id], app: 3 });
      expect((await w.states(id)).Cat).toBe("RINGING");
      expect((await cat.join(id)).entry).toMatchObject({ seat: 3, stay: 2 });
    });

    it("a host who takes somebody out does not wait for the call server, which may need seconds", async () => {
      const { id } = await three();
      const slow = jest.spyOn(w.sfu.service, "remove").mockReturnValue(new Promise(() => {}));
      try {
        await ann.ok.del(`/calls/${id}/people/${cat.id}`);
        expect(slow).toHaveBeenCalledWith({ callId: id, userId: cat.id });
        expect((await w.states(id)).Cat).toBe("REMOVED");
        expect(w.lastTo(cat, "call:group_notice")).toMatchObject({ what: "removed", by: { name: "Ann" } });
      } finally {
        slow.mockRestore();
      }
    });

    it("whoever called somebody may take that back while it rings, and nobody else but the host", async () => {
      const { id } = await three();
      await bob.ok.post(`/calls/${id}/people`, { user_ids: [zoe.id], app: 3 });
      expect(await cat.del(`/calls/${id}/people/${zoe.id}`)).toMatchObject({ code: "NOT_HOST" });
      await bob.ok.del(`/calls/${id}/people/${zoe.id}`);
      expect((await w.states(id)).Zoe).toBe("REMOVED");
      expect(await ann.del(`/calls/${id}/people/${ann.id}`)).toMatchObject({ status: 422, code: "USE_LEAVE" });
    });

    it("the microphones: the host closes one, or all, or locks them, and only their owner opens one again", async () => {
      const { id, c } = await three();
      expect((await bob.post(`/calls/${id}/people/${cat.id}/mute`)).code).toBe("NOT_HOST");
      expect((await ann.ok.post(`/calls/${id}/people/${cat.id}/mute`)).muted).toEqual([cat.id]);
      expect([bob, cat].map((p) => w.sfu.mic(id, p.id))).toEqual(["open", "muted"]);
      expect(w.lastTo(cat, "call:group_notice")).toMatchObject({ what: "muted", by: { name: "Ann" }, who: { name: "Cat" } });
      expect((await ann.ok.post(`/calls/${id}/mute-all`)).muted.sort()).toEqual([bob.id, cat.id].sort());
      expect(w.sfu.mic(id, ann.id)).toBe("open");

      expect((await ann.ok.post(`/calls/${id}/lock`, { locked: true })).mics_locked).toBe(true);
      expect([ann, bob, cat].map((p) => w.sfu.mic(id, p.id))).toEqual(["open", null, null]);
      // Coming in later, or again, brings no microphone either.
      await c.leave();
      await cat.join(id);
      expect(w.sfu.mic(id, cat.id)).toBeNull();
      await ann.ok.post(`/calls/${id}/lock`, { locked: false });
      expect(w.lastTo(bob, "call:group_notice")).toMatchObject({ what: "unlocked" });
    });

    it("the host names who leads next, hands over, and leads again after coming back", async () => {
      const { id, a, b } = await three();
      await w.pass(5);
      expect((await bob.post(`/calls/${id}/host`, { user_id: bob.id })).code).toBe("NOT_HOST");
      await ann.ok.post(`/calls/${id}/host`, { next: cat.id });
      await a.leave();
      expect((await w.row(id)).host_id).toBe(cat.id);
      expect(w.lastTo(bob, "call:group_notice")).toMatchObject({ what: "host", who: { name: "Cat" } });
      const back = await ann.join(id);
      expect(back.entry).toMatchObject({ host_id: ann.id, stay: 2, seat: 1 });
      // Named for later and then left: whoever has been on it longest leads.
      await back.leave();
      expect((await w.row(id)).host_id).toBe(bob.id);
      await bob.ok.post(`/calls/${id}/host`, { user_id: cat.id });
      expect((await w.row(id)).host_id).toBe(cat.id);
      // Dan was never on it.
      expect(await cat.post(`/calls/${id}/host`, { user_id: dan.id })).toMatchObject({ status: 404 });
      expect(await cat.post(`/calls/${id}/host`, { user_id: ann.id })).toMatchObject({ status: 409, code: "NOT_ON_THE_CALL_NOW" });
      await b.leave();
    });

    it("the host leaves while the microphones are locked: whoever leads now can speak", async () => {
      const { id, a } = await three();
      await ann.ok.post(`/calls/${id}/lock`, { locked: true });
      await a.leave();
      expect((await w.row(id)).host_id).toBe(bob.id);
      expect(w.sfu.open.get(id).people.get(bob.id).may.length).toBe(1);
      expect(w.sfu.open.get(id).people.get(cat.id).may).toEqual([]);
    });

    it("the ninth person is refused, and reads why", async () => {
      const more = await w.hire("Fay", "Gus", "Hal");
      const { id } = await three();
      await ann.ok.post(`/calls/${id}/people`, { user_ids: [dan, eve, zoe, more[0]].map((p) => p.id), app: 3 });
      const two = await ann.post(`/calls/${id}/people`, { user_ids: [more[1].id, more[2].id], app: 3 });
      expect(two).toMatchObject({ status: 409, code: "CALL_FULL" });
      expect(two.error.message).toBe("This call is full (8 people).");
      // All of them or none: the eighth place is still free.
      await ann.ok.post(`/calls/${id}/people`, { user_ids: [more[1].id], app: 3 });
      expect(await bob.post(`/calls/${id}/people`, { user_ids: [more[2].id], app: 3 })).toMatchObject({ code: "CALL_FULL" });
      expect(Object.values(await w.states(id)).filter((s) => s === "JOINED" || s === "RINGING")).toHaveLength(8);
    });
  });

  describe("who may", () => {
    it("somebody outside gets the 404 of a call that does not exist, whatever they try", async () => {
      const { id } = await three();
      const nowhere = "00000000-0000-4000-8000-000000000000";
      const tries = [
        ["get", ""], ["post", "/join", { app: 3 }], ["post", "/leave", {}], ["post", "/alive", { app: 3, stay: 1 }], ["post", "/decline", {}],
        ["post", "/people", { user_ids: [bob.id], app: 3 }], ["post", `/people/${bob.id}/mute`, {}], ["post", "/mute-all", {}],
        ["post", "/lock", { locked: true }], ["post", "/host", { user_id: bob.id }], ["post", "/end", {}], ["post", "/hangup", {}],
        ["post", "/record", { on: true }], ["get", "/turn"], ["get", "/transcript"], ["get", "/summary"],
      ];
      for (const [method, tail, body] of tries) {
        const at = (call) => zoe[method](`/calls/${call}${tail}${method === "get" ? "?app=3" : ""}`, body);
        const here = await at(id);
        expect([tail, here.status, here.code]).toEqual([tail, 404, "NOT_FOUND"]);
        expect((await at(nowhere)).error.message).toBe(here.error.message);
      }
      expect(await zoe.del(`/calls/${id}/people/${bob.id}`)).toMatchObject({ status: 404 });
      expect(await w.states(id)).toEqual({ Ann: "JOINED", Bob: "JOINED", Cat: "JOINED" });
    });

    it("a page that does not say it knows groups is given none", async () => {
      const { id } = await three();
      expect(await bob.ok.get("/calls")).toEqual([]);
      expect(await bob.ok.get("/calls/current")).toBeNull();
      expect(await bob.ok.get("/calls/ringing")).toEqual([]);
      expect(await bob.get(`/calls/${id}`)).toMatchObject({ status: 404 });
      expect(await bob.post("/calls/group", { group_id: chat, ring: [] })).toMatchObject({ status: 422 });
      expect(await bob.post("/calls/group", { app: 2, group_id: chat, ring: [] })).toMatchObject({ status: 422 });
      expect(await bob.post(`/calls/${id}/join`, {})).toMatchObject({ status: 422 });
      // The same reads, from a page that does.
      expect((await bob.ok.get("/calls?app=3")).map((c) => c.call_id)).toEqual([id]);
      expect(await bob.ok.get("/calls/current?app=3")).toMatchObject({ call_id: id, kind: "GROUP", my_state: "JOINED" });
    });

    it("where the company does not record it is not recorded, and says so", async () => {
      const { id } = await three();
      expect((await ann.ok.get(`/calls/${id}?app=3`)).recording_enabled).toBe(false);
      expect(await ann.post(`/calls/${id}/record`, { on: true })).toMatchObject({ status: 409, code: "RECORDING_OFF" });
      expect(await bob.post(`/calls/${id}/record`, { on: true })).toMatchObject({ status: 403, code: "NOT_CALLER" });
      expect(await ann.ok.post(`/calls/${id}/record`, { on: false })).toMatchObject({ recording_enabled: false });
    });
  });

  describe("the end", () => {
    it("End for Everyone is the host's, and the room is closed", async () => {
      const { id } = await three();
      expect(await bob.post(`/calls/${id}/end`)).toMatchObject({ code: "NOT_HOST" });
      await w.pass(90);
      await ann.ok.post(`/calls/${id}/end`);
      expect(await w.row(id)).toMatchObject({ status: "ENDED", end_reason: "ended_by_host" });
      expect((await w.row(id)).duration_seconds).toBeGreaterThanOrEqual(89);
      expect(w.sfu.inside(id)).toBeNull();
      expect(w.told("call:group_ended")).toEqual(["Ann", "Bob", "Cat"]);
      expect(w.lastTo(dan, "call:group_progress")).toMatchObject({ live: false });
      expect(await w.states(id)).toEqual({ Ann: "LEFT", Bob: "LEFT", Cat: "LEFT" });
      expect(await bob.post(`/calls/${id}/join`, { app: 3 })).toMatchObject({ status: 409, code: "CALL_MOVED_ON" });
    });

    it("whoever started it goes before anybody came: it is cancelled, and nobody rings any more", async () => {
      const a = await ann.start(chat, [bob, cat]);
      await w.settle();
      await a.leave();
      await w.settle();
      expect(await w.row(a.callId)).toMatchObject({ status: "CANCELLED", end_reason: "cancelled" });
      expect(w.state.pushes.filter((p) => p.user_id === bob.id).pop().title).toBe("Missed group call: Ann");
      expect(w.sfu.inside(a.callId)).toBeNull();
    });

    it("the last one leaves", async () => {
      const { id, a, b, c } = await three();
      await a.leave(); await b.leave();
      expect(await live(id)).toBe("IN_CALL");
      await c.leave();
      expect(await w.row(id)).toMatchObject({ status: "ENDED", end_reason: "everyone_left" });
    });

    it("one person alone is given two minutes, and the line in the conversation goes", async () => {
      const { id, a, b } = await three();
      await a.leave(); await b.leave();
      await w.pass(115);
      expect(await live(id)).toBe("IN_CALL");
      await w.pass(10);
      expect(await w.row(id)).toMatchObject({ status: "ENDED", end_reason: "everyone_left" });
      expect((await dan.ok.get("/channels?limit=50")).find((c) => c.group_id === chat).group_call).toBeNull();
    });

    it("thirty minutes, to the second it was promised", async () => {
      const { id } = await three();
      await w.pass(30 * 60 - 10);
      expect(await live(id)).toBe("IN_CALL");
      expect(await w.states(id)).toEqual({ Ann: "JOINED", Bob: "JOINED", Cat: "JOINED" });
      await w.pass(15);
      expect(await w.row(id)).toMatchObject({ status: "ENDED", end_reason: "max_duration", duration_seconds: 1800 });
    });

    it("a ring that is never answered keeps a call waiting ten minutes at most", async () => {
      const a = await ann.start(chat, [bob]);
      for (let i = 0; i < 11 && (await live(a.callId)) === "RINGING"; i += 1) {
        await ann.post(`/calls/${a.callId}/people`, { user_ids: [bob.id], app: 3 });
        await w.pass(62);
      }
      expect(await w.row(a.callId)).toMatchObject({ status: "NO_ANSWER" });
    });
  });

  describe("who is really there", () => {
    it("a page that dies is noticed, and the person left when they were last heard", async () => {
      const { id, c } = await three();
      await w.pass(40);
      c.dies();
      await w.pass(80);
      expect(await w.states(id)).toEqual({ Ann: "JOINED", Bob: "JOINED", Cat: "LEFT" });
      const left = (await w.su.query("SELECT extract(epoch FROM now() - state_at) AS s FROM comms_call_participant WHERE call_id = $1 AND user_id = $2", [id, cat.id])).rows[0];
      expect(Number(left.s)).toBeGreaterThan(78);
      expect(Number(left.s)).toBeLessThan(105);
    });

    it("one sign is enough: silent but in the room, or out of the room but heard, and they stay", async () => {
      const { id, b, c } = await three();
      c.beats = false;
      w.sfu.gone(id, b.who.id);
      await w.pass(200);
      expect(await w.states(id)).toEqual({ Ann: "JOINED", Bob: "JOINED", Cat: "JOINED" });
    });

    it("a page that closes and opens again is a refresh; one that does not is gone in thirty seconds", async () => {
      const { id, b, c } = await three();
      await c.leave({ closing: true });
      await b.leave({ closing: true });
      await w.pass(5);
      const back = await cat.join(id, { stay: c.stay });
      expect(back.stay).toBe(c.stay);
      await w.pass(27);
      expect(await w.states(id)).toEqual({ Ann: "JOINED", Bob: "LEFT", Cat: "JOINED" });
    });

    it("a page that was only put aside, and says so by going on, is not gone", async () => {
      const { id, c } = await three();
      await cat.ok.post(`/calls/${id}/leave`, { stay: c.stay, closing: true });
      await w.pass(40);
      expect((await w.states(id)).Cat).toBe("JOINED");
    });

    it("a goodbye from an older page takes nobody out", async () => {
      const { id, c } = await three();
      const phone = await cat.join(id);
      expect(phone.stay).toBe(2);
      expect(await cat.ok.post(`/calls/${id}/leave`, { stay: c.stay })).toMatchObject({ my_state: "JOINED", stay: 2 });
      expect((await c.alive()).here).toBe(false);
      c.beats = false;
      expect((await w.states(id)).Cat).toBe("JOINED");
    });

    it("a room that is not there for one look changes nothing; for two, the call ends and says why", async () => {
      const { id } = await three();
      w.sfu.open.delete(id);
      await w.pass(32);
      expect(await live(id)).toBe("IN_CALL");
      await w.sfu.service.makeRoom({ callId: id, maxPeople: 10 });
      await w.pass(35);
      expect(await live(id)).toBe("IN_CALL");
      w.sfu.open.delete(id);
      await w.pass(75);
      expect(await w.row(id)).toMatchObject({ status: "FAILED", end_reason: "call_server" });
      expect(w.lastTo(bob, "call:group_ended")).toMatchObject({ status: "FAILED", reason: "call_server" });
    });

    it("a call server that does not answer for one look is not a call that is over", async () => {
      const { id } = await three();
      w.sfu.up = false;
      await w.pass(32);
      expect(await live(id)).toBe("IN_CALL");
      w.sfu.up = true;
      await w.pass(60);
      expect(await w.states(id)).toEqual({ Ann: "JOINED", Bob: "JOINED", Cat: "JOINED" });
    });

    it("Praxis itself away for two minutes ends nobody's call", async () => {
      const { id, a, b, c } = await three();
      const pages = [a, b, c];
      for (const p of pages) p.beats = false;
      const jobs = w.state.jobs.splice(0);
      await w.pass(120);
      // Cat's sound is between two connections at that moment: neither sign of her is there.
      w.sfu.gone(id, cat.id);
      // It is up again: what the queue had is overdue and runs first, before any page is heard.
      w.state.jobs.push(...jobs.map((j) => ({ ...j, due: Date.now() })));
      await w.redis.set("presence:serving", String(Date.now() - 1_000));
      for (const p of pages) { p.beats = true; p.nextBeat = Date.now() + 3_000; }
      await w.pass(60);
      expect(await w.states(id)).toEqual({ Ann: "JOINED", Bob: "JOINED", Cat: "JOINED" });
      expect(await live(id)).toBe("IN_CALL");
    });

    it("with Redis away nobody is taken out, and the call can still be ended", async () => {
      const { id, c } = await three();
      c.dies();
      w.redis._state.fail = true;
      const look = w.state.jobs.find((j) => j.name === "group-look" && !j.done);
      await w.run(look);
      expect((await w.states(id)).Cat).toBe("JOINED");
      await ann.ok.post(`/calls/${id}/end`);
      w.redis._state.fail = false;
      expect(await live(id)).toBe("ENDED");
    });

    it("somebody in the room who has no place on the call is taken out", async () => {
      const { id } = await three();
      w.sfu.open.get(id).people.set(zoe.id, { may: [], mic: null, by: 0 });
      await w.pass(32);
      expect(w.sfu.inside(id)).not.toContain(zoe.id);
    });

    it("the five-minute sweep picks up a call whose jobs were lost, and closes rooms nobody has", async () => {
      const { id, a, b, c } = await three();
      for (const p of [a, b, c]) p.dies();
      w.state.jobs.length = 0;
      await w.pass(200);
      await w.sfu.service.makeRoom({ callId: "00000000-0000-4000-8000-00000000abcd", maxPeople: 8 });
      w.sfu.open.get("00000000-0000-4000-8000-00000000abcd").since = new Date(Date.now() - 46 * 60_000);
      const registry = require("../../src/services/tenant/registry.service");
      const meta = await registry.resolveBySlug(w.slug);
      await registry.withTenantConnection(meta, "live", (cli) => require("../../src/modules/smartcomm/smartcomm.call.service").sweep(cli, { tenantMeta: meta, env: "live" }));
      await w.pass(32);
      expect(await w.row(id)).toMatchObject({ status: "ENDED", end_reason: "everyone_left" });
      expect(w.sfu.open.size).toBe(0);
    });
  });
});
