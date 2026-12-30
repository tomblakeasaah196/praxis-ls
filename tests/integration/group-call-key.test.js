"use strict";
/**
 * Praxis is locked and the group call goes on (guide §3.10): the page has the
 * call's own key and nothing else. It says it is there, comes back after a
 * refresh and leaves, and anybody who walks up to the screen reads no name.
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

d("a locked page on a group call", () => {
  let w;
  let ann; let bob; let cat;
  let chat;
  let id; let page; let key;
  const held = (method, tail = "", body = undefined) => w.send(cat, method, `/held-call${tail}`, body, { key });

  beforeAll(async () => {
    w = await open();
    [ann, bob, cat] = await w.hire("Annabel", "Bobby", "Catherine");
    chat = await w.chat("The secret project", [ann, bob, cat]);
  });
  beforeEach(async () => {
    const a = await ann.start(chat, [bob, cat]);
    id = a.callId;
    await bob.join(id);
    page = await cat.join(id);
    key = page.entry.call_key;
  });
  afterEach(() => w.clean());
  afterAll(() => w && w.close());

  const NAMES = /Annabel|Bobby|Catherine|secret|avatar/i;

  it("says that it is there, and reads how the call stands, without a name", async () => {
    const now = await held("get");
    expect(now).toMatchObject({ status: 200, data: { call_id: id, kind: "GROUP", status: "IN_CALL", my_state: "JOINED", stay: page.stay, recording_enabled: false } });
    const beat = await held("post", "/alive", { app: 2, stay: page.stay });
    expect(beat).toMatchObject({ status: 200, data: { here: true } });
    expect(JSON.stringify([now.data, beat.data])).not.toMatch(NAMES);
    // It counts as being there.
    page.beats = false;
    w.sfu.gone(id, cat.id);
    await w.pass(30);
    await held("post", "/alive", { app: 2, stay: page.stay });
    await w.pass(35);
    expect((await w.states(id)).Catherine).toBe("JOINED");
  });

  it("comes back after a refresh into its own stay, with a new pass and still without a name", async () => {
    await held("post", "/leave", { stay: page.stay, closing: true });
    const back = await held("post", "/join", { app: 2, stay: page.stay });
    expect(back.status).toBe(200);
    expect(back.data).toMatchObject({ stay: page.stay, seat: 3, channel_name: null });
    expect(back.data.people.map((p) => p.state)).toEqual(["JOINED", "JOINED", "JOINED"]);
    expect(JSON.stringify({ ...back.data, pass: null, call_key: null })).not.toMatch(NAMES);
    expect(w.sfu.enter(back.data.pass)).toMatchObject({ callId: id, userId: cat.id });
  });

  it("leaves; and what it left it does not come back into", async () => {
    expect(await held("post", "/leave", { stay: page.stay })).toMatchObject({ data: { my_state: "LEFT" } });
    expect(await held("post", "/join", { app: 2 })).toMatchObject({ status: 409, code: "CALL_MOVED_ON" });
    // Hang up is the same thing said by a page that knows one button.
    const again = await cat.join(id);
    key = again.entry.call_key;
    expect(await held("post", "/hangup", {})).toMatchObject({ data: { my_state: "LEFT" } });
  });

  it("opens nothing else in Praxis, and no other call", async () => {
    for (const path of ["/calls?app=2", `/calls/${id}?app=2`, "/calls/current?app=2", "/channels"]) {
      expect((await w.send(cat, "get", path, undefined, { key })).status).toBe(401);
    }
    expect((await w.send(cat, "post", `/calls/${id}/people`, { user_ids: [bob.id] }, { key })).status).toBe(401);
    // Hold belongs to a call of two.
    expect((await held("post", "/hold", { of: "me" })).status).toBe(404);
  });

  it("has no recording to send of a call that is not recorded", async () => {
    expect(await held("post", "/recording/complete", { side: "p3", stay: 1, parts: 1 })).toMatchObject({ status: 409, code: "CALL_NOT_RECORDED" });
  });

  it("the key of somebody who was taken out opens nothing", async () => {
    await ann.ok.del(`/calls/${id}/people/${cat.id}`);
    expect(await held("get")).toMatchObject({ status: 401, code: "CALL_KEY_REFUSED" });
    expect(await held("post", "/join", { app: 2 })).toMatchObject({ status: 401 });
  });

  it("the key of an account that is switched off opens nothing", async () => {
    await w.su.query("UPDATE app_user SET status = 'SUSPENDED' WHERE user_id = $1", [cat.id]);
    await w.redis._reset();
    expect(await held("get")).toMatchObject({ status: 401 });
    await w.su.query("UPDATE app_user SET status = 'ACTIVE' WHERE user_id = $1", [cat.id]);
    await w.redis._reset();
  });

  it("after the end it reads that the call is over, for ten minutes", async () => {
    await ann.ok.post(`/calls/${id}/end`);
    expect(await held("get")).toMatchObject({ status: 200, data: { status: "ENDED", end_reason: "ended_by_host" } });
    page.beats = false;
    await w.pass(601);
    expect(await held("get")).toMatchObject({ status: 401 });
  });

  it("a ring's key does not exist: only coming in gives one", async () => {
    const other = await w.chat("Other", [ann, bob]);
    await ann.ok.post(`/calls/${id}/end`);
    const a = await ann.start(other, [bob]);
    const seen = await bob.ok.get(`/calls/${a.callId}?app=2`);
    expect(seen.call_key).toBeUndefined();
    expect(JSON.stringify(w.lastTo(bob, "call:group_ringing"))).not.toMatch(/call_key|pass"/);
    // A key made for a call one never came into opens nothing.
    key = require("../../src/modules/smartcomm/smartcomm.call.key").issue({ callId: a.callId, userId: cat.id, slug: w.slug, group: true });
    expect(await held("get")).toMatchObject({ status: 401 });
  });
});
