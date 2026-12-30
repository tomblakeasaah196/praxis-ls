"use strict";
/**
 * The sound of a group call on its way to words (guide §G4): only voices are
 * sent, as few requests as they fit in, and every sentence comes back to its own
 * second. A speech service that is full makes nobody's words late but a group's.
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
const { redis } = require("./helpers/group-call-stand-ins");
const { hasFfmpeg } = require("../helpers/spoken-tones");
const gate = require("../../src/modules/smartcomm/smartcomm.call.gate");
const pipeline = require("../../src/modules/smartcomm/smartcomm.call.pipeline.service");
const registry = require("../../src/services/tenant/registry.service");
const requestContext = require("../../src/config/request-context");
const { config } = require("../../src/config/env");

const d = process.env.DATABASE_URL && hasFfmpeg ? describe : describe.skip;
jest.setTimeout(120_000);

const SAYS = ["good morning everybody", "le camion est au portail", "we load on Friday", "oui d'accord", "the price is two million", "goodbye"];
const [MORNING, CAMION, FRIDAY, OUI, PRICE, BYE] = SAYS.keys();

d("the sound of a group call", () => {
  let w;
  let ann; let bob; let cat;
  let chat;
  let meta;

  beforeAll(async () => {
    w = await open();
    [ann, bob, cat] = await w.hire("Ann Mbarga", "Bob Talla", "Cat Ewane");
    chat = await w.chat("Operations", [ann, bob, cat]);
    meta = await registry.resolveBySlug(w.slug);
    w.state.words = SAYS;
    w.state.french = (text) => /camion|oui/.test(text);
  });
  beforeEach(() => { gate.resetLocalForTests(); return w.records(true); });
  afterEach(() => w.clean());
  afterAll(() => w && w.close());

  const transcript = (who, id) => who.ok.get(`/calls/${id}/transcript`);
  const said = (t) => t.turns.map((x) => [x.name.split(" ")[0], x.gap ? "(gap)" : x.text, x.gap ? null : Math.round(x.at_s)]);
  const became = (t) => Object.fromEntries(t.people.map((p) => [p.name.split(" ")[0], p.status]));
  const parts = async (id) => (await w.su.query("SELECT * FROM comms_call_recording WHERE call_id = $1 ORDER BY side, part_index", [id])).rows;
  const sent = () => w.state.heard.map((h) => [h.by, h.said.join(" / ")]);
  /** The look at everything that was left lying, every few minutes. */
  const sweep = async () => {
    await requestContext.run({ tenant: w.slug, env: "live", viewer: "system" }, () => registry.withTenantConnection(meta, "live", (c) => pipeline.sweepStalled(c, { tenantMeta: meta })));
    await w.settle();
  };
  const end = (page) => page.who.ok.post(`/calls/${page.callId}/end`);

  async function three() {
    const a = await ann.start(chat, [bob, cat]);
    return { id: a.callId, a, b: await bob.join(a.callId), c: await cat.join(a.callId) };
  }

  it("little by little: it waits for more of the same person's voice, sends it in one request, and every sentence is at its own second", async () => {
    const { id, a, b, c } = await three();
    await w.pass(300);
    // Three parts of Ann with a few words each, and Bob with a minute of voice.
    await a.part(1, { at: 0, seconds: 100, said: [[MORNING, 3], [FRIDAY, 70]] });
    await a.part(2, { at: 100, seconds: 100, said: [[PRICE, 98.2, 1.8]] });
    await b.part(1, { at: 1, seconds: 100, said: [[CAMION, 20, 62]] });
    await c.part(1, { at: 2, seconds: 100 });
    await w.settle();
    // Only Bob's was worth a request while the call goes on.
    expect(sent()).toEqual([["groq", "le camion est au portail"]]);
    expect(w.state.heard[0].seconds).toBeLessThan(65);
    expect((await parts(id)).map((p) => [p.side, p.part_index, p.transcript_status, p.voice_ms > 1000])).toEqual([
      ["p1", 1, "PENDING", true], ["p1", 2, "PENDING", true], ["p2", 1, "OK", true], ["p3", 1, "OK", false],
    ]);
    // Her words go over the end of the second part into the third.
    await a.part(3, { at: 200, seconds: 90, said: [[PRICE, 0, 0.8], [BYE, 80]] });
    await end(a);
    for (const [page, n] of [[a, 3], [b, 1], [c, 1]]) expect((await page.declare(n)).status).toBe(200);
    await w.settle();

    // Five sentences in three parts of 290 seconds: one request of a few seconds.
    expect(w.state.heard).toHaveLength(2);
    expect(w.state.heard[1].seconds).toBeLessThan(15);
    const t = await transcript(cat, id);
    expect(said(t)).toEqual([
      ["Ann", "good morning everybody", 3], ["Bob", "le camion est au portail", 21], ["Ann", "we load on Friday", 70],
      ["Ann", "the price is two million", 198], ["Ann", "goodbye", 280],
    ]);
    expect(became(t)).toEqual({ Ann: "SPOKE", Bob: "SPOKE", Cat: "SAID_NOTHING" });
    expect(t).toMatchObject({ certified: true, timed: true, gaps: [] });
  });

  it("the first service is full: the second gets short clips, and the sentences keep their order and their time", async () => {
    w.state.full.set("groq", 90);
    const { id, a, b, c } = await three();
    await w.pass(120);
    await a.part(1, { at: 0, seconds: 100, said: [[MORNING, 3], [FRIDAY, 40], [PRICE, 80]] });
    await b.part(1, { at: 0, seconds: 100, said: [[CAMION, 20], [OUI, 60]] });
    await c.part(1, { at: 0, seconds: 100 });
    await end(a);
    for (const page of [a, b, c]) await page.declare(1);
    await w.settle();
    expect(w.state.heard.map((h) => [h.by, h.clips])).toEqual([["gemini", 3], ["gemini", 2]]);
    const t = await transcript(ann, id);
    expect(said(t)).toEqual([
      ["Ann", "good morning everybody", 3], ["Bob", "le camion est au portail", 20], ["Ann", "we load on Friday", 40],
      ["Bob", "oui d'accord", 60], ["Ann", "the price is two million", 80],
    ]);
    expect(t.gaps).toEqual([]);
    // It was asked once, and not again before the time it gave.
    expect(await gate.fullForMs(redis, "groq")).toBeGreaterThan(60_000);
    expect((await parts(id)).filter((p) => p.provider === "gemini")).toHaveLength(2);
  });

  it("both are full: nothing has failed, the words come when there is room, and so does the summary", async () => {
    w.state.full.set("groq", 600).set("gemini", 120);
    const { id, a, b, c } = await three();
    await w.pass(60);
    await a.part(1, { at: 0, seconds: 50, said: [[MORNING, 3]] });
    await b.part(1, { at: 0, seconds: 50, said: [[CAMION, 20]] });
    await c.part(1, { at: 0, seconds: 50 });
    await end(a);
    for (const page of [a, b, c]) await page.declare(1);
    await w.settle();
    let t = await transcript(ann, id);
    expect(became(t)).toEqual({ Ann: "PENDING", Bob: "PENDING", Cat: "SAID_NOTHING" });
    expect((await parts(id)).map((p) => [p.transcript_status, p.job_runs, p.error])).toEqual([["PENDING", 0, null], ["PENDING", 0, null], ["OK", 0, null]]);

    w.state.full.clear();
    await w.pass(240);
    t = await transcript(ann, id);
    expect(said(t)).toEqual([["Ann", "good morning everybody", 3], ["Bob", "le camion est au portail", 20]]);
    expect(t).toMatchObject({ gaps: [], reason: null });
    // In the time nothing failed, and the one summary was made of everything.
    expect(w.state.asked).toHaveLength(1);
    expect(w.state.asked[0]).toContain("le camion est au portail");
  });

  it("full for most of an hour: whoever finds the words ready, the summary is posted, and once", async () => {
    w.state.full.set("groq", 2400).set("gemini", 2400);
    const { id, a, b, c } = await three();
    await w.pass(60);
    await a.part(1, { at: 0, seconds: 50, said: [[MORNING, 3]] });
    for (const page of [b, c]) await page.part(1, { at: 0, seconds: 50 });
    await end(a);
    for (const page of [a, b, c]) await page.declare(1);
    for (let i = 0; i < 4; i += 1) { await w.pass(600); await sweep(); }
    expect(w.state.heard).toEqual([]);
    expect((await parts(id))[0]).toMatchObject({ transcript_status: "PENDING", job_runs: 0 });
    w.state.full.clear();
    // The queue lost its jobs meanwhile: only the sweep is left to find them.
    w.state.jobs.length = 0;
    await w.pass(300);
    await sweep();
    await w.settle();
    expect(said(await transcript(ann, id))).toEqual([["Ann", "good morning everybody", 3]]);
    expect((await w.su.query("SELECT draft_status FROM comms_call_summary WHERE call_id = $1", [id])).rows).toEqual([{ draft_status: "SENT" }]);
    const thread = await ann.ok.get(`/channels/${chat}/messages`);
    const cards = (thread.messages || thread).flatMap((m) => (m.attachments || []).map((x) => x.call_card)).filter((x) => x && x.call_id === id);
    expect(cards).toHaveLength(1);
  });

  it("the first is full and the second does not work: the words wait for the first, and are not lost", async () => {
    w.state.full.set("groq", 900);
    w.state.down.add("gemini");
    const { id, a, b, c } = await three();
    await w.pass(60);
    await a.part(1, { at: 0, seconds: 50, said: [[MORNING, 3]] });
    for (const page of [b, c]) await page.part(1, { at: 0, seconds: 50 });
    await end(a);
    for (const page of [a, b, c]) await page.declare(1);
    await w.settle();
    expect((await parts(id))[0]).toMatchObject({ transcript_status: "PENDING", job_runs: 1 });
    w.state.full.clear();
    await w.pass(1300);
    expect(said(await transcript(ann, id))).toEqual([["Ann", "good morning everybody", 3]]);
  });

  it("neither answers for another reason: the words have failed, as in a call of two, and the transcript says whose are missing", async () => {
    w.state.down.add("groq").add("gemini");
    const { id, a, b, c } = await three();
    await w.pass(60);
    await a.part(1, { at: 0, seconds: 50, said: [[MORNING, 3]] });
    for (const page of [b, c]) await page.part(1, { at: 0, seconds: 50 });
    await end(a);
    for (const page of [a, b, c]) await page.declare(1);
    await w.settle();
    expect(became(await transcript(ann, id))).toEqual({ Ann: "NOT_TRANSCRIBED", Bob: "SAID_NOTHING", Cat: "SAID_NOTHING" });
    expect((await parts(id))[0]).toMatchObject({ transcript_status: "FAILED", attempts: 2, error: "groq: groq: 503; gemini: gemini: 503" });

    // Whoever may, has it done again, and only the voice goes that time too.
    w.state.down.clear();
    expect((await w.send(ann, "post", `/calls/${id}/recording/p1/1/rerun`)).status).toBeLessThan(500);
  });

  it("a group has filled its share of the hour: it goes to the second service, and a call of two still has the first", async () => {
    await gate.takeProvider(redis, "groq", { seconds: Math.floor(config.GROQ_TRANSCRIBE_AUDIO_SECONDS_PER_HOUR * gate.GROUP_SHARE), group: true });
    const { id, a, b, c } = await three();
    await w.pass(60);
    await a.part(1, { at: 0, seconds: 50, said: [[MORNING, 3]] });
    for (const page of [b, c]) await page.part(1, { at: 0, seconds: 50 });
    await end(a);
    for (const page of [a, b, c]) await page.declare(1);
    await w.settle();
    expect(sent()).toEqual([["gemini", "good morning everybody"]]);
    expect(said(await transcript(ann, id))).toEqual([["Ann", "good morning everybody", 3]]);
    expect(await gate.route(redis, { seconds: 120 })).toEqual({ provider: "groq" });
  });

  it("two people at one table: what both microphones heard stands once, under whoever was nearer", async () => {
    const { id, a, b, c } = await three();
    await w.pass(60);
    // Ann speaks, and Bob's phone hears her from across the table, a little later.
    await a.part(1, { at: 0, seconds: 50, said: [[MORNING, 3], [CAMION, 20.1, 1.5, 0.3]] });
    await b.part(1, { at: 0, seconds: 50, said: [[MORNING, 3.1, 1.5, 0.3], [CAMION, 20]] });
    await c.part(1, { at: 0, seconds: 50 });
    await end(a);
    for (const page of [a, b, c]) await page.declare(1);
    await w.settle();
    expect(sent().sort()).toEqual([["groq", "good morning everybody / le camion est au portail"], ["groq", "good morning everybody / le camion est au portail"]]);
    expect(said(await transcript(cat, id))).toEqual([["Ann", "good morning everybody", 3], ["Bob", "le camion est au portail", 20]]);
  });

  it("a part that cannot be read costs nobody their other words; a worker that died costs none", async () => {
    const { id, a, b, c } = await three();
    await w.pass(200);
    await a.part(1, { at: 0, seconds: 60, said: [[MORNING, 3]] });
    await a.part(2, { at: 60, seconds: 60, said: [[PRICE, 10]] });
    await a.part(3, { at: 120, seconds: 60, said: [[BYE, 50]] });
    await b.part(1, { at: 0, seconds: 60, said: [[CAMION, 20]] });
    await c.part(1, { at: 0, seconds: 60 });
    const broken = (await parts(id))[1];
    w.state.objects.set(broken.vault_ref, w.state.objects.get(broken.vault_ref).subarray(0, 60));
    // Bob's was being worked on when the server went off.
    await w.su.query("UPDATE comms_call_recording SET transcribe_started_at = now(), job_runs = 1 WHERE call_id = $1 AND side = 'p2'", [id]);
    await end(a);
    for (const [page, n] of [[a, 3], [b, 1], [c, 1]]) await page.declare(n);
    await w.settle();
    expect(sent()).toEqual([["groq", "good morning everybody / goodbye"]]);
    await w.pass(1300);
    await sweep();
    const t = await transcript(ann, id);
    expect(said(t).filter((x) => x[1] !== "(gap)")).toEqual([["Ann", "good morning everybody", 3], ["Bob", "le camion est au portail", 20], ["Ann", "goodbye", 170]]);
    expect(t.gaps).toHaveLength(1);
    expect(t.gaps[0]).toMatchObject({ side: "p1" });
    expect((await parts(id))[1]).toMatchObject({ transcript_status: "FAILED", error: "recording unreadable", attempts: 0 });
  });

  it("a short yes comes with the rest of what somebody said; a cough and nothing else is no sentence", async () => {
    const { id, a, b, c } = await three();
    await w.pass(60);
    await a.part(1, { at: 0, seconds: 50, said: [[MORNING, 3]] });
    // The yes has a part to itself.
    await b.part(1, { at: 0, seconds: 25, said: [[OUI, 10, 0.4]] });
    await w.settle();
    await b.part(2, { at: 25, seconds: 25, said: [[CAMION, 5]] });
    await c.part(1, { at: 0, seconds: 50, said: [[BYE, 40, 0.4]] });
    await end(a);
    for (const [page, n] of [[a, 1], [b, 2], [c, 1]]) await page.declare(n);
    await w.settle();
    const t = await transcript(ann, id);
    expect(said(t)).toEqual([["Ann", "good morning everybody", 3], ["Bob", "oui d'accord", 10], ["Bob", "le camion est au portail", 30]]);
    expect(became(t).Cat).toBe("SAID_NOTHING");
    expect(w.state.heard).toHaveLength(2);
  });
});
