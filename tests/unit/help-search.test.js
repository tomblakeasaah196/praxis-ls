"use strict";
/**
 * Help Center PR 3 (doc/HELP_CENTER.md §8, §10): video moments in the search,
 * the meaning index fused with the words, the cited answer, ⌘K's moments and
 * Praxis AI's `search_help`.
 *
 * Three readers, over a fixture manual and two FIXTURE manifests (the real
 * introduction videos are re-filmed in another PR, so nothing here reads
 * doc/manual/videos/):
 *
 *   patrick   the CEO, who opens everything
 *   serge     Finance: Journals (MOD-55) and Invoices (MOD-51)
 *   brice     Operations: Files only (MOD-29), NO Finance
 *
 * The rule pinned hardest: brice never receives a Finance section or a Finance
 * video moment, from the panel, from /help's search, from ⌘K or from Praxis AI,
 * whether the words or the meaning found it. The second: AI off, a failed or
 * slow embedding, a database that does not answer, all fall back to the words
 * with a 200 and nothing failing.
 *
 * Stand-ins: the session, the grants (navAccess), the video table (which videos
 * are published), the AI switch, the embeddings vendor, the platform database
 * and the chat model. Everything else is the real code: the routes, the
 * validator, the controller, the services, the engine, the route twin over the
 * real screen registry and areas.ts.
 */
const fs = require("fs");
const os = require("os");
const path = require("path");
const express = require("express");
const request = require("supertest");

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "help-search-"));
const VIDEOS = path.join(TMP, "videos");
const MANUAL = path.join(TMP, "manual");
fs.mkdirSync(VIDEOS, { recursive: true });
fs.mkdirSync(MANUAL, { recursive: true });
process.env.HELP_VIDEOS_DIR = VIDEOS;

/* ── the stand-ins ── */

const mockState = {
  published: new Set(),
  durations: {},
  ai: true,
  model: "test-embed",
  vectors: new Map(),
  nearest: [],
  dbFails: false,
  embedOne: async () => null,
  embedBatch: async (_c, texts) => texts.map(() => new Array(1536).fill(0.01)),
  chat: async () => ({ provider: null, text: "" }),
  chatCalls: [],
  usage: [],
};

jest.mock("../../src/middleware/auth", () => ({
  authMiddleware: (req, res, next) => {
    const id = req.headers["x-test-user"];
    if (!id) return res.status(401).json({ error: { code: "UNAUTHENTICATED" } });
    req.user = { user_id: id, role_ids: [], is_ceo: id === "patrick" };
    return next();
  },
}));

const mockAccess = {
  patrick: { modules: [], actions: {}, isCeo: true },
  serge: { modules: ["MOD-51", "MOD-55"], actions: { "MOD-55": ["create"] }, isCeo: false },
  brice: { modules: ["MOD-29"], actions: { "MOD-29": ["create", "edit"] }, isCeo: false },
};
// Field Visibility: nobody here has a hidden figure.
jest.mock("../../src/shared/cache/identity-cache", () => ({
  getMaskedFieldKeys: async () => [],
}));

jest.mock("../../src/modules/security/permission/permission.service", () => ({
  navAccess: async (_client, user) => mockAccess[user.user_id],
}));

jest.mock("../../src/modules/help/help-video.repo", () => ({
  listVideos: async () => {
    if (mockState.dbFails) throw new Error("platform database away");
    return [...mockState.published].map((slug) => ({
      slug,
      state: "published",
      current: { revision_id: `r-${slug}`, complete_at: new Date(), duration_ms: Math.round(mockState.durations[slug] * 1000) },
    }));
  },
}));

jest.mock("../../src/modules/ai/governance/governance.service", () => ({
  canUseFeature: async (_c, { featureKey }) => {
    mockState.lastFeature = featureKey;
    return mockState.ai ? { allowed: true, reason: "ok" } : { allowed: false, reason: "feature disabled for this tenant" };
  },
  onLedger: async (client, fn) => fn(client),
}));

jest.mock("../../src/services/ai/embeddings.service", () => ({
  currentModel: async () => mockState.model,
  embedOne: (...a) => mockState.embedOne(...a),
  embedBatch: (...a) => mockState.embedBatch(...a),
  dim: 1536,
}));

jest.mock("../../src/services/platform/db", () => ({
  query: async (sql, params = []) => {
    if (mockState.dbFails) throw new Error("platform database away");
    const s = sql.replace(/\s+/g, " ").trim();
    if (s.startsWith("SELECT text_hash, 1 - (embedding")) return { rows: mockState.nearest };
    if (s.startsWith("SELECT text_hash FROM platform.help_passage")) {
      return { rows: [...mockState.vectors.values()].filter((v) => v.model === params[0]).map((v) => ({ text_hash: v.hash })) };
    }
    if (s.startsWith("INSERT INTO platform.help_passage")) {
      for (let i = 1; i < params.length; i += 2) mockState.vectors.set(`${params[i]}|${params[0]}`, { hash: params[i], model: params[0] });
      return { rowCount: (params.length - 1) / 2 };
    }
    if (s.includes("model = $1 AND NOT")) {
      let n = 0;
      for (const [k, v] of mockState.vectors) if (v.model === params[0] && !params[1].includes(v.hash)) { mockState.vectors.delete(k); n += 1; }
      return { rowCount: n };
    }
    if (s.includes("model <> $1")) {
      let n = 0;
      for (const [k, v] of mockState.vectors) if (v.model !== params[0]) { mockState.vectors.delete(k); n += 1; }
      return { rowCount: n };
    }
    throw new Error(`unexpected SQL in the test: ${s.slice(0, 60)}`);
  },
  getPool: () => ({ connect: async () => ({ query: async () => ({ rows: [{ acquired: true }] }), release: () => {} }) }),
}));

