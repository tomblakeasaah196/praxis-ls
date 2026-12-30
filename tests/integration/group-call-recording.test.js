"use strict";
/**
 * Whether a group call is recorded, who decides it and who is told (guide §3.7,
 * D10 to D12), and what becomes of the summary of a call that grew from two
 * people's own.
 */
const mockStand = () => require("./helpers/group-call-stand-ins").mocks;
jest.mock("../../src/config/redis", () => mockStand().redis());
jest.mock("../../src/jobs/queue-producer", () => mockStand().queue());
jest.mock("../../src/realtime", () => mockStand().realtime());
jest.mock("../../src/shared/push/push.service", () => mockStand().push());
jest.mock("../../src/modules/smartcomm/smartcomm.room.service", () => mockStand().room());
jest.mock("../../src/services/tenant/db-credential.service", () => mockStand().login());
jest.mock("../../src/shared/http/rate-limit", () => mockStand().limits());
jest.mock("../../src/services/storage.service", () => mockStand().storage());
jest.mock("../../src/services/ai/transcription.service", () => mockStand().groq());
jest.mock("../../src/services/ai/gemini-transcription.service", () => mockStand().gemini());
jest.mock("../../src/services/ai/llm.service", () => mockStand().writer());
jest.mock("../../src/services/platform/ai-vendor.service", () => mockStand().vendors());
jest.mock("../../src/services/platform/alert-routing.service", () => mockStand().alerts());
jest.mock("../../src/modules/ai/governance/governance.service", () => mockStand().allowance());

const { open } = require("./helpers/group-call-world");
const { hasFfmpeg } = require("../helpers/spoken-tones");
const pipeline = require("../../src/modules/smartcomm/smartcomm.call.pipeline.service");
const registry = require("../../src/services/tenant/registry.service");
const requestContext = require("../../src/config/request-context");

const d = process.env.DATABASE_URL && hasFfmpeg ? describe : describe.skip;
jest.setTimeout(120_000);

const SAYS = ["good morning everybody", "le camion est au portail", "we load on Friday"];
const [MORNING, CAMION, FRIDAY] = SAYS.keys();

