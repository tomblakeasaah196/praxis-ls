"use strict";
/**
 * Showing a screen in a group call (guide, chapter G5), driven by requests alone
 * against the real database: who shows, who may stop it, and every way a picture
 * goes away without anybody pressing Stop. The call server is the stand-in, and
 * refuses a picture as LiveKit does.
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
const { TrackSource } = require("livekit-server-sdk");

const d = process.env.DATABASE_URL ? describe : describe.skip;
jest.setTimeout(120_000);

d("showing a screen in a group call", () => {
  let w;
  let ann; let bob; let cat; let dan; let zoe;
  let chat;

  beforeAll(async () => {
    w = await open();
    [ann, bob, cat, dan, zoe] = await w.hire("Ann", "Bob", "Cat", "Dan", "Zoe");
    chat = await w.chat("Operations", [ann, bob, cat, dan]);
  });
  afterEach(() => w.clean());
  afterAll(() => w && w.close());

  /** Ann (the host), Bob and Cat on one call, each in the room. */
  async function three() {
    const a = await ann.start(chat, [bob, cat]);
    const b = await bob.join(a.callId);
    const c = await cat.join(a.callId);
    w.forget();
    return { id: a.callId, a, b, c };
  }
  const press = (who, id, more = {}) => who.post(`/calls/${id}/show`, { on: true, ...more });
  const stop = (who, id, more = {}) => who.post(`/calls/${id}/show`, { on: false, ...more });
  /** Pressed, answered, and the picture is in the room. */
  async function shows(who, id) {
    const res = await press(who, id);
    expect([res.status, res.code]).toEqual([200, undefined]);
    expect(w.sfu.show(id, who.id)).toBe(true);
    return res.data;
  }
  const presenter = async (id) => w.nameOf((await w.row(id)).presenter_id) || null;
  const may = (id, who) => w.sfu.open.get(id).people.get(who.id).may;
  const read = (who) => w.nameOf(w.lastTo(who, "call:group_state").presenter_id) || null;

  it("one person shows, and everybody reads who; the right is there when the answer is", async () => {
    const { id } = await three();
    expect(w.sfu.show(id, bob.id)).toBe(false);
    const now = await shows(bob, id);
    expect(now.presenter_id).toBe(bob.id);
    expect(may(id, bob)).toEqual([TrackSource.MICROPHONE, TrackSource.SCREEN_SHARE]);
    expect(may(id, cat)).toEqual([TrackSource.MICROPHONE]);
    expect([ann, bob, cat].map(read)).toEqual(["Bob", "Bob", "Bob"]);
  });

  it("a second person reads who is showing, and shows once the first has stopped", async () => {
    const { id } = await three();
    await shows(bob, id);
    const no = await press(cat, id);
    expect(no).toMatchObject({ status: 409, code: "SOMEONE_IS_SHOWING", error: { details: { user_id: bob.id } } });
    expect(no.error.message).toBe("Bob is already sharing a screen.");
    expect(w.sfu.show(id, cat.id)).toBe(false);
    expect((await stop(bob, id)).data.presenter_id).toBeNull();
    // The picture goes with the right, whatever Bob's page does.
    expect(w.sfu.pictures(id)).toEqual([]);
    await shows(cat, id);
    expect(w.sfu.pictures(id)).toEqual([cat.id]);
  });

  it("pressing twice is showing once", async () => {
    const { id } = await three();
    await shows(bob, id);
    expect((await press(bob, id)).status).toBe(200);
    expect(w.sfu.pictures(id)).toEqual([bob.id]);
  });

  it("two people press at the same moment, a hundred times: one shows, the other reads who", async () => {
    const { id } = await three();
    const won = { Bob: 0, Cat: 0 };
    for (let i = 0; i < 100; i += 1) {
      const both = await Promise.all(i % 2 ? [press(bob, id), press(cat, id)] : [press(cat, id), press(bob, id)].reverse());
      expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
      const [winner, loser] = both[0].status === 200 ? [bob, cat] : [cat, bob];
      const no = both.find((r) => r.status === 409);
      expect([no.code, no.error.message]).toEqual(["SOMEONE_IS_SHOWING", `${winner.name} is already sharing a screen.`]);
      expect([w.sfu.show(id, winner.id), w.sfu.show(id, loser.id)]).toEqual([true, false]);
      expect(await presenter(id)).toBe(winner.name);
      won[winner.name] += 1;
      await stop(winner, id);
      expect(w.sfu.pictures(id)).toEqual([]);
    }
    expect(won.Bob + won.Cat).toBe(100);
  });

  it("the host may stop it, and the others may not", async () => {
    const { id } = await three();
    await shows(bob, id);
    expect(await stop(cat, id, { user_id: bob.id })).toMatchObject({ status: 403, code: "NOT_HOST" });
    // Without a name it is one's own, and Cat shows nothing.
    expect((await stop(cat, id)).data.presenter_id).toBe(bob.id);
    expect(w.sfu.pictures(id)).toEqual([bob.id]);
    expect((await stop(ann, id, { user_id: bob.id })).data.presenter_id).toBeNull();
    expect(w.sfu.pictures(id)).toEqual([]);
    expect(w.lastTo(bob, "call:group_notice")).toMatchObject({ what: "show_stopped", by: { name: "Ann" }, who: { name: "Bob" } });
  });

  it("a Stop that comes late ends nobody else's picture, the host's own included", async () => {
    const { id } = await three();
    await shows(ann, id);
    await stop(ann, id);
    await shows(bob, id);
    expect((await stop(ann, id)).data.presenter_id).toBe(bob.id);
    expect((await stop(ann, id, { user_id: ann.id })).data.presenter_id).toBe(bob.id);
    expect(w.sfu.pictures(id)).toEqual([bob.id]);
  });

  describe("it is over without anybody pressing Stop", () => {
    it("whoever shows leaves", async () => {
      const { id, b } = await three();
      await shows(bob, id);
      await b.leave();
      expect(await presenter(id)).toBeNull();
      expect([ann, cat].map(read)).toEqual([null, null]);
      await shows(cat, id);
    });

    it("whoever shows goes to another call, with End and Join", async () => {
      const { id } = await three();
      await shows(bob, id);
      const there = await dan.start(await w.chat("Rates", [bob, dan]), []);
      await bob.join(there.callId, { app: 4, leave_current: true });
      expect(await presenter(id)).toBeNull();
      expect([ann, cat].map(read)).toEqual([null, null]);
      expect(may(there.callId, bob)).toEqual([TrackSource.MICROPHONE]);
    });

    it("whoever shows is taken out", async () => {
      const { id } = await three();
      await shows(bob, id);
      await ann.ok.del(`/calls/${id}/people/${bob.id}`);
      expect([await presenter(id), w.sfu.pictures(id)]).toEqual([null, []]);
    });

    it("their page is refreshed: it comes back with its number and without its picture", async () => {
      const { id, b } = await three();
      await shows(bob, id);
      const back = await bob.join(id, { stay: b.stay });
      expect(back.entry).toMatchObject({ stay: b.stay, presenter_id: null });
      expect(w.sfu.pictures(id)).toEqual([]);
      expect(w.sfu.show(id, bob.id)).toBe(false);
      expect([ann, cat].map(read)).toEqual([null, null]);
    });

    it("they continue on another device", async () => {
      const { id } = await three();
      await shows(bob, id);
      expect((await bob.join(id)).entry).toMatchObject({ stay: 2, presenter_id: null });
      // The first page still thinks it shows, and is told that its place is gone.
      expect(await press(bob, id, { stay: 1 })).toMatchObject({ status: 409, code: "NOT_ON_THIS_CALL" });
      await shows(bob, id);
      expect((await stop(bob, id, { stay: 1 })).data.presenter_id).toBe(bob.id);
    });

    it("their browser is gone, and nobody hears of them", async () => {
      const { id, b } = await three();
      await shows(bob, id);
      b.dies();
      await w.pass(80);
      expect(await w.states(id)).toMatchObject({ Bob: "LEFT" });
      expect(await presenter(id)).toBeNull();
    });

    it("the call ends", async () => {
      const { id } = await three();
      await shows(bob, id);
      await ann.ok.post(`/calls/${id}/end`);
      expect(await w.row(id)).toMatchObject({ status: "ENDED", presenter_id: null });
      expect(await press(bob, id)).toMatchObject({ status: 409, code: "CALL_MOVED_ON" });
    });

    it("the picture never came, or stopped without a word: said for two looks of the clock, and no longer", async () => {
      const { id } = await three();
      expect((await press(bob, id)).status).toBe(200);
      await w.pass(35);
      expect(await presenter(id)).toBe("Bob");
      await w.pass(35);
      expect(await presenter(id)).toBeNull();
      expect(may(id, bob)).toEqual([TrackSource.MICROPHONE]);
      expect(read(cat)).toBeNull();
    });

    it("somebody who stops and shares again has two looks once more", async () => {
      const { id } = await three();
      await press(bob, id);
      await w.pass(35);
      await stop(bob, id);
      await press(bob, id);
      await w.pass(35);
      expect(await presenter(id)).toBe("Bob");
    });
  });

  it("group calls are switched off meanwhile: nobody begins, and whoever shares can stop", async () => {
    const { id } = await three();
    await shows(bob, id);
    await w.flip("group_calls", false);
    try {
      expect((await press(cat, id)).code).toBe("FEATURE_DISABLED");
      expect(await stop(bob, id)).toMatchObject({ status: 200, data: { presenter_id: null } });
    } finally {
      await w.flip("group_calls", true);
    }
  });

  it("a page that lost only its line goes on showing", async () => {
    const { id, b } = await three();
    await shows(bob, id);
    const back = await bob.join(id, { stay: b.stay, showing: true });
    expect(back.entry.presenter_id).toBe(bob.id);
    expect(w.sfu.show(id, bob.id)).toBe(true);
    // The picture is there, look after look.
    await w.pass(200);
    expect(await presenter(id)).toBe("Bob");
  });

  it("a page that says it is showing, and is not, gets nothing by it", async () => {
    const { id, c } = await three();
    await shows(bob, id);
    expect((await cat.join(id, { stay: c.stay, showing: true })).entry.presenter_id).toBe(bob.id);
    expect(may(id, cat)).toEqual([TrackSource.MICROPHONE]);
    // Another device of Bob's cannot take the picture over by saying so.
    expect((await bob.join(id, { showing: true })).entry.presenter_id).toBeNull();
  });

  it("the call server does not give the right: nobody shows, and the person reads why", async () => {
    const { id } = await three();
    w.sfu.up = false;
    const no = await press(bob, id);
    expect(no).toMatchObject({ status: 503, code: "SCREEN_NOT_SHOWN" });
    expect(no.error.message).toBe("Your screen could not be shared. Try again.");
    expect([await presenter(id), read(cat)]).toEqual([null, null]);
    w.sfu.up = true;
    await shows(bob, id);
  });

  it("with the microphones locked a screen can still be shown, and showing opens no microphone", async () => {
    const { id } = await three();
    await ann.ok.post(`/calls/${id}/lock`, { locked: true });
    await shows(bob, id);
    expect(may(id, bob)).toEqual([TrackSource.SCREEN_SHARE]);
    expect(w.sfu.mic(id, bob.id)).toBeNull();
    await stop(bob, id);
    expect(may(id, bob)).toEqual([]);
  });

  it("who has an old page open is known, so that whoever shows can be told who does not see it", async () => {
    const a = await ann.start(chat, [bob, cat]);
    // 3 records a group, and does not draw a screen.
    await bob.join(a.callId, { app: 3 });
    await cat.join(a.callId, { app: 4 });
    const { people } = w.lastTo(ann, "call:group_state");
    expect(people.map((p) => [p.name, p.sees_screen])).toEqual([["Ann", false], ["Bob", false], ["Cat", true]]);
  });

  describe("who may", () => {
    it("somebody outside gets the 404 of a call that does not exist; a member who is not on it is told to join", async () => {
      const { id } = await three();
      expect(await press(zoe, id)).toMatchObject({ status: 404, code: "NOT_FOUND" });
      expect(await press(dan, id)).toMatchObject({ status: 409, code: "NOT_ON_THIS_CALL" });
      expect(await presenter(id)).toBeNull();
    });

    it("a call of two is not this one's business", async () => {
      const two = await w.talking(ann, bob);
      expect(await press(ann, two)).toMatchObject({ status: 404, code: "NOT_FOUND" });
    });

    it("a locked page can stop its picture, begins none, and reads no name", async () => {
      const { id, b } = await three();
      await shows(bob, id);
      const held = (body) => w.send(bob, "post", "/held-call/show", body, { key: b.entry.call_key });
      const said = await held({ on: false, stay: b.stay });
      expect(said).toMatchObject({ status: 200, data: { presenter_id: null, channel_name: null } });
      expect(said.data.people.some((p) => "name" in p)).toBe(false);
      expect(w.sfu.pictures(id)).toEqual([]);
      expect(await held({ on: true, stay: b.stay })).toMatchObject({ status: 409, code: "NOT_ON_THIS_CALL" });
    });

    it("a locked page stops its own only, the host's too", async () => {
      const { id, a } = await three();
      await shows(bob, id);
      const no = await w.send(ann, "post", "/held-call/show", { on: false, user_id: bob.id }, { key: a.entry.call_key });
      expect(no).toMatchObject({ status: 409, code: "NOT_ON_THIS_CALL" });
      expect([await presenter(id), w.sfu.pictures(id)]).toEqual(["Bob", [bob.id]]);
    });
  });
});