jest.mock("../../src/services/ai/llm.service", () => ({
  chat: async (args) => {
    mockState.chatCalls.push(args);
    return mockState.chat(args);
  },
}));
jest.mock("../../src/services/ai/orchestrator.service", () => ({
  recordUsage: async (_client, args) => {
    mockState.usage.push(args);
  },
}));

const { help: shared } = require("@praxis/shared");
const engine = require("@praxis/shared/guide");
const { stemFr } = require("../../packages/shared/guide/stem");
const service = require("../../src/modules/help/help.service");
const answers = require("../../src/modules/help/help-answer");
const meaning = require("../../src/modules/help/help-meaning");
const videos = require("../../src/modules/help/help-video.service");
const provider = require("../../src/modules/help/help.search");
const helpAi = require("../../src/modules/help/help.ai");
const registrar = require("../../src/services/ai/action-registrar");
const authz = require("../../src/services/ai/action-authz");
const answerSources = require("../../src/services/ai/answer-sources");
const { router, basePath } = require("../../src/modules/help/help.routes");
const { errorHandler } = require("../../src/middleware/error-handler");

/* ── the fixtures ── */

const GETTING_STARTED = `---
title: Getting Started
order: 0
summary: Signing in, finding your way, and getting help.
---

## Signing In {#getting-started-sign-in}

Open the address your company gave you.

1. Type your email.
2. Press **Sign in**.
`;

const FINANCE = `---
title: Finance
area: finance
summary: Journals and invoices.
---

## Journals {#finance-journals screen=/accounting/journals}

Every entry of the ledger.

### Post an Entry {#finance-post-entry needs="MOD-55 create"}

1. Open [Finance · Journals](/accounting/journals).
2. Press **Post entry**.
3. Press **Save**.

## Invoices {#finance-invoices screen=/billing/invoices}

Bills to clients.
`;

const OPERATIONS = `---
title: Operations
area: operations
summary: Files from opening to delivery.
---

## Files {#operations-files screen=/operations/files}

Every operations file, newest first.

### Open a File {#operations-open-file needs="MOD-29 create"}

1. Press **New file**.
2. Press **Save**.
`;

function manifest(slug, { title, audience, routes, chapters, cues, duration }) {
  return {
    schema: 1, slug, title, series: "Fixture", part: 1, parts: 1, voice: "fr", duration,
    file: `${slug}.mp4`, captions: { en: `${slug}.en.vtt`, fr: `${slug}.fr.vtt` }, poster: `${slug}.jpg`,
    ...(audience ? { audience } : {}),
    routes, chapters, cues,
  };
}

const FIN_VIDEO = manifest("fin-1-journals", {
  title: { fr: "La comptabilité", en: "Accounting" },
  routes: ["/accounting/journals", "/billing/invoices"],
  duration: 20,
  chapters: [
    { n: 1, title: { fr: "Bienvenue", en: "Welcome" }, start: 0, end: 4 },
    { n: 2, title: { fr: "Les journaux", en: "Journals" }, start: 4, end: 13 },
    { n: 3, title: { fr: "Facturer", en: "Invoicing" }, start: 13, end: 20 },
  ],
  cues: [
    { start: 0.5, end: 3.5, chapter: 1, route: null, fr: "Bienvenue dans la comptabilité.", en: "Welcome to accounting." },
    { start: 5, end: 8.5, chapter: 2, route: "/accounting/journals", fr: "Pour passer une écriture, ouvrez les journaux.", en: "To post an entry, open the journals." },
    { start: 9, end: 12.5, chapter: 2, route: "/accounting/journals", fr: "Appuyez sur Post entry, puis saisissez l'écriture du journal.", en: "Press Post entry, then type the journal entry." },
    { start: 14, end: 19, chapter: 3, route: "/billing/invoices", fr: "Pour facturer un client, ouvrez les factures.", en: "To bill a client, open the invoices." },
  ],
});

const INTRO_VIDEO = manifest("p1-intro", {
  title: { fr: "Premiers pas", en: "First Steps" },
  audience: "all",
  routes: ["/"],
  duration: 10,
  chapters: [{ n: 1, title: { fr: "Bienvenue", en: "Welcome" }, start: 0, end: 10 }],
  cues: [
    { start: 1, end: 4, chapter: 1, route: "/", fr: "Bienvenue sur Praxis LS.", en: "Welcome to Praxis LS." },
    { start: 5, end: 9, chapter: 1, route: "/", fr: "La recherche vous emmène partout.", en: "Search takes you anywhere." },
  ],
});