d("the recording of a group call", () => {
  let w;
  let ann; let bob; let cat; let dan;
  let chat;
  let meta;

  beforeAll(async () => {
    w = await open();
    [ann, bob, cat, dan] = await w.hire("Ann Mbarga", "Bob Talla", "Cat Ewane", "Dan Njoya");
    chat = await w.chat("Operations", [ann, bob, cat, dan]);
    meta = await registry.resolveBySlug(w.slug);
    w.state.words = SAYS;
    w.state.french = (text) => /camion/.test(text);
  });
  beforeEach(() => w.records());
  afterEach(() => w.clean());
  afterAll(() => w && w.close());

  const asSystem = (fn) => requestContext.run({ tenant: w.slug, env: "live", viewer: "system" }, () => registry.withTenantConnection(meta, "live", fn));
  const record = (who, id, on) => who.post(`/calls/${id}/record`, { on });
  const recorded = async (who, id) => { const c = await who.ok.get(`/calls/${id}?app=2`); return [c.recording_enabled, c.recording_on_at]; };
  const transcript = (who, id) => who.ok.get(`/calls/${id}/transcript`);
  const said = (t) => t.turns.map((x) => `${x.name.split(" ")[0]}: ${x.gap ? "(gap)" : x.text}`);
  const became = (t) => Object.fromEntries(t.people.map((p) => [p.name.split(" ")[0], p.status]));
  const stored = async (id) => (await w.su.query("SELECT * FROM comms_call_summary WHERE call_id = $1", [id])).rows[0] || null;
  const audits = async (id) => (await w.su.query("SELECT actor_user_id FROM immutable_ledger WHERE entity_ref = $1 AND action = 'comms.call_recording_on'", [`comms_call:${id}`])).rows;
  const pushed = (who) => w.state.pushes.filter((p) => p.user_id === who.id);

  it("recorded where the company records, unless whoever starts it says no; whoever is rung reads which before they answer", async () => {
    const a = await ann.start(chat, [bob]);
    await w.settle();
    expect(a.entry).toMatchObject({ recording_enabled: true, recording_on_at: null, recording_available: true });
    expect(w.lastTo(bob, "call:group_ringing").recording_enabled).toBe(true);
    expect(pushed(bob)[0]).toMatchObject({ body: "Incoming group call, 1 person. This call is recorded.", data: { recording: true } });
    expect((await bob.ok.get("/calls/ringing?app=2")).find((r) => r.call_id === a.callId).recording_enabled).toBe(true);
    expect((await cat.ok.get("/channels")).find((c) => c.group_id === chat).group_call.recording_enabled).toBe(true);
    const b = await bob.join(a.callId);
    // The choice is the caller's alone, also for a page that comes back.
    expect(b.entry).toMatchObject({ recording_enabled: true, recording_available: false });
    expect(await b.alive()).toMatchObject({ recording_enabled: true, recording_on_at: null });
    await ann.ok.post(`/calls/${a.callId}/end`);
    await w.clean();

    const quiet = await ann.start(chat, [bob], { record: false });
    await w.settle();
    expect(quiet.entry).toMatchObject({ recording_enabled: false, recording_available: true });
    expect(pushed(bob)[0].body).toBe("Incoming group call, 1 person. This call is not recorded.");
    expect((await cat.ok.get("/channels")).find((c) => c.group_id === chat).group_call.recording_enabled).toBe(false);
    const b2 = await bob.join(quiet.callId);
    expect(await b2.part(1, { seconds: 5 })).toMatchObject({ status: 409, code: "CALL_NOT_RECORDED" });
    expect(await b2.declare(1)).toMatchObject({ status: 409, code: "CALL_NOT_RECORDED" });
    expect(await transcript(bob, quiet.callId)).toMatchObject({ state: "NO_RECORDING", turns: [] });
    await w.clean();

    // A company that does not record: no choice to offer, and none to take.
    await w.records(false);
    const none = await ann.start(chat, [bob]);
    expect(none.entry).toMatchObject({ recording_enabled: false, recording_available: false });
    expect(await record(ann, none.callId, true)).toMatchObject({ status: 409, code: "RECORDING_OFF" });
  });

  it("while it rings, the caller changes it both ways and whoever is rung reads the right sentence, in silence", async () => {
    const a = await ann.start(chat, [bob], { record: false });
    const id = a.callId;
    await w.settle();
    w.forget();
    expect(await record(bob, id, true)).toMatchObject({ status: 403, code: "NOT_CALLER" });
    expect(await record(ann, id, true)).toMatchObject({ status: 200, data: { call_id: id, recording_enabled: true, recording_on_at: null } });
    await w.settle();
    expect(w.lastTo(bob, "call:group_ringing").recording_enabled).toBe(true);
    expect(pushed(bob)).toEqual([expect.objectContaining({ body: "Incoming group call, 1 person. This call is recorded.", renotify: false, tag: `call:${id}` })]);
    expect(pushed(bob)[0].ttl).toBeLessThanOrEqual(60);
    expect(await recorded(bob, id)).toEqual([true, null]);
    w.forget();
    expect(await record(ann, id, true)).toMatchObject({ status: 200 });
    await w.settle();
    expect([w.state.events, w.state.pushes]).toEqual([[], []]);
    expect(await record(ann, id, false)).toMatchObject({ status: 200, data: { recording_enabled: false } });
    await w.settle();
    expect(pushed(bob)[0].body).toMatch(/not recorded/);
    expect(await audits(id)).toEqual([]);
  });

  it("during the call only on, by the caller and not the host, and it stays on; the transcript starts there", async () => {
    const a = await ann.start(chat, [bob, cat], { record: false });
    const id = a.callId;
    const b = await bob.join(id);
    const c = await cat.join(id);
    await w.pass(40);
    await c.leave();
    await ann.ok.post(`/calls/${id}/host`, { user_id: bob.id });
    expect(await record(bob, id, true)).toMatchObject({ status: 403, code: "NOT_CALLER" });
    w.forget();
    const on = await record(ann, id, true);
    expect(on).toMatchObject({ status: 200, data: { recording_enabled: true, recording_on_at: expect.any(String) } });
    expect(w.lastTo(bob, "call:group_state")).toMatchObject({ recording_enabled: true, recording_on_at: on.data.recording_on_at });
    expect(await b.alive()).toMatchObject({ recording_enabled: true, recording_on_at: on.data.recording_on_at });
    expect(await audits(id)).toEqual([{ actor_user_id: ann.id }]);
    expect(await record(ann, id, false)).toMatchObject({ status: 409, code: "RECORDING_STAYS_ON" });
    // Somebody called from now on is told.
    await ann.ok.post(`/calls/${id}/people`, { user_ids: [dan.id] });
    expect(w.lastTo(dan, "call:group_ringing").recording_enabled).toBe(true);
    await w.pass(30);
    await a.part(1, { at: 41, seconds: 28, said: [[FRIDAY, 3]] });
    await b.part(1, { at: 41, seconds: 28, said: [[CAMION, 9]] });
    await ann.ok.post(`/calls/${id}/leave`, { stay: a.stay });
    await bob.ok.post(`/calls/${id}/end`);
    for (const p of [a, b]) await p.declare(1);
    await w.settle();
    const t = await transcript(cat, id);
    expect(said(t)).toEqual(["Ann: we load on Friday", "Bob: le camion est au portail"]);
    expect(Math.round(t.recording_started_s / 10)).toBe(4);
    // Cat had gone by then: nothing of hers is missing.
    expect(became(t)).toEqual({ Ann: "SPOKE", Bob: "SPOKE", Cat: "NOTHING_TO_RECORD" });
    expect(t).toMatchObject({ state: "CERTIFIED", gaps: [] });
    expect(t.text).toMatch(/^Recording started at 00:4\d/);
  });

  it("a call of two becomes a group: the caller's choice goes with it, and turned on during the ring it changes in both", async () => {
    const plain = await w.talking(ann, bob);
    const grown = await bob.ok.post(`/calls/${plain}/people`, { app: 2, user_ids: [cat.id] });
    expect(grown.recording_enabled).toBe(true);
    await w.clean();

    // Not recorded; Bob adds Cat, and while she is rung Ann turns it on.
    const d1 = await ann.ok.post("/calls", { group_id: await w.direct(ann, bob), app: 2, record: false });
    await bob.ok.post(`/calls/${d1.call_id}/accept`, { app: 2 });
    const g = await bob.ok.post(`/calls/${d1.call_id}/people`, { app: 2, user_ids: [cat.id] });
    await w.settle();
    expect(g.recording_enabled).toBe(false);
    w.forget();
    expect(await record(bob, d1.call_id, true)).toMatchObject({ status: 403 });
    expect(await record(ann, d1.call_id, true)).toMatchObject({ status: 200, data: { call_id: d1.call_id, recording_enabled: true } });
    await w.settle();
    expect(w.lastTo(cat, "call:group_ringing")).toMatchObject({ call_id: g.call_id, recording_enabled: true });
    expect(pushed(cat)[0]).toMatchObject({ body: expect.stringMatching(/This call is recorded/), renotify: false });
    // The group has not begun, so it is recorded from its own beginning.
    expect(await w.row(g.call_id)).toMatchObject({ recording_on: true, recording_on_at: null });
    expect((await w.row(d1.call_id)).recording_on_at).not.toBeNull();
    // From the group's own screen it is the same choice, with the same rules.
    expect(await record(ann, g.call_id, false)).toMatchObject({ status: 409, code: "RECORDING_STAYS_ON" });
    await w.clean();

    const d2 = await ann.ok.post("/calls", { group_id: await w.direct(ann, bob), app: 2, record: false });
    await bob.ok.post(`/calls/${d2.call_id}/accept`, { app: 2 });
    const g2 = await ann.ok.post(`/calls/${d2.call_id}/people`, { app: 2, user_ids: [cat.id] });
    expect(await record(ann, g2.call_id, true)).toMatchObject({ status: 200, data: { call_id: g2.call_id, recording_enabled: true } });
    expect((await w.row(d2.call_id)).recording_on).toBe(true);
    expect(w.told("call:recording", (p) => p.call_id === d2.call_id)).toEqual(["Ann Mbarga", "Bob Talla"]);
  });

  it("the summary of a call that grew stays on its record: everybody on it is told, nobody sends it, and words that come late make a better one", async () => {
    const plain = await w.talking(ann, bob);
    const { call_id: id } = await ann.ok.post(`/calls/${plain}/people`, { app: 2, user_ids: [cat.id] });
    const c = await cat.join(id);
    const a = await ann.join(id);
    const b = await bob.join(id);
    await w.pass(20);
    await a.part(1, { seconds: 18, said: [[MORNING, 2]] });
    await c.part(1, { seconds: 18, said: [[FRIDAY, 8]] });
    w.state.answer = (q) => ({ summary: /camion/.test(q) ? "The truck is there. They load on Friday." : "They load on Friday.", key_points: [], follow_ups: [] });
    w.forget();
    await ann.ok.post(`/calls/${id}/end`);
    for (const p of [a, c]) await p.declare(1);
    await w.pass(610);
    // Bob's phone was without a connection, and nobody waits for it any longer.
    expect(await stored(id)).toMatchObject({ draft_status: "KEPT", sent_message_id: null });
    expect((await stored(id)).summary_text).toMatch(/^They load on Friday\./);
    expect(became(await transcript(ann, id))).toEqual({ Ann: "SPOKE", Bob: "NOT_RECORDED", Cat: "SPOKE" });
    const told = async (who) => (await w.su.query("SELECT body, title_fr, body_fr, link_url AS url FROM notification WHERE user_id = $1 AND entity_ref = $2", [who.id, `comms_call:${id}`])).rows;
    for (const who of [ann, bob, cat]) {
      expect(await told(who)).toEqual([{
        body: expect.stringMatching(/The summary is on the call's record\.$/), url: `/comms/calls/${id}`,
        title_fr: "Le résumé de votre appel de groupe est prêt", body_fr: expect.stringMatching(/^Appel du .*\. Le résumé se trouve sur sa fiche\.$/),
      }]);
      expect(w.lastTo(who, "call:summary_ready")).toMatchObject({ call_id: id, status: "KEPT" });
    }

    // His words arrive. The better summary takes the place of the first, without a second alert.
    expect((await b.part(1, { seconds: 18, said: [[CAMION, 4]] })).status).toBe(201);
    await b.declare(1);
    await w.settle();
    expect(await stored(id)).toMatchObject({ draft_status: "KEPT", summary_text: "The truck is there. They load on Friday." });
    expect(said(await transcript(cat, id))).toEqual(["Ann: good morning everybody", "Bob: le camion est au portail", "Cat: we load on Friday"]);
    expect(await told(ann)).toHaveLength(1);

    // It is nobody's to send, to write again or to throw away, and is in no list of drafts.
    const { group_id: two } = await w.row(plain);
    expect(await ann.post(`/calls/${id}/summary/send`, {})).toMatchObject({ status: 409, code: "SUMMARY_ON_RECORD" });
    expect(await ann.post(`/calls/${id}/summary/discard`)).toMatchObject({ status: 409 });
    expect(await ann.post(`/calls/${id}/summary/regenerate`, { language: "fr" })).toMatchObject({ status: 409 });
    expect((await w.su.query("SELECT 1 FROM comms_message WHERE group_id = $1", [two])).rows).toEqual([]);
    expect(await asSystem((x) => pipeline.pendingDrafts(x, { groupId: two, actor: { user_id: ann.id } }))).toEqual([]);

    // The company's time limit for texts takes the transcript, and leaves this.
    await w.su.query("UPDATE comms_call SET ended_at = now() - interval '40 days' WHERE call_id = $1", [id]);
    await asSystem((x) => pipeline.purgeExpiredText(x, { days: 30 }));
    expect((await stored(id)).summary_text).toMatch(/truck/);
    const after = await transcript(ann, id);
    expect(after.turns).toEqual([]);
    expect(became(after)).toEqual({ Ann: "DELETED", Bob: "DELETED", Cat: "DELETED" });
  });
});
