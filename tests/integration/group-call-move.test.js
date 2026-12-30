"use strict";
/**
 * Add Someone on a call of two people, which becomes a group (guide §3.7),
 * driven by requests alone against the real database.
 *
 * The rule every test here comes back to: the two of them are on ONE call that
 * works, at every moment. Their own call goes on until both are heard in the
 * group, and whatever fails on the way, it is still there.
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

d("a call of two people becomes a group", () => {
  let w;
  let ann; let bob; let cat; let dan; let zoe;

  beforeAll(async () => {
    w = await open();
    [ann, bob, cat, dan, zoe] = await w.hire("Ann", "Bob", "Cat", "Dan", "Zoe");
  });
  afterEach(() => w.clean());
  afterAll(() => w && w.close());

  const add = (who, id, whom) => who.post(`/calls/${id}/people`, { user_ids: whom.map((p) => p.id), app: 3 });
  /** Ann and Bob are talking, and Ann has called Cat into it. */
  async function growing(whom = [cat]) {
    const two = await w.talking(ann, bob);
    w.forget();
    const res = await add(ann, two, whom);
    if (res.status !== 200) throw new Error(`${res.status} ${res.code}`);
    return { two, id: res.data.call_id, said: res.data };
  }
  const status = async (id) => { const r = await w.row(id); return [r.status, r.end_reason]; };

  it("the new person is called and nothing changes for the two, until the answer; then both come over and their own call ends", async () => {
    const { two, id, said } = await growing();
    expect(said).toMatchObject({ kind: "GROUP", status: "RINGING", from_call_id: two, host_id: ann.id, caller_id: ann.id, group_id: null, channel_name: null, not_rung: [] });
    expect(await w.states(id)).toEqual({ Ann: "WAITING", Bob: "WAITING", Cat: "RINGING" });
    expect(await status(two)).toEqual(["IN_CALL", null]);
    // Cat reads who calls and how many, and not the conversation of the other two.
    expect(w.lastTo(cat, "call:group_ringing")).toMatchObject({ from: { name: "Ann" }, group_id: null, channel_name: null, people: 2 });
    await w.settle();
    expect(w.state.pushes.find((p) => p.user_id === cat.id).title).toBe("Ann is calling you to a group call");
    expect(await cat.get(`/calls/${two}`)).toMatchObject({ status: 404 });
    // The two read, on their own call, that somebody is being called into it.
    expect(w.told("call:group_state")).toEqual(["Ann", "Bob", "Cat"]);
    expect((await bob.ok.get("/calls/current?app=3"))).toMatchObject({ call_id: two, group_call: { call_id: id, status: "RINGING", my_state: "WAITING" } });
    // There is nothing to come into yet.
    expect(await bob.post(`/calls/${id}/join`, { app: 3 })).toMatchObject({ status: 409, code: "CALL_STILL_RINGING" });

    await w.pass(8);
    w.forget();
    await cat.join(id);
    expect(await status(id)).toEqual(["IN_CALL", null]);
    expect(w.told("call:group_move")).toEqual(["Ann", "Bob"]);
    expect(w.lastTo(ann, "call:group_move")).toEqual({ call_id: id, from_call_id: two });

    await ann.join(id);
    expect(await status(two)).toEqual(["IN_CALL", null]);
    await bob.join(id);
    expect(await status(two)).toEqual(["ENDED", "became_group"]);
    expect(await w.states(id)).toEqual({ Ann: "JOINED", Bob: "JOINED", Cat: "JOINED" });
    expect(w.lastTo(ann, "call:ended")).toMatchObject({ call_id: two, reason: "became_group" });
    // Each of them now has two calls in the list: theirs, and the group.
    expect((await ann.ok.get("/calls?app=3")).map((c) => [c.call_id, c.kind || "DIRECT"])).toEqual([[id, "GROUP"], [two, "DIRECT"]]);
    // A fourth, by whoever is on it.
    expect((await add(cat, id, [dan])).data.people.find((p) => p.user_id === dan.id)).toMatchObject({ state: "RINGING", seat: 4 });
  });

  it("the new person says no: the two never stopped talking", async () => {
    const { two, id } = await growing();
    await cat.ok.post(`/calls/${id}/decline`);
    expect(await status(id)).toEqual(["NO_ANSWER", "no_answer"]);
    expect(await status(two)).toEqual(["IN_CALL", null]);
    expect(w.lastTo(ann, "call:group_ended")).toMatchObject({ from_call_id: two, status: "NO_ANSWER" });
    expect(w.sfu.inside(id)).toBeNull();
    // And they may try somebody else.
    expect((await add(bob, two, [dan])).status).toBe(200);
  });

  it("nobody answers for a minute: the same, and the missed call is in the bell", async () => {
    const { two, id } = await growing();
    await w.pass(62);
    expect(await status(id)).toEqual(["NO_ANSWER", "no_answer"]);
    expect(await status(two)).toEqual(["IN_CALL", null]);
    const bell = (await w.su.query("SELECT title, body, link_url AS url FROM notification WHERE user_id = $1", [cat.id])).rows;
    expect(bell).toEqual([{ title: "Missed group call: Ann", body: "Open the call to see who was on it.", url: `/comms/calls/${id}` }]);
    await w.su.query("DELETE FROM notification WHERE user_id = $1", [cat.id]);
  });

  it("the two hang up while the third is ringing: the ring stops", async () => {
    const { two, id } = await growing();
    await w.settle();
    await bob.ok.post(`/calls/${two}/hangup`);
    await w.settle();
    expect(await status(two)).toEqual(["ENDED", "hangup"]);
    expect(await status(id)).toEqual(["CANCELLED", "cancelled"]);
    expect(w.lastTo(cat, "call:group_ended")).toMatchObject({ call_id: id, status: "CANCELLED" });
    expect(w.state.pushes.filter((p) => p.user_id === cat.id).pop().title).toBe("Missed group call: Ann");
  });

  it("the host takes the ring back: no group, and the two go on", async () => {
    const { two, id } = await growing();
    await ann.ok.del(`/calls/${id}/people/${cat.id}`);
    expect(await status(id)).toEqual(["CANCELLED", "cancelled"]);
    expect(await status(two)).toEqual(["IN_CALL", null]);
  });

  it("one of the two hangs up in the middle of the move: the other goes on with the new person", async () => {
    const { two, id } = await growing();
    await cat.join(id);
    await ann.join(id);
    await bob.ok.post(`/calls/${two}/hangup`);
    expect(await status(two)).toEqual(["ENDED", "hangup"]);
    expect(await status(id)).toEqual(["IN_CALL", null]);
    expect(await w.states(id)).toEqual({ Ann: "JOINED", Bob: "LEFT", Cat: "JOINED" });
  });

  it("Leave on the group while their own call is still on is a hang-up of that call too", async () => {
    const { two, id } = await growing();
    await cat.join(id);
    expect(await bob.ok.post(`/calls/${id}/leave`)).toMatchObject({ my_state: "LEFT" });
    expect((await status(two))[0]).toBe("ENDED");
    expect(await w.states(id)).toEqual({ Ann: "WAITING", Bob: "LEFT", Cat: "JOINED" });
    await ann.join(id);
    expect(await status(id)).toEqual(["IN_CALL", null]);
  });

  it("neither of the two arrives: the group is given up, and their own call goes on", async () => {
    const { two, id } = await growing();
    await cat.join(id);
    await w.pass(29);
    expect(await status(id)).toEqual(["IN_CALL", null]);
    await w.pass(3);
    expect(await status(id)).toEqual(["FAILED", "call_server"]);
    expect(await status(two)).toEqual(["IN_CALL", null]);
    expect(w.lastTo(cat, "call:group_ended")).toMatchObject({ reason: "call_server" });
  });

  it("only one of them arrives in thirty seconds: the group is the call, and the other may still come", async () => {
    const { two, id } = await growing();
    await cat.join(id);
    await ann.join(id);
    await w.pass(32);
    expect(await status(two)).toEqual(["ENDED", "became_group"]);
    expect(await w.states(id)).toEqual({ Ann: "JOINED", Bob: "LEFT", Cat: "JOINED" });
    await bob.join(id);
    expect((await w.states(id)).Bob).toBe("JOINED");
  });

  it("arriving is being heard from inside the room, not only asking for the pass", async () => {
    const { two, id } = await growing();
    await cat.join(id);
    await ann.join(id);
    const pass = await bob.ok.post(`/calls/${id}/join`, { app: 3 });
    expect((await w.states(id)).Bob).toBe("JOINED");
    expect(await status(two)).toEqual(["IN_CALL", null]);
    await (await w.page(bob, pass, { enter: false })).enter();
    expect(await status(two)).toEqual(["ENDED", "became_group"]);
  });

  it("the other one's page is too old to come over: said before anybody is called", async () => {
    const two = await w.talking(ann, bob, { apps: [2, 1] });
    const res = await add(ann, two, [cat]);
    expect(res).toMatchObject({ status: 409, code: "OTHER_APP_OLD" });
    expect(res.error.message).toBe("Bob has an old version open, so nobody can be added to this call. After the call, ask them to press Reload.");
    expect(w.told("call:group_ringing")).toEqual([]);
  });

  it("somebody who is not taking calls: said, and no group is made", async () => {
    await w.su.query("INSERT INTO user_preference (user_id, section, key, value) VALUES ($1, 'calls', 'do_not_disturb', 'true')", [cat.id]);
    const two = await w.talking(ann, bob);
    expect(await add(ann, two, [cat])).toMatchObject({ status: 409, code: "CALLEE_DND" });
    expect((await w.su.query("SELECT 1 FROM comms_call WHERE from_call_id = $1", [two])).rowCount).toBe(0);
    await w.su.query("DELETE FROM user_preference WHERE user_id = $1", [cat.id]);
  });

  it("somebody on another call reads that they are asked, and has a minute to come", async () => {
    const other = await w.talking(cat, zoe);
    const { two, id, said } = await growing([cat]);
    expect(said.not_rung).toEqual([{ user_id: cat.id, name: "Cat", why: "busy" }]);
    expect(await status(id)).toEqual(["RINGING", null]);
    await w.pass(20);
    await cat.ok.post(`/calls/${other}/hangup`);
    await cat.join(id);
    expect(await status(id)).toEqual(["IN_CALL", null]);
    expect(await status(two)).toEqual(["IN_CALL", null]);
  });

  it("a call on hold: finish it first; and while a person is being called in, no Hold and Answer", async () => {
    const two = await w.talking(ann, bob);
    // Zoe rings Ann, who puts Bob on hold for her.
    const third = await zoe.ok.post("/calls", { group_id: await w.direct(zoe, ann), app: 3 });
    await ann.ok.post(`/calls/${third.call_id}/accept`, { app: 3, hold: true });
    for (const id of [two, third.call_id]) {
      const res = await add(ann, id, [cat]);
      expect(res).toMatchObject({ status: 409, code: "CALL_CANNOT_GROW" });
      expect(res.error.message).toBe("Finish the call on hold first, then add someone.");
    }
    await zoe.ok.post(`/calls/${third.call_id}/hangup`);
    await ann.ok.post(`/calls/${two}/resume`);

    const res = await add(ann, two, [cat]);
    expect(res.status).toBe(200);
    const again = await zoe.ok.post("/calls", { group_id: await w.direct(zoe, ann), app: 3 });
    expect(await ann.post(`/calls/${again.call_id}/accept`, { app: 3, hold: true })).toMatchObject({ status: 409, code: "CALL_CANNOT_HOLD" });
    // A phone call that takes the microphone still puts them on hold.
    expect((await ann.post(`/calls/${two}/hold`, { of: "me" })).status).toBe(200);
    await ann.ok.post(`/calls/${two}/resume`);
    // Cat answers: Zoe, who was waiting for Ann, is told Ann cannot be put through.
    await cat.join(res.data.call_id);
    expect((await status(again.call_id))[0]).not.toBe("RINGING");
    expect((await w.row(again.call_id)).status).toBe("BUSY");
  });

  it("the company stops group calls in the middle: the two can still hang up both", async () => {
    const { two, id } = await growing();
    await w.flip("group_calls", false);
    try {
      expect(await add(bob, two, [dan])).toMatchObject({ status: 403, code: "FEATURE_DISABLED" });
      await ann.ok.post(`/calls/${two}/hangup`);
      expect((await status(id))[0]).toBe("CANCELLED");
    } finally {
      await w.flip("group_calls", true);
    }
  });

  it("the call server goes away before the move: their call was never at risk", async () => {
    const { two, id } = await growing();
    w.sfu.up = false;
    expect(await cat.post(`/calls/${id}/join`, { app: 3 })).toMatchObject({ status: 503, code: "GROUP_CALLS_UNAVAILABLE" });
    await w.pass(65);
    expect(await status(two)).toEqual(["IN_CALL", null]);
    expect((await status(id))[0]).toBe("NO_ANSWER");
    expect(await add(ann, two, [dan])).toMatchObject({ status: 503, code: "GROUP_CALLS_UNAVAILABLE" });
  });
});