// A name spelled the same in both languages, on a line of its own. Published only by the tests that ask.
const CARRIER_VIDEO = manifest("lib-1-library", {
  title: { fr: "La bibliothèque", en: "The Library" },
  audience: "all",
  routes: ["/billing/invoices"],
  duration: 20,
  chapters: [
    { n: 1, title: { fr: "Bienvenue", en: "Welcome" }, start: 0, end: 4 },
    { n: 2, title: { fr: "Retrouver un papier", en: "Finding a paper" }, start: 4, end: 20 },
  ],
  cues: [
    { start: 0.5, end: 3.5, chapter: 1, route: null, fr: "Bienvenue.", en: "Welcome." },
    { start: 5, end: 8.5, chapter: 2, route: "/billing/invoices", fr: "Voici le connaissement de Oceanline.", en: "Here is Oceanline's bill of lading." },
    { start: 9, end: 12, chapter: 2, route: "/billing/invoices", fr: "Il est classé.", en: "It is filed." },
  ],
});

beforeAll(() => {
  fs.writeFileSync(path.join(MANUAL, "getting-started.md"), GETTING_STARTED);
  fs.writeFileSync(path.join(MANUAL, "finance.md"), FINANCE);
  fs.writeFileSync(path.join(MANUAL, "operations.md"), OPERATIONS);
  for (const m of [FIN_VIDEO, INTRO_VIDEO, CARRIER_VIDEO]) {
    fs.writeFileSync(path.join(VIDEOS, `${m.slug}.json`), JSON.stringify(m));
    mockState.durations[m.slug] = m.duration;
  }
  service.reset({ dir: MANUAL });
});
afterAll(() => {
  service.reset();
  fs.rmSync(TMP, { recursive: true, force: true });
});

beforeEach(() => {
  mockState.published = new Set(["fin-1-journals", "p1-intro"]);
  mockState.ai = true;
  mockState.model = "test-embed";
  mockState.nearest = [];
  mockState.dbFails = false;
  mockState.embedOne = async () => null;
  mockState.chat = async () => ({ provider: null, text: "" });
  mockState.chatCalls = [];
  mockState.usage = [];
  answers.forgetAi();
  videos.forgetPublished();
});

function app() {
  const a = express();
  a.use(express.json());
  a.use((req, _res, next) => {
    req.identityDb = (fn) => fn({});
    req.tenantDb = (fn) => fn({});
    req.tenant = { tenant_id: "t-1", slug: "fixture" };
    req.env = "live";
    next();
  });
  a.use(`/api/tenant${basePath}`, router);
  a.use(errorHandler);
  return a;
}
const as = (who) => ({
  get: (url) => request(app()).get(url).set("x-test-user", who),
  post: (url, body) => request(app()).post(url).set("x-test-user", who).send(body),
});
const API = "/api/tenant/help";

const isFinance = (r) => r.chapter === "finance";
const isFinanceMoment = (m) => m.slug === "fin-1-journals";

/** The vector-store hash of a unit, as the meaning index would hold it. */
const hashOfKey = (key) => meaning.hashOf(service.units().find((u) => u.key === key).text);
const wholeOf = (taskOrSection) => service.load().guide.passages.find((p) => p.whole && (p.task || p.section) === taskOrSection).key;

/* ── the engine ── */

