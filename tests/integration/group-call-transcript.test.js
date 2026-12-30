"use strict";
/**
 * The words of a group call, each under the name of whoever said them (guide G4).
 *
 * Every page sends real sound: a sentence is a tone of its own, written into an
 * Opus file, and the speech service of the test hears what is in the file it is
 * given. So a sentence that is lost, comes at the wrong moment or lands under the
 * wrong name is seen here.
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

const SAYS = [
  "good morning everybody", "le camion est au portail", "we load on Friday", "la douane veut la facture",
  "I will send the papers tonight", "oui d'accord", "the price is two million", "merci à tous", "one more thing", "goodbye",
];
const [MORNING, CAMION, FRIDAY, DOUANE, PAPERS, OUI, PRICE, MERCI, MORE, BYE] = SAYS.keys();

d("the words of a group call", () => {
  let w;
  let ann; let bob; let cat; let dan;
  let chat;
  let meta;

  beforeAll(async () => {
    w = await open();
    [ann, bob, cat, dan] = await w.hire("Ann Mbarga", "Bob Talla", "Cat Ewane", "Dan Njoya");
    chat = await w.chat("Operations", [ann, bob, cat]);
    meta = await registry.resolveBySlug(w.slug);
    w.state.words = SAYS;
    w.state.french = (text) => /[éà']|camion|douane|merci/.test(text);
  });
  beforeEach(() => w.records());
  afterEach(async () => {
    w.state.answer = () => ({ summary: "A short call.", key_points: [], follow_ups: [] });
    await w.clean();
  });
  afterAll(() => w && w.close());

  const asSystem = (fn) => requestContext.run({ tenant: w.slug, env: "live", viewer: "system" }, () => registry.withTenantConnection(meta, "live", fn));
  const transcript = (who, id) => who.ok.get(`/calls/${id}/transcript`);
  const summaryOf = (who, id) => who.ok.get(`/calls/${id}/summary`);
  /** `[["Ann Mbarga", "good morning everybody"], ...]`. */
  const said = (t) => t.turns.map((x) => [x.name, x.gap ? "(gap)" : x.text]);
  const became = (t) => Object.fromEntries(t.people.map((p) => [p.name.split(" ")[0], p.status]));
  const bell = async (who) => (await w.su.query("SELECT title, title_fr, body, link_url AS url FROM notification WHERE user_id = $1 ORDER BY created_at", [who.id])).rows;
  const end = async (page) => { await page.who.ok.post(`/calls/${page.callId}/end`); };
  const stored = async (id) => (await w.su.query("SELECT * FROM comms_call_summary WHERE call_id = $1", [id])).rows[0] || null;

  /** Ann calls Bob and Cat from the conversation, and both come in. */
  async function three(more = {}) {
    const a = await ann.start(chat, [bob, cat], more);
    const b = await bob.join(a.callId);
    const c = await cat.join(a.callId);
    return { id: a.callId, a, b, c };
  }

  it("two languages, a refresh in the middle, somebody silent and somebody who comes back: every sentence is there once, in its order, under its name", async () => {
    const { id, a, b, c } = await three();
    await ann.ok.post(`/calls/${id}/people`, { user_ids: [dan.id] });
    const dn = await dan.join(id);
    await w.pass(40);
    expect((await a.part(1, { at: 0, seconds: 40, said: [[MORNING, 3], [FRIDAY, 14]] })).status).toBe(201);
    expect((await dn.part(1, { at: 1, seconds: 39 })).status).toBe(201);

    // Bob's page is refreshed: the last piece of it goes up after the new page is
    // on the call, and both have a "part 1".
    b.dies();
    const b2 = await bob.join(id);
    expect([b.stay, b2.stay]).toEqual([1, 2]);
    expect((await b.part(1, { at: 0, seconds: 40, said: [[CAMION, 8], [OUI, 20]] })).status).toBe(201);
    expect((await b.declare(1)).data).toEqual({ call_id: id, side: "p2", stay: 1, parts: 1, received: 1 });

    // Cat leaves and comes back.
    expect((await c.part(1, { at: 0, seconds: 20, said: [[DOUANE, 11]] })).status).toBe(201);
    await c.leave();
    expect((await c.declare(1)).status).toBe(200);
    await w.pass(60);
    const c2 = await cat.join(id);
    await w.pass(30);

    await a.part(2, { at: 40, seconds: 90, said: [[PRICE, 5], [BYE, 85]] });
    await b2.part(1, { at: 42, seconds: 88, said: [[MORE, 12]] });
    await c2.part(1, { at: 101, seconds: 29, said: [[MERCI, 4]] });
    await dn.part(2, { at: 40, seconds: 90 });
    await end(a);
    for (const [page, parts] of [[a, 2], [b2, 1], [c2, 1], [dn, 2]]) expect((await page.declare(parts)).status).toBe(200);
    await w.settle();

    const t = await transcript(bob, id);
    expect(said(t)).toEqual([
      ["Ann Mbarga", "good morning everybody"], ["Bob Talla", "le camion est au portail"], ["Cat Ewane", "la douane veut la facture"],
      ["Ann Mbarga", "we load on Friday"], ["Bob Talla", "oui d'accord"], ["Ann Mbarga", "the price is two million"],
      ["Bob Talla", "one more thing"], ["Cat Ewane", "merci à tous"], ["Ann Mbarga", "goodbye"],
    ]);
    expect(t.turns.map((x) => Math.round(x.at_s))).toEqual([3, 8, 11, 14, 20, 45, 54, 105, 125]);
    expect(t).toMatchObject({ state: "CERTIFIED", certified: true, timed: true, gaps: [], reason: null });
    expect(became(t)).toEqual({ Ann: "SPOKE", Bob: "SPOKE", Cat: "SPOKE", Dan: "SAID_NOTHING" });
    expect(t.text).toContain("[00:08] Bob Talla: le camion est au portail\n[00:11] Cat Ewane: la douane veut la facture");
    expect(t.text).not.toMatch(/Caller|Callee|p[1-9]/);
  });

  it("a page that died, a recorder that stopped and a person who never arrived: the call waits only as long as it must, and says what is missing", async () => {
    const a = await ann.start(chat, [bob, cat, dan].slice(0, 2));
    const { callId: id } = a;
    const b = await bob.join(id);
    const c = await cat.join(id);
    await ann.ok.post(`/calls/${id}/people`, { user_ids: [dan.id] });
    // Dan pressed Join and his page never came into the room.
    await w.page(dan, await dan.ok.post(`/calls/${id}/join`, { app: 3 }), { enter: false });
    await w.pass(20);
    await b.part(1, { at: 0, seconds: 18, said: [[CAMION, 6]] });
    b.dies();
    await c.part(1, { at: 0, seconds: 20, said: [[DOUANE, 11]] });
    await w.pass(150);
    await a.part(1, { at: 0, seconds: 20, said: [[MORNING, 2]] });
    await end(a);
    expect((await a.declare(1)).status).toBe(200);
    await w.settle();
    expect(await transcript(ann, id)).toMatchObject({ state: "PENDING" });

    // A minute later Dan is not waited for any more; Bob and Cat, whose pages never
    // said how many pieces they made, are for ten.
    await w.pass(120);
    expect(await transcript(ann, id)).toMatchObject({ state: "PENDING" });
    await w.pass(500);
    const t = await transcript(ann, id);
    expect(said(t)).toEqual([
      ["Ann Mbarga", "good morning everybody"], ["Bob Talla", "le camion est au portail"], ["Cat Ewane", "la douane veut la facture"], ["Cat Ewane", "(gap)"],
    ]);
    expect(became(t)).toEqual({ Ann: "SPOKE", Bob: "SPOKE", Cat: "SPOKE", Dan: "NOTHING_TO_RECORD" });
    expect(t.gaps).toEqual([{ side: "p3", from_s: 20, to_s: expect.any(Number), parts: [2] }]);
    expect(Math.round(t.gaps[0].to_s / 10)).toBe(17);
    const s = await summaryOf(ann, id);
    expect(s.summary).toMatchObject({ draft_status: "PENDING_REVIEW" });
    expect(s.summary.summary_text).toMatch(/Cat Ewane/);
    expect(s.summary.summary_text).not.toMatch(/Dan|Bob/);
  });

  it("somebody who never arrived holds nothing up for more than a minute", async () => {
    const a = await ann.start(chat, [bob, cat]);
    const b = await bob.join(a.callId);
    await w.page(cat, await cat.ok.post(`/calls/${a.callId}/join`, { app: 3 }), { enter: false });
    await w.pass(20);
    await a.part(1, { seconds: 18, said: [[MORNING, 2]] });
    await b.part(1, { seconds: 18, said: [[OUI, 5]] });
    await end(a);
    for (const p of [a, b]) await p.declare(1);
    await w.settle();
    expect(await transcript(ann, a.callId)).toMatchObject({ state: "PENDING" });
    await w.pass(62);
    const t = await transcript(ann, a.callId);
    expect(t.state).toBe("CERTIFIED");
    expect(became(t)).toEqual({ Ann: "SPOKE", Bob: "SPOKE", Cat: "NOTHING_TO_RECORD" });
  });

  it("the summary knows who said what, posts itself in the conversation, and tells who is not in it", async () => {
    const { id, a, b, c } = await three();
    await ann.ok.post(`/calls/${id}/people`, { user_ids: [dan.id] });
    const dn = await dan.join(id);
    await w.pass(20);
    await a.part(1, { seconds: 18, said: [[FRIDAY, 2]] });
    await b.part(1, { seconds: 18, said: [[PAPERS, 6]] });
    await c.part(1, { seconds: 18 });
    await dn.part(1, { seconds: 18, said: [[PRICE, 10]] });
    w.state.answer = () => ({
      summary: "They load on Friday.",
      key_points: [{ text: "Loading is on Friday", raised_by: "p1" }, { text: "The price is two million", raised_by: "Dan Njoya" }, { text: "Everybody agrees", raised_by: "everybody" }],
      follow_ups: [{ text: "Send the papers", owner: "p2 Bob Talla", due: null }, { text: "Call customs", owner: "p9", due: null }],
    });
    w.forget();
    await end(a);
    for (const p of [a, b, c, dn]) await p.declare(1);
    await w.settle();

    const [asked] = w.state.asked;
    expect(w.state.asked).toHaveLength(1);
    expect(asked).toContain("Group call, 4 people: p1 Ann Mbarga (started the call), p2 Bob Talla, p3 Cat Ewane (said nothing), p4 Dan Njoya");
    expect(asked).toContain("[00:02] p1 Ann Mbarga: we load on Friday\n[00:06] p2 Bob Talla: I will send the papers tonight\n[00:10] p4 Dan Njoya: the price is two million");
    const kept = await stored(id);
    expect(kept).toMatchObject({ draft_status: "SENT", summary_text: "They load on Friday." });
    expect(kept.key_points.map((k) => k.raised_by)).toEqual(["p1", "p4", null]);
    expect(kept.follow_ups.map((k) => k.owner)).toEqual(["p2", null]);

    // In the conversation, in the name of whoever started the call.
    const thread = await bob.ok.get(`/channels/${chat}/messages`);
    const message = (thread.messages || thread).find((m) => m.message_id === kept.sent_message_id);
    expect(message.sender_user_id).toBe(ann.id);
    const card = message.attachments.find((x) => x.attachment_kind === "CALL").call_card;
    expect(card.people.map((p) => [p.side, p.name])).toEqual([["p1", "Ann Mbarga"], ["p2", "Bob Talla"], ["p3", "Cat Ewane"], ["p4", "Dan Njoya"]]);

    // Dan is not in that conversation: his bell says where it is, and no phone rings for it.
    expect(await bell(dan)).toEqual([{ title: "Call summary ready", title_fr: "Le résumé de votre appel de groupe est prêt", body: expect.stringMatching(/^Your group call on .* The summary is on the call's record\.$/), url: `/comms/calls/${id}` }]);
    expect((await bell(ann)).map((n) => [n.title, n.title_fr])).toEqual([["Call summary sent", "Le résumé de votre appel de groupe est envoyé"]]);
    expect((await bell(cat)).map((n) => n.title)).toEqual(["Ann Mbarga"]); // the message in the conversation, as any other
    expect(w.state.pushes.filter((p) => p.user_id === dan.id)).toEqual([]);
    expect((await summaryOf(dan, id)).summary.draft_status).toBe("SENT");
  });

  it("a device that recorded nothing: it says so of that person, and whoever started the call reviews the summary", async () => {
    const { id, a, b, c } = await three();
    await w.pass(20);
    await a.part(1, { seconds: 18, said: [[MORNING, 2]] });
    await b.part(1, { seconds: 18 });
    await end(a);
    await a.declare(1);
    await b.declare(1);
    expect((await c.declare(0)).data).toMatchObject({ parts: 0, received: 0 });
    await w.settle();
    const t = await transcript(cat, id);
    expect(became(t)).toEqual({ Ann: "SPOKE", Bob: "SAID_NOTHING", Cat: "NOT_RECORDED" });
    expect(t).toMatchObject({ state: "TRANSCRIPTION_FAILED", reason: "SIDE_NOT_RECORDED", gaps: [] });

    const s = await summaryOf(ann, id);
    expect(s.summary).toMatchObject({ draft_status: "PENDING_REVIEW" });
    expect(s.people.map((p) => p.side)).toEqual(["p1", "p2", "p3"]);
    // Where the summary stands, in the list of calls and on the call's own page.
    const stands = async (who) => [
      (await who.ok.get("/calls?app=3")).find((x) => x.call_id === id), await who.ok.get(`/calls/${id}?app=3`),
    ].map((x) => [x.draft_status, x.summary_update_available]);
    expect(await stands(ann)).toEqual([["PENDING_REVIEW", false], ["PENDING_REVIEW", false]]);
    const send = (who, body) => who.post(`/calls/${id}/summary/send`, body);
    expect(await send(bob, {})).toMatchObject({ status: 403, code: "NOT_CALLER" });
    const words = (raisedBy) => ({ summary_text: "We load on Friday.", key_points: [{ text: "On Friday", raised_by: raisedBy }], follow_ups: [] });
    for (const wrong of ["p7", "caller"]) expect((await send(ann, words(wrong))).status).toBeGreaterThanOrEqual(400);
    expect((await stored(id)).draft_status).toBe("PENDING_REVIEW");
    expect(await send(ann, words(null))).toMatchObject({ status: 200, data: { draft_status: "SENT", is_update: false } });
    expect(await stands(bob)).toEqual([["SENT", false], ["SENT", false]]);
  });

  it("a line that was cut: the page goes on with its stay, and a first piece that never arrived is named and waited for", async () => {
    const { id, a, b, c } = await three();
    await w.pass(300);
    // Bob's page comes back into the stay it had, and arrives a second time.
    const again = await bob.join(id, { stay: b.stay });
    expect(again.stay).toBe(b.stay);
    await w.pass(60);
    for (const page of [a, c]) for (const n of [1, 2, 3]) await page.part(n, { at: (n - 1) * 120, seconds: 118, said: page === a && n === 1 ? [[MORNING, 2]] : [] });
    // His first two minutes stay on his phone.
    await again.part(2, { at: 120, seconds: 118, said: [[CAMION, 10]] });
    await again.part(3, { at: 240, seconds: 118, said: [[OUI, 100]] });
    await end(a);
    for (const page of [a, again, c]) expect((await page.declare(3)).status).toBe(200);
    await w.pass(120);
    // The call is not finished without it.
    expect(await stored(id)).toBeNull();
    const t = await transcript(bob, id);
    expect(t.gaps).toMatchObject([{ side: "p2", from_s: expect.closeTo(0, 0), to_s: 120, parts: [1] }]);
    expect(t.state).not.toBe("CERTIFIED");
    // It arrives after all.
    expect((await again.part(1, { at: 0, seconds: 118, said: [[PRICE, 30]] })).status).toBe(201);
    await w.settle();
    expect(said(await transcript(cat, id)).map((x) => x[1])).toEqual(["good morning everybody", "the price is two million", "le camion est au portail", "oui d'accord"]);
    expect(await transcript(cat, id)).toMatchObject({ gaps: [], certified: true });
    expect((await stored(id)).draft_status).toBe("SENT");
  });

  it("whoever the host took out reads neither the words nor the summary, unless they came back; whoever left by themselves reads all", async () => {
    const { id, a, b, c } = await three();
    await ann.ok.post(`/calls/${id}/people`, { user_ids: [dan.id] });
    const dn = await dan.join(id);
    await w.pass(20);
    await a.part(1, { seconds: 18, said: [[MORNING, 2]] });
    for (const p of [b, c, dn]) await p.part(1, { seconds: 18, said: [[[OUI, 5], [FRIDAY, 8], [PRICE, 11]][[b, c, dn].indexOf(p)]] });
    // Bob, Cat and Dan are taken out. Cat is added again and comes back, Bob is
    // added again and does not answer, and Ann goes on.
    for (const [who, p] of [[bob, b], [cat, c], [dan, dn]]) { await ann.ok.del(`/calls/${id}/people/${who.id}`); p.dies(); }
    await ann.ok.post(`/calls/${id}/people`, { user_ids: [bob.id, cat.id] });
    const c2 = await cat.join(id);
    await w.pass(75);
    expect(await w.states(id)).toMatchObject({ "Bob Talla": "MISSED", "Cat Ewane": "JOINED", "Dan Njoya": "REMOVED" });
    await c2.part(1, { at: 20, seconds: 75 });
    await c2.leave();
    await w.pass(20);
    await a.part(2, { at: 18, seconds: 95, said: [[PAPERS, 70]] });
    w.forget();
    await end(a);
    for (const [p, n] of [[a, 2], [b, 1], [c, 1], [dn, 1], [c2, 1]]) expect((await p.declare(n)).status).toBe(200);
    await w.settle();

    const closed = { status: 403, code: "CALL_RECORD_CLOSED", error: { message: "You were taken out of this call, so its transcript and summary are not open to you." } };
    for (const who of [bob, dan]) {
      for (const what of ["transcript", "summary"]) expect(await who.get(`/calls/${id}/${what}`)).toMatchObject(closed);
      // The assistant asks the same function.
      for (const ask of [pipeline.getTranscript, pipeline.getSummary]) {
        await asSystem((x) => expect(ask(x, { callId: id, actor: { user_id: who.id } })).rejects.toMatchObject({ code: "CALL_RECORD_CLOSED", status: 403 }));
      }
      expect((await who.ok.get("/calls?app=3")).filter((x) => x.call_id === id).map((x) => [x.may_read, x.draft_status])).toEqual([[false, undefined]]);
      expect((await who.ok.get(`/calls/${id}?app=3`)).draft_status).toBeUndefined();
    }
    expect([(await ann.ok.get(`/calls/${id}?app=3`)).may_read, (await cat.ok.get(`/calls/${id}?app=3`)).may_read]).toEqual([true, true]);
    for (const who of [ann, cat]) expect(said(await transcript(who, id)).map((x) => x[1])).toEqual(expect.arrayContaining(["I will send the papers tonight", "oui d'accord", "the price is two million"]));
    // Dan is not in the conversation the summary was posted in. Whoever is not is
    // told where to read it, and he may not read it.
    expect((await stored(id)).draft_status).toBe("SENT");
    expect(await bell(dan)).toEqual([]);
    expect(w.told("call:summary_ready")).toEqual(["Ann Mbarga"]);
    // What was posted is a message of the conversation, and Bob is in it. His card
    // says that the transcript is not his to open; everybody else reads their own answer.
    const cardOf = async (who) => {
      const thread = await who.ok.get(`/channels/${chat}/messages`);
      return (thread.messages || thread).flatMap((m) => m.attachments || []).find((x) => x.call_id === id).call_card;
    };
    expect(await cardOf(bob)).toMatchObject({ summary_text: "A short call.", may_read: false });
    expect((await cardOf(bob)).people.map((p) => p.name)).toContain("Bob Talla");
    for (const who of [ann, cat]) expect(await cardOf(who)).toMatchObject({ may_read: true });
  });

  it("the posted summary goes out to everybody alike: neither the event nor the push holds a card, or what one person may open", async () => {
    const publish = jest.spyOn(require("../../src/realtime"), "publish");
    const { id, a, b, c } = await three();
    await w.pass(20);
    for (const p of [a, b, c]) await p.part(1, { seconds: 18, said: [[MORNING, 2]] });
    w.forget();
    await end(a);
    for (const p of [a, b, c]) await p.declare(1);
    await w.settle();
    expect((await stored(id)).draft_status).toBe("SENT");
    const said_ = publish.mock.calls.filter(([, , , event]) => event === "comms:message").map((x) => x[4]);
    expect(said_).toHaveLength(1);
    for (const out of [said_, w.state.pushes, w.state.events]) expect(JSON.stringify(out)).not.toMatch(/call_card|may_read/);
    publish.mockRestore();
  });

  it("End and Join: what she said before is in the first call, what she says after in the second, and neither misses a minute", async () => {
    const [eve] = await w.hire("Eve Fon");
    const customs = await w.chat("Customs", [ann, dan, eve]);
    const { id, a, b, c } = await three();
    const dn = await dan.start(customs, [eve]);
    const e = await eve.join(dn.callId);
    await w.pass(30);
    const moved = await ann.join(dn.callId, { leave_current: true });
    await w.pass(30);

    // Her last piece of the first call goes up when she is on the second already.
    expect((await a.part(1, { seconds: 30, said: [[MORNING, 4], [FRIDAY, 26]] })).status).toBe(201);
    expect((await a.declare(1)).data).toMatchObject({ call_id: id, stay: 1, received: 1 });
    await b.part(1, { seconds: 60, said: [[OUI, 40]] });
    await c.part(1, { seconds: 60 });
    await moved.part(1, { at: 30, seconds: 30, said: [[PRICE, 5]] });
    await dn.part(1, { seconds: 60, said: [[DOUANE, 8]] });
    await e.part(1, { seconds: 60, said: [[MERCI, 50]] });
    // Bob leads the first call since she left it.
    await end(b);
    await end(dn);
    for (const p of [b, c, moved, dn, e]) expect((await p.declare(1)).status).toBe(200);
    await w.settle();

    const [first, second] = [await transcript(ann, id), await transcript(ann, dn.callId)];
    expect(said(first)).toEqual([["Ann Mbarga", "good morning everybody"], ["Ann Mbarga", "we load on Friday"], ["Bob Talla", "oui d'accord"]]);
    expect(said(second)).toEqual([["Dan Njoya", "la douane veut la facture"], ["Ann Mbarga", "the price is two million"], ["Eve Fon", "merci à tous"]]);
    for (const t of [first, second]) expect([t.state, t.gaps]).toEqual(["CERTIFIED", []]);
    expect((await dan.get(`/calls/${id}/transcript`)).status).toBe(404);
  });

  describe("the company switches recording off after the call", () => {
    const ways = (id) => [
      (c) => pipeline.finaliseCall({ withDb: (fn) => fn(c), callId: id, tenantMeta: meta, env: "live", deadline: true }),
      (c) => pipeline.finaliseCall({ withDb: (fn) => fn(c), callId: id, tenantMeta: meta, env: "live", deadline: true, origin: "sweep" }),
    ];
    const reads = async (who, id) => {
      const [listed, page] = [(await who.ok.get("/calls?app=3")).find((x) => x.call_id === id), await who.ok.get(`/calls/${id}?app=3`)];
      for (const x of [listed, page]) expect([x.recording_enabled, x.transcription_state, x.may_read, x.draft_status]).toEqual([page.recording_enabled, page.transcription_state, page.may_read, page.draft_status]);
      return [page.my_state, page.recording_enabled, page.transcription_state, page.may_read, page.draft_status];
    };

    it("a finished one keeps its state, its words and its summary, whatever runs over it, and nobody reads that it was not recorded", async () => {
      const { id, a, b, c } = await three();
      await ann.ok.post(`/calls/${id}/people`, { user_ids: [dan.id] });
      expect((await dan.post(`/calls/${id}/decline`, {})).status).toBe(200);
      await w.pass(20);
      for (const [p, words] of [[a, MORNING], [b, OUI], [c, PRICE]]) await p.part(1, { seconds: 18, said: [[words, 2]] });
      await ann.ok.del(`/calls/${id}/people/${cat.id}`);
      c.dies();
      await end(a);
      for (const p of [a, b, c]) await p.declare(1);
      await w.settle();
      const before = [await w.row(id), await stored(id), await transcript(ann, id)];
      expect([before[0].transcription_state, before[1].draft_status]).toEqual(["CERTIFIED", "SENT"]);

      await w.records(false);
      w.forget();
      for (const again of ways(id)) await asSystem(async (x) => expect(await again(x)).toEqual({ skipped: "recording_off" }));
      await w.pass(700);
      const after = [await w.row(id), await stored(id), await transcript(ann, id)];
      // `pass` moves every time in the table with it.
      const still = ([row, s, t]) => [row.transcription_state, row.transcription_attempts, !!row.finalised_at, s.draft_status, s.summary_text, s.update_available, said(t), t.state, t.certified];
      expect(still(after)).toEqual(still(before));
      // The line in the conversation may say only now that the call is over: two seconds between two of them.
      expect(w.state.events.filter((x) => x.event !== "call:group_progress")).toEqual([]);

      expect(await reads(ann, id)).toEqual(["LEFT", true, "CERTIFIED", true, "SENT"]);
      expect(await reads(cat, id)).toEqual(["REMOVED", true, "CERTIFIED", false, undefined]);
      expect(await reads(dan, id)).toEqual(["DECLINED", true, "CERTIFIED", false, undefined]);
      expect((await summaryOf(bob, id)).recording_enabled).toBe(true);
    });

    it("switched off before the summary was written: the words stay, nothing more goes out, and it is finished once the company records again", async () => {
      const { id, a, b, c } = await three();
      await w.pass(110);
      await b.part(1, { seconds: 100, said: [[FRIDAY, 5, 70]] });
      for (const p of [a, c]) await p.part(1, { seconds: 100 });
      await w.settle();
      expect(said(await transcript(ann, id))).toEqual([["Bob Talla", "we load on Friday"]]);
      await w.records(false);
      // While it goes on, it is the switch that counts.
      expect((await bob.ok.get(`/calls/${id}?app=3`)).recording_enabled).toBe(false);
      await end(a);
      for (const p of [a, b, c]) await p.declare(1);
      await w.pass(960);
      expect(w.state.asked).toEqual([]);
      expect(said(await transcript(ann, id))).toEqual([["Bob Talla", "we load on Friday"]]);
      // Nobody has a draft yet, and nobody reads that there will never be one.
      for (const who of [ann, bob]) expect(await reads(who, id)).toEqual(["LEFT", true, "PENDING", true, undefined]);

      await w.records(true);
      await asSystem((x) => pipeline.sweepStalled(x, { tenantMeta: meta }));
      await w.settle();
      expect(await reads(bob, id)).toEqual(["LEFT", true, "CERTIFIED", true, "SENT"]);
      expect(w.state.asked).toHaveLength(1);
    });

    it("one of which nothing was ever written down is one without a recording, as before", async () => {
      const { id, a, b, c } = await three();
      await w.pass(20);
      await w.records(false);
      await end(a);
      for (const p of [a, b, c]) await p.declare(0);
      await w.pass(60);
      expect(await reads(bob, id)).toEqual(["LEFT", true, "NO_RECORDING", true, undefined]);
    });
  });

  it("words that come in while the summary is being written are in the next one", async () => {
    const { id, a, b, c } = await three();
    await w.records(true, { summary_send: "review" });
    await w.pass(20);
    await a.part(1, { seconds: 18, said: [[MORNING, 2]] });
    await c.part(1, { seconds: 18 });
    await end(a);
    for (const p of [a, c]) await p.declare(1);
    await w.settle();
    // Bob's phone comes back just as the ten minutes are over.
    let sentIt = null;
    w.state.answer = (q) => ({ summary: /camion/.test(q) ? "The truck is there." : "Nothing about the truck.", key_points: [], follow_ups: [] });
    w.state.meanwhile = async (by) => {
      if (by !== "writer" || sentIt) return;
      sentIt = await b.part(1, { seconds: 18, said: [[CAMION, 4]] });
      await b.declare(1);
      // Its own job runs beside this one, to the end.
      for (const job of w.state.jobs.filter((j) => !j.done && j.queue === "call-transcribe-part")) await w.run(job);
      for (const job of w.state.jobs.filter((j) => !j.done && j.queue === "call-finalise" && j.due <= Date.now())) await w.run(job);
    };
    await w.pass(610);
    expect(sentIt.status).toBe(201);
    await w.pass(5);
    expect(w.state.asked).toHaveLength(2);
    expect((await stored(id)).summary_text).toBe("The truck is there.");
    // And once is enough.
    await w.pass(60);
    expect(w.state.asked).toHaveLength(2);
  });

  it("a call too long for one summary says so to whoever reads it", async () => {
    w.state.words = SAYS.map((x, i) => (i === FRIDAY ? "we load on Friday and again ".repeat(4800).trim() : x));
    try {
      const { id, a, b, c } = await three();
      await w.pass(20);
      await a.part(1, { seconds: 18, said: [[FRIDAY, 2], [BYE, 12]] });
      for (const p of [b, c]) await p.part(1, { seconds: 18 });
      await end(a);
      for (const p of [a, b, c]) await p.declare(1);
      await w.settle();
      expect((await stored(id)).summary_text).toBe("A short call.\n\nThe call was too long to be summarised whole: the end of it is not in this summary. The transcript has everything.");
      expect(w.state.asked[0]).toContain("characters omitted]");
      expect(w.state.asked[0].length).toBeGreaterThan(120_000);
    } finally {
      w.state.words = SAYS;
    }
  });

  it("who may read it: the people who were on it, and nobody who was only called or only reads the conversation", async () => {
    const a = await ann.start(chat, [bob, cat]);
    const b = await bob.join(a.callId);
    await w.pass(20);
    await a.part(1, { seconds: 18, said: [[MORNING, 2]] });
    await b.part(1, { seconds: 18, said: [[OUI, 5]] });
    await b.leave();
    await end(a);
    for (const p of [a, b]) expect((await p.declare(1)).status).toBe(200);
    await w.settle();
    expect(said(await transcript(bob, a.callId))).toHaveLength(2);
    for (const who of [cat, dan]) {
      expect(await who.get(`/calls/${a.callId}/transcript`)).toMatchObject({ status: 404 });
      expect(await who.get(`/calls/${a.callId}/summary`)).toMatchObject({ status: 404 });
    }
  });

  it("a piece goes to its own person, its own time on the call and its own number, or nowhere", async () => {
    const { id, a, b } = await three();
    await w.pass(20);
    expect(await b.part(1, { seconds: 5, more: { side: "p1" } })).toMatchObject({ status: 403, code: "NOT_YOUR_SIDE" });
    expect(await b.part(1, { seconds: 5, more: { side: "caller" } })).toMatchObject({ status: 403, code: "NOT_YOUR_SIDE" });
    expect(await b.part(1, { seconds: 5, more: { part_index: 101 } })).toMatchObject({ status: 409, code: "STAY_UNKNOWN" });
    for (const n of [0, 61, 100, 161, 9961]) expect([n, (await b.part(1, { seconds: 5, more: { part_index: n } })).status]).toEqual([n, 422]);
    expect((await b.part(1, { seconds: 5 })).status).toBe(201);
    expect((await b.part(2, { seconds: 5 })).status).toBe(201);
    expect(await b.declare(1)).toMatchObject({ status: 409, code: "PART_COUNT_TOO_LOW" });
    expect(await b.declare(2)).toMatchObject({ status: 200, data: { received: 2 } });
    expect(await b.declare(2)).toMatchObject({ status: 200 });
    expect(await b.declare(3)).toMatchObject({ status: 409, code: "SIDE_ALREADY_COMPLETE" });
    expect(await b.part(3, { seconds: 5 })).toMatchObject({ status: 409, code: "PART_NOT_DECLARED" });
    for (const body of [{ side: "p2", parts: 2 }, { side: "caller", parts: 1, stay: 1 }, { side: "p2", parts: 61, stay: 1 }]) {
      expect((await bob.post(`/calls/${id}/recording/complete`, body)).status).toBe(422);
    }
    // The same page back in its own stay goes on recording: what it had said about
    // the end counts no more.
    b.dies();
    const again = await bob.join(id, { stay: b.stay });
    expect(again.stay).toBe(b.stay);
    expect((await again.part(3, { seconds: 5 })).status).toBe(201);
    await end(a);
    expect((await again.declare(3)).status).toBe(200);
    // Its door closes a quarter of an hour after the call.
    await w.pass(905);
    expect(await a.part(1, { seconds: 5 })).toMatchObject({ status: 409, code: "RECORDING_CLOSED" });
  });

  it("a locked page sends its pieces with the key of the call", async () => {
    const { id, a, b, c } = await three();
    const key = c.entry.call_key;
    await w.pass(20);
    expect((await c.part(1, { seconds: 18, said: [[DOUANE, 4]], as: key })).status).toBe(201);
    await a.part(1, { seconds: 18, said: [[MORNING, 2]] });
    await b.part(1, { seconds: 18 });
    await end(a);
    expect(await w.send(cat, "post", "/held-call/recording/complete", { side: c.side, stay: c.stay, parts: 1 }, { key })).toMatchObject({ status: 200, data: { received: 1 } });
    for (const p of [a, b]) await p.declare(1);
    await w.settle();
    expect(said(await transcript(cat, id))).toEqual([["Ann Mbarga", "good morning everybody"], ["Cat Ewane", "la douane veut la facture"]]);
  });

  it("erasing one person takes their voice, their lines and the summary, and leaves what the others said", async () => {
    const { id, a, b, c } = await three();
    await w.pass(20);
    await a.part(1, { seconds: 18, said: [[MORNING, 2]] });
    await b.part(1, { seconds: 18, said: [[PRICE, 6]] });
    await c.part(1, { seconds: 18, said: [[MERCI, 10]] });
    await w.records(true, { summary_send: "review" });
    await end(a);
    for (const p of [a, b, c]) await p.declare(1);
    await w.settle();
    expect((await stored(id)).draft_status).toBe("PENDING_REVIEW");
    expect(w.state.objects.size).toBe(3);

    const out = await asSystem((x) => pipeline.eraseUserCallRecords(x, { userId: bob.id, actor: { user_id: ann.id } }));
    expect(out).toMatchObject({ calls: 1, audio_parts: 1, audio_failed: 0, transcripts: 1, drafts: 1 });
    expect([...w.state.objects.keys()].join()).not.toMatch(/p2/);
    expect(await stored(id)).toBeNull();
    const t = await transcript(ann, id);
    expect(said(t)).toEqual([["Ann Mbarga", "good morning everybody"], ["Cat Ewane", "merci à tous"]]);
    expect(became(t)).toEqual({ Ann: "SPOKE", Bob: "ERASED", Cat: "SPOKE" });
    expect(t).toMatchObject({ reason: null, gaps: [] });
    // Nothing of theirs comes back: not from their page, and not by hand.
    expect(await b.part(2, { seconds: 5, said: [[BYE, 1]] })).toMatchObject({ status: 409, code: "CALL_NOT_RECORDED" });
    await asSystem((x) => expect(pipeline.rerunPart(x, { callId: id, actor: { user_id: ann.id }, side: "p2", partIndex: 1, tenantMeta: meta })).rejects.toMatchObject({ code: "PART_AUDIO_DELETED" }));
    // Again: there is nothing left to erase.
    expect(await asSystem((x) => pipeline.eraseUserCallRecords(x, { userId: bob.id, actor: { user_id: ann.id } }))).toMatchObject({ audio_parts: 0, transcripts: 0, drafts: 0 });
  });
});
