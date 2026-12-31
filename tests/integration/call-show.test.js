"use strict";
/**
 * Sharing a screen in a call of two (guide, chapter G5), driven by requests alone
 * against the real database. What every test here comes back to: the call stays the
 * one it is, and what is shared in it comes and goes. The call server is the
 * stand-in, and refuses a picture as LiveKit does.
 */
const mockStand = () => require("./helpers/group-call-stand-ins").mocks;
jest.mock("../../src/config/redis", () => mockStand().redis());
jest.mock("../../src/jobs/queue-producer", () => mockStand().queue());
jest.mock("../../src/realtime", () => mockStand().realtime());
jest.mock("../../src/shared/push/push.service", () => mockStand().push());
jest.mock("../../src/modules/smartcomm/smartcomm.room.service", () => mockStand().room());
jest.mock("../../src/services/tenant/db-credential.service", () => mockStand().login());
jest.mock("../../src/shared/http/rate-limit", () => mockStand().limits());

const { TrackSource } = require("livekit-server-sdk");
const { open } = require("./helpers/group-call-world");
const { config } = require("../../src/config/env");

const d = process.env.DATABASE_URL ? describe : describe.skip;
jest.setTimeout(120_000);

/** The first page that draws a shared screen. */
const NEW = 5;

d("sharing a screen in a call of two", () => {
  let w;
  let ann; let bob; let cat; let zoe;

  beforeAll(async () => {
    w = await open();
    [ann, bob, cat, zoe] = await w.hire("Ann", "Bob", "Cat", "Zoe");
  });
  afterEach(() => w.clean());
  afterAll(() => w && w.close());

  const talking = async (apps = [NEW, NEW]) => {
    const id = await w.talking(ann, bob, { apps });
    w.forget();
    return id;
  };
  const press = (who, id, more = {}) => who.post(`/calls/${id}/show`, { on: true, ...more });
  const stop = (who, id) => who.post(`/calls/${id}/show`, { on: false });
  const wayIn = (who, id) => who.post(`/calls/${id}/screen`);
  /** Pressed, and the picture is in the room; the other one looks at it. */
  async function shows(who, other, id) {
    const said = (await who.ok.post(`/calls/${id}/show`, { on: true }));
    w.sfu.enter(said.pass);
    expect(w.sfu.show(id, who.id)).toBe(true);
    w.sfu.enter((await other.ok.post(`/calls/${id}/screen`)).pass);
    return said;
  }
  const heard = (who) => { const p = w.lastTo(who, "call:screen"); return p && [w.nameOf(p.presenter_id) || null, p.people_rev]; };
  const rowOf = async (id) => { const r = await w.row(id); return { status: r.status, kind: r.kind, shows: w.nameOf(r.presenter_id) || null }; };

  it("one of them shares and the other gets a way in to look; neither can send a voice there, and it is still their call", async () => {
    const id = await talking();
    const said = await press(ann, id);
    expect(said).toMatchObject({ status: 200, data: { call_id: id, presenter_id: ann.id, people_rev: 1 } });
    expect(said.data.url).toMatch(/^wss?:\/\/.+\/sfu$/);
    expect([heard(ann), heard(bob)]).toEqual([["Ann", 1], ["Ann", 1]]);

    w.sfu.enter(said.data.pass);
    const look = (await bob.ok.post(`/calls/${id}/screen`));
    w.sfu.enter(look.pass);
    const may = (who) => w.sfu.open.get(id).people.get(who.id).may;
    expect([may(ann), may(bob)]).toEqual([[TrackSource.SCREEN_SHARE], []]);
    expect([w.sfu.mic(id, ann.id), w.sfu.mic(id, bob.id)]).toEqual([null, null]);
    expect([w.sfu.show(id, bob.id), w.sfu.show(id, ann.id)]).toEqual([false, true]);

    // One row, of two people, with nobody in the tables of a group; and one line.
    expect(await rowOf(id)).toEqual({ status: "IN_CALL", kind: "DIRECT", shows: "Ann" });
    expect(await w.states(id)).toEqual({});
    expect((await bob.ok.get("/calls?app=4")).map((c) => c.call_id)).toEqual([id]);
    expect(w.told("call:group_state")).toEqual([]);
  });

  it("each of them has a relay of their own for it, and not the one of their voices", async () => {
    const id = await talking();
    const token = (await w.row(id)).turn_token;
    const relay = jest.spyOn(require("../../src/modules/smartcomm/smartcomm.turn.service"), "iceConfigFor");
    try {
      await press(ann, id);
      await wayIn(bob, id);
      expect(relay.mock.calls.map(([asked]) => asked.token)).toEqual([`${token}-s1`, `${token}-s2`]);
    } finally {
      relay.mockRestore();
    }
  });

  it("Stop takes it away and closes the room; the call goes on, and the other one can share next", async () => {
    const id = await talking();
    await shows(ann, bob, id);
    expect((await stop(ann, id)).data).toEqual({ call_id: id, presenter_id: null, people_rev: 2 });
    expect([heard(ann), heard(bob)]).toEqual([[null, 2], [null, 2]]);
    expect(w.sfu.inside(id)).toBeNull();
    expect(await rowOf(id)).toMatchObject({ status: "IN_CALL", shows: null });
    expect(await wayIn(bob, id)).toMatchObject({ status: 409, code: "NOBODY_SHOWS" });
    await shows(bob, ann, id);
    expect(w.sfu.pictures(id)).toEqual([bob.id]);
    // A Stop that comes late ends nothing of the next one.
    expect((await stop(ann, id)).data.presenter_id).toBe(bob.id);
    expect(w.sfu.pictures(id)).toEqual([bob.id]);
  });

  it("both press at the same moment: one of them shares, the other reads who", async () => {
    const id = await talking();
    const both = await Promise.all([press(ann, id), press(bob, id)]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
    const no = both.find((r) => r.status === 409);
    const first = both[0].status === 200 ? ann : bob;
    expect(no).toMatchObject({ code: "SOMEONE_IS_SHOWING", error: { message: `${first.name} is already sharing a screen.`, details: { user_id: first.id } } });
    expect((await rowOf(id)).shows).toBe(first.name);
    expect(w.sfu.inside(id)).toEqual([]);
  });

  it("the other one shares while the first one's Stop is still on its way: the room stays, and only they may send in it", async () => {
    const repo = require("../../src/modules/smartcomm/smartcomm.call.repo");
    const id = await talking();
    await shows(ann, bob, id);
    const may = (who) => w.sfu.open.get(id).people.get(who.id).may;
    expect([may(ann), may(bob)]).toEqual([[TrackSource.SCREEN_SHARE], []]);
    const clear = repo.clearPresenter;
    const between = jest.spyOn(repo, "clearPresenter").mockImplementationOnce(async (...a) => {
      const now = await clear(...a);
      w.sfu.enter((await bob.ok.post(`/calls/${id}/show`, { on: true })).pass);
      return now;
    });
    // Committed before Bob presses, as two presses a moment apart are.
    await ann.ok.post(`/calls/${id}/show`, { on: false });
    between.mockRestore();
    expect((await rowOf(id)).shows).toBe("Bob");
    expect([may(ann), may(bob)]).toEqual([[], [TrackSource.SCREEN_SHARE]]);
  });

  it("the room was closed a moment too late: the next way in makes it again", async () => {
    const id = await talking();
    const said = await press(ann, id);
    w.sfu.open.delete(id);
    expect(() => w.sfu.enter(said.data.pass)).toThrow("no such room");
    w.sfu.enter((await wayIn(ann, id)).data.pass);
    expect(w.sfu.show(id, ann.id)).toBe(true);
  });

  describe("it is over without anybody pressing Stop", () => {
    it("the page of whoever shares is refreshed: they are told, and the call goes on", async () => {
      const id = await talking();
      await shows(ann, bob, id);
      const back = await ann.ok.post(`/calls/${id}/rejoin`, { device: "page-2", app: NEW });
      expect(back).toMatchObject({ call_id: id, presenter_id: null, people_rev: 2, screen_lost: true });
      expect(heard(bob)).toEqual([null, 2]);
      expect([w.sfu.inside(id), await rowOf(id)]).toEqual([null, { status: "IN_CALL", kind: "DIRECT", shows: null }]);
    });

    it("the page of whoever looks is refreshed: it reads that a screen is shared, and gets a way in again", async () => {
      const id = await talking();
      await shows(ann, bob, id);
      const back = await bob.ok.post(`/calls/${id}/rejoin`, { device: "page-2", app: NEW });
      expect(back).toMatchObject({ presenter_id: ann.id, people_rev: 1 });
      expect(back).not.toHaveProperty("screen_lost");
      w.sfu.enter((await wayIn(bob, id)).data.pass);
      expect(w.sfu.pictures(id)).toEqual([ann.id]);
    });

    it.each([["whoever shares", () => ann], ["whoever looks", () => bob]])("%s hangs up: the call ends and the room with it", async (_who, who) => {
      const id = await talking();
      await shows(ann, bob, id);
      await who().ok.post(`/calls/${id}/hangup`);
      expect([w.sfu.inside(id), await rowOf(id)]).toEqual([null, { status: "ENDED", kind: "DIRECT", shows: null }]);
      expect(await wayIn(bob, id)).toMatchObject({ status: 409, code: "CALL_MOVED_ON" });
      expect(await press(bob, id)).toMatchObject({ status: 409, code: "CALL_MOVED_ON" });
      // The Stop of a page that hears of the end a moment later is no failure.
      expect(await stop(ann, id)).toMatchObject({ status: 200, data: { presenter_id: null } });
    });

    it("nobody is heard any more: the call ends, as without a picture", async () => {
      const id = await talking();
      await shows(ann, bob, id);
      for (const page of w.pages.filter((p) => p.callId === id)) page.dies();
      await w.pass(200);
      expect([w.sfu.inside(id), await rowOf(id)]).toEqual([null, { status: "ENDED", kind: "DIRECT", shows: null }]);
    });

    it("the job that closes what is left over: not while somebody shares, and always once the call is over", async () => {
      const registry = require("../../src/services/tenant/registry.service");
      const { closeLeftOver } = require("../../src/modules/smartcomm/smartcomm.group-call.clock");
      const meta = await registry.resolveBySlug(w.slug);
      const leftOver = () => registry.withTenantConnection(meta, "live", (c) => closeLeftOver(c), { viewer: "system" });
      const id = await talking();
      await shows(ann, bob, id);
      await leftOver();
      expect(w.sfu.pictures(id)).toEqual([ann.id]);
      const theRoom = w.sfu.open.get(id);
      await ann.ok.post(`/calls/${id}/hangup`);
      expect(w.sfu.inside(id)).toBeNull();
      // The call server did not hear of it: the job finds the room.
      w.sfu.open.set(id, theRoom);
      await leftOver();
      expect(w.sfu.inside(id)).toBeNull();
    });

    it("somebody is added: while it rings the picture stays, and it ends with the call of two", async () => {
      const id = await talking();
      await shows(ann, bob, id);
      const group = (await ann.ok.post(`/calls/${id}/people`, { user_ids: [cat.id], app: NEW })).call_id;
      expect(w.sfu.pictures(id)).toEqual([ann.id]);
      await cat.join(group);
      await ann.join(group);
      await bob.join(group);
      expect([w.sfu.inside(id), await rowOf(id)]).toEqual([null, { status: "ENDED", kind: "DIRECT", shows: null }]);
      expect((await w.row(group)).presenter_id).toBeNull();
      expect((await ann.post(`/calls/${group}/show`, { on: true })).data.presenter_id).toBe(ann.id);
    });
  });

  it("a page that missed the word reads it with its next sign of life", async () => {
    const id = await talking();
    expect(await bob.ok.post(`/calls/${id}/alive`, { app: NEW })).toMatchObject({ presenter_id: null, people_rev: 0 });
    await press(ann, id);
    expect(await bob.ok.post(`/calls/${id}/alive`, { app: NEW })).toMatchObject({ presenter_id: ann.id, people_rev: 1 });
    expect(await bob.ok.get("/calls/current?app=4")).toMatchObject({ call_id: id, presenter_id: ann.id, people_rev: 1 });
  });

  describe("who may", () => {
    it("somebody outside gets the 404 of a call that does not exist", async () => {
      const id = await talking();
      expect(await press(zoe, id)).toMatchObject({ status: 404, code: "NOT_FOUND" });
      await press(ann, id);
      expect(await wayIn(zoe, id)).toMatchObject({ status: 404, code: "NOT_FOUND" });
      expect(await ann.post(`/calls/${id}/show`, { on: false, user_id: bob.id })).toMatchObject({ status: 403, code: "NOT_YOUR_SCREEN" });
    });

    it.each([3, 4])("the other one has an old page open (%i; 4 draws a screen in a group only): whoever wanted to share reads it, and nothing is made", async (old) => {
      const id = await talking([NEW, old]);
      const no = await press(ann, id);
      expect(no).toMatchObject({ status: 409, code: "OTHER_APP_OLD" });
      expect(no.error.message).toBe("Bob has an old version open and cannot see your screen. After the call, ask them to press Reload.");
      expect([w.sfu.inside(id), (await rowOf(id)).shows]).toEqual([null, null]);
      // They pressed Reload, and their page said how new it is.
      await bob.ok.post(`/calls/${id}/alive`, { app: NEW });
      expect((await press(ann, id)).status).toBe(200);
    });

    it("on hold nothing is shared, and not while it still rings", async () => {
      const id = await talking();
      await bob.ok.post(`/calls/${id}/hold`);
      expect(await press(ann, id)).toMatchObject({ status: 409, code: "CALL_ON_HOLD" });
      await bob.ok.post(`/calls/${id}/resume`);
      expect((await press(ann, id)).status).toBe(200);
      await ann.ok.post(`/calls/${id}/hangup`);
      const rings = (await ann.ok.post("/calls", { group_id: (await w.row(id)).group_id, app: NEW })).call_id;
      expect(await press(ann, rings)).toMatchObject({ status: 409, code: "CALL_MOVED_ON" });
      expect(w.sfu.inside(rings)).toBeNull();
    });

    it("the call server is away, or carries all it can: the call is not touched", async () => {
      const id = await talking();
      w.sfu.up = false;
      expect(await press(ann, id)).toMatchObject({ status: 424, code: "GROUP_CALLS_UNAVAILABLE" });
      w.sfu.up = true;
      for (let i = 0; i < config.GROUP_CALL_MAX_LIVE; i += 1) w.sfu.open.set(`other-${i}`, { people: new Map(), since: new Date(), max: 4 });
      expect(await press(ann, id)).toMatchObject({ status: 409, code: "GROUP_CALLS_FULL", error: { message: "Too many calls and screens are open right now. Try again in a few minutes." } });
      expect(await rowOf(id)).toEqual({ status: "IN_CALL", kind: "DIRECT", shows: null });
      // Its own room, still open from a moment ago, takes nobody's place.
      w.sfu.open.delete("other-0");
      w.sfu.open.set(id, { people: new Map(), since: new Date(), max: 4 });
      expect((await press(ann, id)).status).toBe(200);
      // Away while a screen is shared: not a 503, with which every page would say that
      // Praxis itself is gone. And whoever stops is not kept waiting for it.
      w.sfu.up = false;
      expect(await wayIn(bob, id)).toMatchObject({ status: 424, code: "GROUP_CALLS_UNAVAILABLE" });
      expect((await stop(ann, id)).status).toBe(200);
      expect(await rowOf(id)).toEqual({ status: "IN_CALL", kind: "DIRECT", shows: null });
    });

    it("a locked page goes on sharing its window and stops it; it begins nothing and is shown nothing", async () => {
      const id = await talking();
      const keys = {};
      for (const who of [ann, bob]) keys[who.name] = (await who.ok.post(`/calls/${id}/rejoin`, { device: "page-2", app: NEW })).call_key;
      const held = (who, what, body) => w.send(who, "post", `/held-call/${what}`, body, { key: keys[who.name] });
      expect(await held(ann, "show", { on: true })).toMatchObject({ status: 409, code: "NOT_ON_THIS_CALL" });
      await shows(ann, bob, id);
      expect(await held(bob, "screen")).toMatchObject({ status: 409, code: "NOT_ON_THIS_CALL" });
      expect((await held(ann, "screen")).data.pass).toEqual(expect.any(String));
      expect(await held(ann, "show", { on: false })).toMatchObject({ status: 200, data: { presenter_id: null } });
      expect(w.sfu.inside(id)).toBeNull();
    });
  });
});