describe("the French stemmer and the cue index", () => {
  it("joins a French verb, its noun and their plurals, and keeps words a person would not confuse", () => {
    for (const w of ["facturer", "facture", "factures", "facturation", "facturez", "facturee"]) expect(stemFr(w)).toBe("factur");
    expect(stemFr("journaux")).toBe(stemFr("journal"));
    expect(stemFr("client")).not.toBe(stemFr("cliquer"));
  });

  it("finds a moment by its French line or its English one, and shows the line that matched", () => {
    const lib = engine.buildLibrary([FIN_VIDEO]);
    const reader = { canOpen: () => true, canSeeVideo: () => true };
    const fr = engine.searchMoments(lib, "facturer", reader);
    expect(fr[0]).toMatchObject({ slug: "fin-1-journals", at: 14, time: "00:14", lang: "fr", line: "Pour facturer un client, ouvrez les factures." });
    expect(fr[0].chapter).toEqual({ n: 3, title: "Facturer" });
    const en = engine.searchMoments(lib, "bill a client", reader);
    expect(en[0]).toMatchObject({ at: 14, lang: "en", line: "To bill a client, open the invoices.", title: "Accounting" });
  });

  it("makes lines in a row one moment, at the first of them", () => {
    const lib = engine.buildLibrary([FIN_VIDEO]);
    const found = engine.searchMoments(lib, "journal entry", { canOpen: () => true, canSeeVideo: () => true });
    expect(found.map((m) => m.at)).toEqual([5]);
  });

  describe("the tab of the page (HLP-06)", () => {
    const HR = "/workspace/my-hr";
    const line = (start, route, en) => ({ start, end: start + 1, chapter: 1, route, fr: `${en} (fr)`, en });
    const film = (slug, cues) => manifest(slug, {
      title: { fr: slug, en: slug }, audience: "all", routes: [HR], duration: 60,
      chapters: [{ n: 1, title: { fr: "Un", en: "One" }, start: 0, end: 60 }], cues,
    });
    const reader = { canOpen: () => true, canSeeVideo: () => true };
    // The first film only passes by; the second is about My HR.
    const lib = engine.buildLibrary([
      film("a-help", [line(1, "/help", "The guide."), line(2, "/help", "Its folders."), line(3, `${HR}?tab=leave`, "He is on Leave.")]),
      film("b-my-hr", [
        line(1, HR, "The overview."),
        line(2, `${HR}?tab=attendance`, "Clocking."),
        line(3, `${HR}?tab=leave`, "The balance."),
        line(4, `${HR}?tab=leave&view=requests`, "His requests."),
        line(5, `${HR}?tab=leave&view=requests`, "He asks."),
        line(6, `${HR}?tab=pay`, "Payslips."),
      ]),
    ]);
    const lines = (route, opts) => engine.momentsForRoute(lib, route, reader, opts).map((m) => m.line);

    it("offers the lines of the tab in view, the film about the page first", () => {
      expect(lines(`${HR}?tab=leave`)).toEqual(["The balance.", "His requests.", "He is on Leave."]);
      expect(lines(`${HR}?tab=pay`)).toEqual(["Payslips."]);
      expect(lines(`${HR}?tab=pay&field=net`, { lang: "fr" })).toEqual(["Payslips. (fr)"]);
    });

    it("puts a sub-tab's own lines first, however its address is written", () => {
      expect(lines(`${HR}?tab=leave&view=requests`)[0]).toBe("His requests.");
      expect(lines(`${HR}?tab=requests`)).toEqual(["His requests."]);
    });

    it("shows a line on a page it asks for, second, and leaves the other pages as they were", () => {
      const TASKS = "/workspace/tasks";
      const films = (offer) => engine.buildLibrary([
        film("a-notes", [
          line(1, "/workspace/calendar", "The meeting."),
          { ...line(2, "/workspace/calendar", "The line becomes a task."), ...(offer ? { offer } : {}) },
          line(3, "/", "On the phone."),
        ]),
        film("b-day", [line(1, TASKS, "The board."), line(2, "/", "The day starts."), line(3, TASKS, "A task."), line(4, TASKS, "Its panel.")]),
      ]);
      const on = (lib2, route) => engine.momentsForRoute(lib2, route, reader).map((m) => m.line);
      expect(on(films(), TASKS)).toEqual(["The board.", "A task."]);
      const asked = films([TASKS]);
      expect(on(asked, TASKS)).toEqual(["The board.", "The line becomes a task.", "A task."]);
      // The screen it names is the one it was filmed on.
      expect(engine.momentsForRoute(asked, TASKS, reader)[1].route).toBe("/workspace/calendar");
      for (const page of ["/", "/workspace/calendar"]) expect(on(asked, page)).toEqual(on(films(), page));
      // A video the reader may not see asks for nothing.
      expect(engine.momentsForRoute(asked, TASKS, { ...reader, canSeeVideo: (s) => s !== "a-notes" }).map((m) => m.line)).toEqual(["The board.", "A task."]);
    });

    it("offers the lines that name no tab on the first tab, and on a tab no film shows", () => {
      expect(lines(HR)).toEqual(["The overview."]);
      expect(lines(`${HR}?tab=overview`)).toEqual(["The overview."]);
      expect(lines(`${HR}?tab=trainings`)).toEqual(["The overview."]);
    });
  });

  it("never returns a moment of a video the reader may not see, nor its screen when they cannot open it", () => {
    const lib = engine.buildLibrary([FIN_VIDEO]);
    expect(engine.searchMoments(lib, "journal", { canOpen: () => true, canSeeVideo: () => false })).toEqual([]);
    const [m] = engine.searchMoments(lib, "journal", { canOpen: () => false, canSeeVideo: () => true });
    expect(m.route).toBeNull();
  });

  it("fuses the words and the meaning by reciprocal rank", () => {
    const fused = engine.fuse(["a", "b"], ["b", "c"], 1);
    expect([...fused].sort((x, y) => y[1] - x[1]).map(([k]) => k)).toEqual(["b", "a", "c"]);
    // At half weight the meaning-only unit still counts, below the words' own first.
    const half = engine.fuse(["a"], ["c"], 0.5);
    expect(half.get("a")).toBeGreaterThan(half.get("c"));
  });

  it("embeds a question of three words or more, the meaning counting fully from three of substance", () => {
    expect(meaning.weightOf("journal")).toBe(0);
    expect(meaning.weightOf("post an entry")).toBe(0.5);
    expect(meaning.weightOf("post journal entry")).toBe(1);
    expect(meaning.weightOf("how do I do it")).toBe(0);
  });
});

/* ── the search, as each reader ── */

describe("POST /help/search: sections first, then video moments", () => {
  it("gives serge the Finance section and its moment, in the matched language, each in its own group", async () => {
    const { status, body } = await as("serge").post(`${API}/search`, { q: "journaux" });
    expect(status).toBe(200);
    expect(shared.searchResults.safeParse(body.data).success).toBe(true);
    expect(body.data.moments[0]).toMatchObject({ slug: "fin-1-journals", lang: "fr", route: "/accounting/journals" });
    const en = (await as("serge").post(`${API}/search`, { q: "journals" })).body.data;
    expect(en.results.some(isFinance)).toBe(true);
    expect(en.moments[0]).toMatchObject({ slug: "fin-1-journals", lang: "en", time: "00:05" });
  });

  it("A ROLE WITHOUT FINANCE NEVER RECEIVES A FINANCE SECTION OR MOMENT, whatever the words", async () => {
    for (const q of ["journal", "journaux", "post an entry", "facturer", "accounting", "comptabilité", "invoices"]) {
      const { status, body } = await as("brice").post(`${API}/search`, { q });
      expect(status).toBe(200);
      expect(body.data.results.filter(isFinance)).toEqual([]);
      expect(body.data.moments.filter(isFinanceMoment)).toEqual([]);
    }
  });

  it("…nor when the meaning index ranks them first", async () => {
    mockState.embedOne = async () => new Array(1536).fill(0.02);
    mockState.nearest = [
      { text_hash: hashOfKey(wholeOf("finance-post-entry")), similarity: 0.9 },
      { text_hash: hashOfKey("fin-1-journals@1:en"), similarity: 0.85 },
    ];
    const brice = (await as("brice").post(`${API}/search`, { q: "where does spending go" })).body.data;
    expect(brice.results.filter(isFinance)).toEqual([]);
    expect(brice.moments.filter(isFinanceMoment)).toEqual([]);
    // The same meaning, for a reader who may read it: found by meaning alone, no word in common.
    const serge = (await as("serge").post(`${API}/search`, { q: "where does spending go" })).body.data;
    expect(serge.meaning).toBe(true);
    expect(serge.results[0]).toMatchObject({ id: "finance-post-entry", kind: "task" });
    expect(serge.moments[0]).toMatchObject({ slug: "fin-1-journals", at: 5 });
  });

  it("offers everyone the introduction video, and nobody a video that is not published", async () => {
    const brice = (await as("brice").post(`${API}/search`, { q: "search takes you anywhere" })).body.data;
    expect(brice.moments[0]).toMatchObject({ slug: "p1-intro", at: 5 });
    mockState.published = new Set(["fin-1-journals"]);
    videos.forgetPublished();
    const again = (await as("brice").post(`${API}/search`, { q: "search takes you anywhere" })).body.data;
    expect(again.moments).toEqual([]);
    mockState.published = new Set();
    videos.forgetPublished();
    expect((await as("serge").post(`${API}/search`, { q: "journals" })).body.data.moments).toEqual([]);
  });
});

describe("AI off, or a failed embedding: the words answer, and nothing fails", () => {
  const q = "how do I post an entry in the journals";
  const words = async () => (await as("serge").post(`${API}/search`, { q })).body.data.results.map((r) => r.id);
  let expected;
  beforeEach(async () => {
    mockState.ai = false;
    answers.forgetAi();
    expected = await words();
    answers.forgetAi();
    mockState.ai = true;
  });

  it("AI off: no vendor call, the words alone, Ask and the meaning reported off", async () => {
    mockState.ai = false;
    let called = 0;
    mockState.embedOne = async () => { called += 1; return new Array(1536).fill(0.02); };
    const { status, body } = await as("serge").post(`${API}/search`, { q });
    expect(status).toBe(200);
    expect(body.data.meaning).toBe(false);
    expect(body.data.results.map((r) => r.id)).toEqual(expected);
    expect(expected).toContain("finance-post-entry");
    expect(called).toBe(0);
    expect((await as("serge").get(API)).body.data).toMatchObject({ ask: false, meaning: false });
  });

  it("an embedding that throws", async () => {
    mockState.embedOne = async () => { throw new Error("vendor down"); };
    const { status, body } = await as("serge").post(`${API}/search`, { q });
    expect(status).toBe(200);
    expect(body.data.meaning).toBe(false);
    expect(body.data.results.map((r) => r.id)).toEqual(expected);
  });

  it("an embedding that comes back empty, as embeddings.service answers a failed call", async () => {
    mockState.embedOne = async () => undefined;
    const { body } = await as("serge").post(`${API}/search`, { q });
    expect(body.data).toMatchObject({ meaning: false });
    expect(body.data.results.map((r) => r.id)).toEqual(expected);
  });

  it("an embedding that never answers: two seconds, then the words", async () => {
    mockState.embedOne = () => new Promise(() => {});
    const started = Date.now();
    const { status, body } = await as("serge").post(`${API}/search`, { q });
    expect(status).toBe(200);
    expect(Date.now() - started).toBeLessThan(4000);
    expect(body.data.results.map((r) => r.id)).toEqual(expected);
  }, 10000);

  it("a platform database that does not answer: words, and no moments rather than an error", async () => {
    mockState.embedOne = async () => new Array(1536).fill(0.02);
    mockState.dbFails = true;
    videos.forgetPublished();
    const { status, body } = await as("serge").post(`${API}/search`, { q });
    expect(status).toBe(200);
    expect(body.data.results.map((r) => r.id)).toEqual(expected);
    expect(body.data.moments).toEqual([]);
  });

  it("no embeddings vendor: the meaning is off even with AI on", async () => {
    mockState.model = null;
    answers.forgetAi();
    expect((await as("serge").get(API)).body.data).toMatchObject({ ask: true, meaning: false });
    expect((await as("serge").post(`${API}/search`, { q })).body.data.results.map((r) => r.id)).toEqual(expected);
  });
});

/* ── the panel ── */

describe("GET /help/for-screen: the route's moments", () => {
  it("lists the moments spoken on the screen, lines in a row as one, in the reader's language", async () => {
    const { body } = await as("serge").get(`${API}/for-screen?route=/accounting/journals&lang=fr`);
    expect(shared.forScreen.safeParse(body.data).success).toBe(true);
    expect(body.data.moments).toEqual([
      expect.objectContaining({ slug: "fin-1-journals", at: 5, lang: "fr", line: "Pour passer une écriture, ouvrez les journaux." }),
    ]);
    const record = (await as("serge").get(`${API}/for-screen?route=/accounting/journals/abc`)).body.data;
    expect(record.moments[0]).toMatchObject({ at: 5, lang: "en" });
  });

  it("gives brice neither the section nor the moments of a Finance screen", async () => {
    const { body } = await as("brice").get(`${API}/for-screen?route=/accounting/journals`);
    expect(body.data.sections).toEqual([]);
    expect(body.data.moments).toEqual([]);
  });

  it("gives everyone the introduction video's moments on the home screen", async () => {
    const { body } = await as("brice").get(`${API}/for-screen?route=/`);
    expect(body.data.moments.map((m) => m.slug)).toEqual(["p1-intro"]);
  });
});

describe("GET /help/chapters/:slug: the chapter's moments, for the desktop's right rail", () => {
  it("lists the moments spoken on the chapter's screens, once each, in the reader's language", async () => {
    const { status, body } = await as("serge").get(`${API}/chapters/finance?lang=fr`);
    expect(status).toBe(200);
    expect(shared.chapter.safeParse(body.data).success).toBe(true);
    expect(body.data.moments.map((m) => [m.slug, m.at, m.lang])).toEqual([
      ["fin-1-journals", 5, "fr"],
      ["fin-1-journals", 14, "fr"],
    ]);
  });

  it("gives a chapter with no published video on its screens no moments, and refuses a language it does not speak", async () => {
    mockState.published = new Set(["p1-intro"]);
    videos.forgetPublished();
    expect((await as("serge").get(`${API}/chapters/finance`)).body.data.moments).toEqual([]);
    expect((await as("serge").get(`${API}/chapters/finance?lang=de`)).status).toBe(422);
  });

  it("gives brice no Finance chapter at all, so no Finance moment", async () => {
    expect((await as("brice").get(`${API}/chapters/finance`)).status).toBe(404);
    const ops = (await as("brice").get(`${API}/chapters/operations`)).body.data;
    expect(ops.moments.filter(isFinanceMoment)).toEqual([]);
  });
});

/* ── ⌘K ── */

describe("⌘K's Help group", () => {
  const palette = async (who, term) => provider.search(null, { term, limit: 5, context: await provider.gate({}, { user_id: who }) });

  it("lists sections, then moments that open the player at their second", async () => {
    const items = await palette("serge", "journals");
    const moment = items.find((i) => i.url.startsWith("/help/videos/"));
    expect(moment).toMatchObject({ type: "help", url: "/help/videos/fin-1-journals?t=5", title: "Accounting · 00:05" });
    expect(items.findIndex((i) => i.url.startsWith("/help?"))).toBeLessThan(items.indexOf(moment));
  });

  it("shows a moment once, in both languages, when the word is the same in both", async () => {
    mockState.published.add("lib-1-library");
    const moments = (await palette("serge", "oceanline")).filter((i) => i.url.startsWith("/help/videos/"));
    expect(moments).toEqual([expect.objectContaining({
      url: "/help/videos/lib-1-library?t=5",
      title: "The Library · 00:05",
      title_fr: "La bibliothèque · 00:05",
      sub: "Finding a paper · Here is Oceanline's bill of lading.",
      sub_fr: "Retrouver un papier · Voici le connaissement de Oceanline.",
    })]);
  });

  it("shows the reader's language whichever words found the moment", async () => {
    for (const [term, at] of [["facturer", 14], ["bill a client", 14]]) {
      const moment = (await palette("serge", term)).find((i) => i.url === `/help/videos/fin-1-journals?t=${at}`);
      expect(moment).toMatchObject({
        title: "Accounting · 00:14",
        title_fr: "La comptabilité · 00:14",
        sub: "Invoicing · To bill a client, open the invoices.",
        sub_fr: "Facturer · Pour facturer un client, ouvrez les factures.",
      });
    }
  });

  it("never gives a role without Finance a Finance section or moment", async () => {
    for (const term of ["journal", "journaux", "facturer", "invoices"]) {
      const items = await palette("brice", term);
      expect(items.filter((i) => /finance|fin-1-journals/.test(i.url) || /^\/help\?id=finance/.test(i.url))).toEqual([]);
    }
  });
});

/* ── Praxis AI ── */

describe("Praxis AI: search_help", () => {
  const read = helpAi.reads[0];
  const run = (who, q) => read.service({}, { q }, { user_id: who, role_ids: [], is_ceo: who === "patrick" });

  it("is a self-gated read: stored as signed-in, runnable by anyone signed in, never by nobody", async () => {
    const [row] = registrar.buildCatalogue([{ manifest: helpAi }]);
    expect(row).toMatchObject({ action_key: "search_help", is_write: false, required_permission: "signed-in", ai_enabled: true });
    await expect(authz.assertAllowed({}, { user_id: "brice", role_ids: [] }, row)).resolves.toBe(true);
    await expect(authz.assertAllowed({}, { role_ids: [] }, row)).rejects.toMatchObject({ code: "AI_ACTION_FORBIDDEN" });
  });

  it("can never make a write open to everyone: the registrar stores null, and authz refuses a row edited to say so", async () => {
    expect(registrar.permString({ selfGated: true }, true)).toBeNull();
    expect(registrar.permString({ selfGated: true }, false)).toBe("signed-in");
    const [row] = registrar.buildCatalogue([{ manifest: { entity: "x", writes: [{ key: "x_write", service: async () => ({}), permission: { selfGated: true } }] } }]);
    expect(row.required_permission).toBeNull();
    await expect(authz.assertAllowed({}, { user_id: "brice" }, row)).rejects.toMatchObject({ code: "AI_ACTION_FORBIDDEN" });
    await expect(authz.assertAllowed({}, { user_id: "brice" }, { action_key: "x_write", is_write: true, required_permission: "signed-in" })).rejects.toMatchObject({ code: "AI_ACTION_FORBIDDEN" });
  });

  it("returns sections and moments with the links the assistant cites", async () => {
    const out = await run("serge", "post an entry in the journals");
    expect(out.sections[0]).toMatchObject({ title: "Post an Entry", link: "/help?id=finance-post-entry" });
    expect(out.moments[0]).toMatchObject({ video: "Accounting", time: "00:05", link: "/help/videos/fin-1-journals?t=5" });
    // Not a dataset of rows: the model sees the links themselves.
    expect(require("../../src/services/ai/datasets").rowsOf(out)).toBeNull();
    const chips = answerSources.buildSources([{ actionKey: "search_help", result: out }]);
    expect(chips.map((c) => c.href)).toEqual(expect.arrayContaining(["/help?id=finance-post-entry", "/help/videos/fin-1-journals?t=5"]));
  });

  it("A ROLE WITHOUT FINANCE NEVER RECEIVES A FINANCE MOMENT FROM THE ASSISTANT, through the executor it really runs", async () => {
    const fn = registrar.buildExecutorMap([{ manifest: helpAi }]).search_help;
    mockState.embedOne = async () => new Array(1536).fill(0.02);
    mockState.nearest = [{ text_hash: hashOfKey("fin-1-journals@2:fr"), similarity: 0.9 }];
    for (const q of ["post an entry in the journals", "comment facturer un client", "journaux"]) {
      const { data } = await fn({ client: {}, user: { user_id: "brice", role_ids: [] }, payload: { q } });
      expect(data.sections.filter((s) => s.link.includes("finance"))).toEqual([]);
      expect(data.moments).toEqual([]);
    }
    const { data } = await fn({ client: {}, user: { user_id: "serge", role_ids: [] }, payload: { q: "journaux" } });
    expect(data.moments[0].link).toBe("/help/videos/fin-1-journals?t=5");
  });

  it("answers nothing without a caller", async () => {
    expect(await read.service({}, { q: "journals" }, {})).toEqual({ sections: [], moments: [] });
  });
});

/* ── the answer ── */

describe("POST /help/answer: the cited answer", () => {
  const q = "how do I post an entry";

  it("writes at most three sentences citing the six best sources, and meters tokens under help, never words", async () => {
    // Sections come first and moments after them, so the video is the source
    // numbered after the last section the prompt was given.
    mockState.chat = async ({ messages }) => {
      const video = messages[1].content.match(/\[(\d)\] Video "/)[1];
      return {
        provider: "anthropic",
        model: "m",
        text: `Open Finance · Journals and press Post entry. [1]\nThen press Save \u2014 that is all. [1]\nWatch the video at 00:05. [${video}]\nA fourth line. [1]`,
        usage: { prompt_tokens: 100, completion_tokens: 20 },
      };
    };
    const { status, body } = await as("serge").post(`${API}/answer`, { q });
    expect(status).toBe(200);
    expect(shared.answer.safeParse(body.data).success).toBe(true);
    const a = body.data.answer;
    expect(a.sentences).toHaveLength(3);
    expect(a.sentences[1].text).toBe("Then press Save, that is all.");
    expect(a.sentences.map((s) => s.cites)).toEqual([[1], [1], [expect.any(Number)]]);
    expect(a.sources.map((s) => s.href)).toEqual(["/help?id=finance-post-entry", "/help/videos/fin-1-journals?t=5"]);
    expect(mockState.lastFeature).toBe("help");
    expect(mockState.usage).toHaveLength(1);
    expect(mockState.usage[0]).toMatchObject({ feature: "help", callType: "help_answer", conversationId: null });
    const call = mockState.chatCalls[0];
    expect(call.timeoutMs).toBeLessThanOrEqual(15000);
    expect(call.messages[1].content).toContain("Question: how do I post an entry");
    expect(call.messages[1].content).toContain("[1] Help task \"Post an Entry\"");
  });

  it("sends the model nothing of Finance for a role without it", async () => {
    mockState.chat = async () => ({ provider: "anthropic", text: "Press New file. [1]" });
    await as("brice").post(`${API}/answer`, { q: "post an entry in the journals" });
    for (const call of mockState.chatCalls) {
      expect(call.messages[1].content).not.toMatch(/Journals|Post entry|Accounting|journaux/);
    }
  });

  it("refuses a number outside the sources, a reply that cites nothing, and NONE: no card, a 200", async () => {
    for (const text of ["Press Post entry. [7]", "Press Post entry.", "NONE"]) {
      mockState.chat = async () => ({ provider: "anthropic", text });
      const { status, body } = await as("serge").post(`${API}/answer`, { q });
      expect(status).toBe(200);
      expect(body.data).toEqual({ answer: null });
    }
  });

  it("AI off, or a failed call: no card, no call when off, and a 200", async () => {
    mockState.ai = false;
    expect((await as("serge").post(`${API}/answer`, { q })).body.data).toEqual({ answer: null });
    expect(mockState.chatCalls).toHaveLength(0);
    answers.forgetAi();
    mockState.ai = true;
    mockState.chat = async () => { throw new Error("vendor down"); };
    const failed = await as("serge").post(`${API}/answer`, { q });
    expect(failed.status).toBe(200);
    expect(failed.body.data).toEqual({ answer: null });
    mockState.chat = async () => ({ provider: null, text: "The AI assistant is not connected yet." });
    expect((await as("serge").post(`${API}/answer`, { q })).body.data).toEqual({ answer: null });
  });

  it("is open to a reader whose role does not hold Praxis AI: the gate is the organisation's", async () => {
    // brice holds no MOD-78, and Ask still answers him from what he may read.
    mockState.chat = async () => ({ provider: "anthropic", text: "Press New file, then Save. [1]" });
    const { body } = await as("brice").post(`${API}/answer`, { q: "open a file" });
    expect(body.data.answer.sources[0].href).toBe("/help?id=operations-open-file");
  });

  it("refuses a question in an address or too short, before any model call", async () => {
    expect((await as("serge").post(`${API}/answer`, { q: "x" })).status).toBe(422);
    expect((await as("serge").post(`${API}/answer`, {})).status).toBe(422);
    expect(mockState.chatCalls).toHaveLength(0);
  });
});

/* ── the meaning index ── */

describe("the help-index tick", () => {
  it("embeds every unit once, costs no vendor call when nothing changed, and drops what nothing says", async () => {
    mockState.vectors.clear();
    let sent = 0;
    mockState.embedBatch = async (_c, texts) => { sent += texts.length; return texts.map(() => new Array(1536).fill(0.01)); };
    const units = service.units();
    const first = await meaning.refresh(units);
    const distinct = new Set(units.map((u) => meaning.hashOf(u.text))).size;
    expect(first).toMatchObject({ model: "test-embed", embedded: distinct, missing: 0 });
    expect(sent).toBe(distinct);
    // The cues of both videos are in, in both languages, with the guide's passages and wholes.
    expect(units.some((u) => u.key === "fin-1-journals@3:fr")).toBe(true);
    expect(units.some((u) => u.key === wholeOf("finance-post-entry"))).toBe(true);

    sent = 0;
    const second = await meaning.refresh(units);
    expect(second).toMatchObject({ embedded: 0, dropped: 0 });
    expect(sent).toBe(0);

    mockState.vectors.set("stale|test-embed", { hash: "0".repeat(64), model: "test-embed" });
    mockState.vectors.set("old|other-model", { hash: "1".repeat(64), model: "other-model" });
    expect((await meaning.refresh(units)).dropped).toBe(2);
  });

  it("does nothing without an embeddings vendor", async () => {
    mockState.model = null;
    expect(await meaning.refresh(service.units())).toEqual({ skipped: "no embeddings vendor" });
  });
});
