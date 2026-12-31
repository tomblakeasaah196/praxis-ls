"use strict";
/**
 * The Learning library (doc/DOCUMENT_LIBRARY.md §12), through its routes, on the
 * real tables of a company and of the platform.
 *
 *   - someone with no Library right reads every document and adds, changes and
 *     removes none;
 *   - a company never sees another company's own;
 *   - a draft, an unpublished, a replaced and a removed document are not listed
 *     and not found by search;
 *   - a file with no source is never published, by the routes nor by the table;
 *   - French and English of one document, each in its reader's language;
 *   - a scan can be read at once and is searched once its pages were read;
 *   - Praxis AI finds the page of what is on the shelf, in either language, and
 *     of nothing else; a deploy does not make it forget;
 *   - a manager asks their own people to read, each gets a task, and sees who has.
 *
 * Two connections, each in one transaction that is rolled back: nothing stays.
 * The second company is the same migrated schema under another name (`sandbox`).
 */
const hasDb = !!process.env.DATABASE_URL && !!process.env.DB_NAME;
const d = hasDb ? describe : describe.skip;

require("../../src/shared/http/async-safe");
const os = require("os");
const fs = require("fs");
const path = require("path");
const express = require("express");
const request = require("supertest");
const PDFDocument = require("pdfkit");

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "reference-"));
process.env.STORAGE_DRIVER = "local";
process.env.STORAGE_LOCAL_PATH = TMP;

const mockGrants = {};
const mockQueued = [];
jest.mock("../../src/middleware/auth", () => ({ authMiddleware: (_req, _res, next) => next() }));
jest.mock("../../src/shared/cache/identity-cache", () => ({
  getGrants: jest.fn(async (_c, { role_ids: roles, module }) => (roles || []).flatMap((r) => (mockGrants[r] || {})[module] || [])),
  getUserScopeClosure: jest.fn(async () => []),
  getMaskedFieldKeys: jest.fn(async () => []),
}));
const mockHurried = [];
jest.mock("../../src/jobs/queue-producer", () => ({
  enqueue: jest.fn(async (name, _job, data, options) => void mockQueued.push({ name, data, options })),
  getQueue: () => ({ getJob: async (id) => ({ changePriority: async ({ priority }) => void mockHurried.push([id, priority]) }) }),
}));

// Reading a picture is tests/unit/scan-words and the measures in the doc; here, what is done with it.
const mockPage = jest.fn();
jest.mock("../../src/services/scan-page", () => ({ read: (job) => mockPage(job), available: async () => true }));

/*
 * A vendor that knows three subjects and says each the same in both languages:
 * what a real one does, in as many numbers. `mockAi.texts` is all it was sent.
 */
const mockAi = { away: false, off: false, budget: false, texts: [] };
const mockSubjects = [/maternit/i, /trial|essai|probation/i, /declar|déclar/i];
jest.mock("../../src/services/ai/embeddings.service", () => {
  // A question about none of the three is near none of the texts about none of them.
  const meaning = (text, asked) => {
    const v = new Array(1536).fill(0);
    mockSubjects.forEach((s, n) => { if (s.test(text)) v[n] = 1; });
    if (!v.some(Boolean)) v[asked ? 9 : 8] = 1;
    return v;
  };
  // Somebody waits for the meaning of a question, so it has a time limit; a text of the shelf has none.
  const embedBatch = async (_c, texts, options) => (mockAi.away ? [] : (mockAi.texts.push(...texts), texts.map((t) => meaning(t, Boolean(options)))));
  return { dim: 1536, embedBatch, currentModel: async () => "test-model" };
});
jest.mock("../../src/modules/ai/governance/governance.service", () => ({
  ...jest.requireActual("../../src/modules/ai/governance/governance.service"),
  canUseFeature: async () => ({ allowed: !mockAi.off && !mockAi.budget, budget_used_up: mockAi.budget }),
}));

const FRENCH = "Le déclarant est tenu de déposer la déclaration en douane dans les délais fixés par la présente loi, et les droits sont dus par le propriétaire des marchandises. ";
const ENGLISH = "The declarant shall lodge the customs declaration within the time set by this law, and the duties are owed by the owner of the goods. ";

const PERSON = "00000000-0000-4000-8000-0000000000aa";

/** What the reading program answers for a page that says `text`. */
const seen = (text, over = {}) => ({
  words: text.trim().split(" ").map((t, i) => ({ text: t, x: i * 10, y: 100, w: 9, h: 20, line: 0, para: "1", sure: 95 })),
  bad: false, cleanFirst: false, picture: async () => Buffer.from("picture"), ...over,
});

/** A PDF with one page per text, each page a chapter (`listed: false`: it lists none). A page of a scan is a picture: a Buffer. */
function pdf(texts, options = {}) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: "A4", ...options });
    const parts = [];
    doc.on("data", (x) => parts.push(x)).on("end", () => resolve(Buffer.concat(parts))).on("error", reject);
    texts.forEach((t, i) => {
      if (i) doc.addPage();
      if (options.listed !== false) doc.outline.addItem(`Chapter ${i + 1}`);
      if (Buffer.isBuffer(t)) doc.image(t, 0, 0, { width: 595 });
      else doc.fontSize(12).text(t || " ");
    });
    doc.end();
  });
}

d("the Learning library", () => {
  const { nested } = require("../helpers/nested-transaction");
  let pool;
  let companyA;
  let companyB;
  let platformPool;
  let platformClient;
  let routes;
  let service;
  let platform;
  let search;
  let own;
  let included;
  const files = {};

  beforeAll(async () => {
    const { Pool } = require("pg");
    require("../../src/shared/db/pg-date-types").applyDateTypeParsers();
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2 });
    const begun = async (p) => {
      const c = await p.connect();
      await c.query("BEGIN");
      return nested(c);
    };
    companyA = await begun(pool);
    companyB = await begun(pool);
    await companyB.query("SET LOCAL search_path = sandbox, public");
    await companyA.query("INSERT INTO app_user (user_id, email, full_name, password_hash) VALUES ($1, 'reference@company.test', 'Test Person', 'x')", [PERSON]);

    const platformDb = require("../../src/services/platform/db");
    platformPool = platformDb.getPool();
    platformClient = await begun(platformPool);
    jest.spyOn(platformDb, "query").mockImplementation((sql, params) => platformClient.query(sql, params));
    jest.spyOn(platformDb, "getPool").mockReturnValue({ query: (s, p) => platformClient.query(s, p), connect: async () => ({ query: (s, p) => platformClient.query(s, p), release: () => undefined }) });

    routes = require("../../src/modules/vault/reference/reference.routes");
    service = require("../../src/modules/vault/reference/reference.service");
    platform = require("../../src/modules/vault/reference/reference.platform");
    search = require("../../src/modules/vault/reference/reference.search");
    ({ own, included } = service);

    mockGrants.uploader = { "MOD-64": [{ can_read: true, can_create: true, can_update: true }] };
    mockGrants.approver = { "MOD-64": [{ can_read: true, can_create: true, can_update: true, can_approve: true }] };
    mockGrants.keeper = { "MOD-64": [{ can_read: true, can_create: true, can_update: true, can_delete: true }] };
    files.fr = await pdf([FRENCH.repeat(3), FRENCH.repeat(3)]);
    files.en = await pdf([ENGLISH.repeat(3), ENGLISH.repeat(3)]);
    files.both = await pdf([FRENCH.repeat(3), ENGLISH.repeat(3)]);
    const picture = await require("sharp")({ create: { width: 600, height: 840, channels: 3, background: "#ddd" } }).png().toBuffer();
    files.scan = await pdf([picture, picture]);
    files.mixed = await pdf([FRENCH.repeat(3), picture]);
    files.locked = await pdf([FRENCH.repeat(3)], { userPassword: "open" });
  }, 60000);

  afterAll(async () => {
    for (const c of [companyA, companyB, platformClient]) {
      if (!c) continue;
      await c.query("ROLLBACK;").catch(() => null);
      c.release();
    }
    if (pool) await pool.end();
    if (platformPool) await platformPool.end();
    await require("../../src/services/pdf-work").close();
    fs.rmSync(TMP, { recursive: true, force: true });
  });

  /** A signed-in person of a company: `role` is what they hold on the Library, none for most people. */
  function as(role, { company = companyA, slug = "acme", userId = PERSON, employeeId = null } = {}) {
    const a = express();
    a.use(express.json());
    a.use((req, _res, next) => {
      req.user = { user_id: userId, employee_id: employeeId, role_ids: role ? [role] : [], is_ceo: false };
      req.tenant = { slug, db_name: `tenant_${slug}` };
      req.env = "live";
      req.tenantDb = (fn) => fn(company);
      req.identityDb = (fn) => fn(company);
      next();
    });
    a.use("/reference", routes.router);
    a.use((err, _req, res, _next) => res.status(err.status || 500).json({ error: { code: err.code, message: err.message, fields: err.details } }));
    return request(a);
  }
  const staffApp = () => {
    const a = express();
    a.use(express.json());
    a.use((req, _res, next) => {
      req.platformUser = { platform_user_id: null, role: "PLATFORM_SUPPORT" };
      req.platformCaps = new Set(["reference.read", "reference.write"]);
      next();
    });
    a.use("/reference/own", routes.platformRouter);
    a.use((err, _req, res, _next) => res.status(err.status || 500).json({ error: { code: err.code, message: err.message } }));
    return request(a);
  };

  /** Read what the last upload queued, as the worker would. */
  async function readQueued(engine, db) {
    for (const q of mockQueued.splice(0)) if (q.name === "reference-words") await engine.readWords((fn) => fn(db), q.data.fileId);
  }

  async function upload(api, editionId, bytes, name = "Code.pdf") {
    const up = (await api.post(`/reference/own/editions/${editionId}/files`).send({ name, bytes: bytes.length }).expect(201)).body.data;
    for (let n = 1; n <= up.piece_count; n += 1) {
      await api.put(`/reference/own/uploads/${up.upload_id}/pieces/${n}`).set("Content-Type", "application/octet-stream")
        .send(bytes.subarray((n - 1) * up.piece_bytes, n * up.piece_bytes)).expect(200);
    }
    return api.post(`/reference/own/uploads/${up.upload_id}/finish`);
  }

  const SOURCE = { source_name: "Official Bulletin" };

  /** A company's document, published in the languages asked for. */
  async function published(api, title, langs = ["fr"], { db = companyA } = {}) {
    let doc = (await api.post("/reference/own").send({ title_en: title, topic: "customs", region: "CEMAC" }).expect(201)).body.data;
    for (const l of langs) doc = (await upload(api, doc.draft.edition_id, files[l])).body.data;
    await readQueued(own, db);
    for (const f of doc.draft.files) await api.patch(`/reference/own/files/${f.file_id}`).send(SOURCE).expect(200);
    return (await api.post(`/reference/own/editions/${doc.draft.edition_id}/publish`).expect(200)).body.data;
  }
  const titles = async (api) => (await api.get("/reference").expect(200)).body.data.documents.map((x) => x.title_en || x.title_fr);
  const found = async (term, company = companyA) => (await search.search(company, { term, limit: 20, context: await search.gate(null, { user_id: "x" }) })).map((r) => r.title);

  describe("who may do what", () => {
    it("lets someone with no Library right read a document and its file, and change nothing", async () => {
      const doc = await published(as("uploader"), "Port Safety Rules");
      const anyone = as(null);
      expect(await titles(anyone)).toContain("Port Safety Rules");
      const { file_id: fileId } = doc.edition.files[0];
      const got = await anyone.get(`/reference/own/files/${fileId}`).set("Range", "bytes=0-4").expect(206);
      expect(got.headers["content-type"]).toBe("application/pdf");
      expect(got.body.toString()).toBe("%PDF-");
      const saved = await anyone.get(`/reference/own/files/${fileId}?as=download`).expect(200);
      expect(saved.headers["content-disposition"]).toContain('attachment; filename="Port Safety Rules (FR).pdf"');

      const id = doc.document_id;
      const ed = doc.edition.edition_id;
      const refused = [
        anyone.post("/reference/own").send({ title_en: "Mine", topic: "customs", region: "CM" }),
        anyone.patch(`/reference/own/${id}`).send({ topic: "labour" }),
        anyone.delete(`/reference/own/${id}`),
        anyone.post(`/reference/own/${id}/unpublish`),
        anyone.post(`/reference/own/${id}/editions`),
        anyone.post(`/reference/own/editions/${ed}/publish`),
        anyone.post(`/reference/own/editions/${ed}/files`).send({ name: "x.pdf", bytes: 10 }),
        anyone.delete(`/reference/own/files/${fileId}`),
        anyone.get("/reference/own/removed"),
        anyone.post("/reference/own/from-document").send({ doc_id: id }),
      ];
      for (const r of refused) expect((await r).status).toBe(403);
      expect(await titles(anyone)).toContain("Port Safety Rules");
    });

    it("lets a person change what they added, and only an approver what a colleague added", async () => {
      const COLLEAGUE = "00000000-0000-4000-8000-0000000000bb";
      const mine = as("uploader");
      const colleague = as("uploader", { userId: COLLEAGUE });
      const approver = as("approver", { userId: COLLEAGUE });
      const doc = await published(mine, "Yard Rules");
      const id = doc.document_id;
      const fileId = doc.edition.files[0].file_id;
      const { edition_id: draft } = (await mine.post(`/reference/own/${id}/editions`).expect(201)).body.data.draft;
      const { upload_id: up } = (await mine.post(`/reference/own/editions/${draft}/files`).send({ name: "x.pdf", bytes: 10 }).expect(201)).body.data;
      const refused = [
        colleague.patch(`/reference/own/${id}`).send({ topic: "labour" }),
        colleague.post(`/reference/own/${id}/editions`),
        colleague.post(`/reference/own/${id}/unpublish`),
        colleague.delete(`/reference/own/${id}`),
        colleague.patch(`/reference/own/editions/${draft}`).send({ label: "2" }),
        colleague.delete(`/reference/own/editions/${draft}`),
        colleague.post(`/reference/own/editions/${draft}/publish`),
        colleague.post(`/reference/own/editions/${draft}/files`).send({ name: "x.pdf", bytes: 10 }),
        colleague.put(`/reference/own/uploads/${up}/pieces/1`).set("Content-Type", "application/octet-stream").send(Buffer.alloc(10)),
        colleague.post(`/reference/own/uploads/${up}/finish`),
        colleague.patch(`/reference/own/files/${fileId}`).send(SOURCE),
        colleague.delete(`/reference/own/files/${fileId}`),
        colleague.post(`/reference/own/files/${fileId}/read`),
        colleague.post(`/reference/own/files/${fileId}/scan`).send({ on: true }),
      ];
      for (const r of refused) {
        const res = await r;
        expect([res.req.path, res.status]).toEqual([res.req.path, 403]);
      }
      // The screen is told the same, on the shelf and on the document.
      const can = async (api) => (await api.get(`/reference/own/${id}`).expect(200)).body.data.can_change;
      expect([await can(mine), await can(colleague), await can(approver), await can(as(null))]).toEqual([true, false, true, false]);
      const listed = (await colleague.get("/reference").expect(200)).body.data.documents.find((one) => one.document_id === id);
      expect(listed.can_change).toBe(false);
      expect(listed).not.toHaveProperty("created_by");

      await colleague.post("/reference/own").send({ title_en: "The Colleague's Own", topic: "customs", region: "CM" }).expect(201);
      await approver.delete(`/reference/own/editions/${draft}`).expect(200);
      await approver.patch(`/reference/own/${id}`).send({ topic: "labour" }).expect(200);
      await approver.delete(`/reference/own/${id}`).expect(200);
      const inTrash = async (api) => (await api.get("/reference/own/removed").expect(200)).body.data.find((one) => one.document_id === id).can_change;
      expect([await inTrash(colleague), await inTrash(approver)]).toEqual([false, true]);
      expect((await colleague.post(`/reference/own/${id}/restore`)).status).toBe(403);
      await approver.post(`/reference/own/${id}/restore`).expect(200);
      await mine.delete(`/reference/own/${id}`).expect(200);
      expect((await mine.patch("/reference/own/00000000-0000-4000-8000-00000000dead").send({ topic: "labour" })).status).toBe(404);
    });

    it("opens a text at the page each person left, and finds the words on its pages", async () => {
      const api = as("uploader");
      const doc = await published(api, "Reading Guide", ["both"]);
      const { file_id: fileId } = doc.edition.files[0];
      const anyone = as(null);
      const at = `/reference/reading/own/${fileId}`;
      const first = (await anyone.get(at).expect(200)).body.data;
      expect(first.page).toBeNull();
      expect(first.chapters.map((ch) => [ch.title, ch.page])).toEqual([["Chapter 1", 1], ["Chapter 2", 2]]);
      await anyone.put(at).send({ page: 2 }).expect(200);
      await anyone.put(at).send({ page: 1 }).expect(200);
      await anyone.put(at).send({ page: 2 }).expect(200);
      expect((await anyone.get(at)).body.data.page).toBe(2);
      // Somebody else starts at the beginning.
      expect((await as(null, { userId: "00000000-0000-4000-8000-0000000000bb" }).get(at)).body.data.page).toBeNull();
      expect((await anyone.put(at).send({ page: 0 })).status).toBe(422);

      const look = async (q) => (await anyone.get(`/reference/own/files/${fileId}/find`).query({ q }).expect(200)).body.data.pages;
      expect(await look("DECLARATION en douane")).toEqual([{ page: 1, count: 3 }]);
      expect(await look("customs declaration")).toEqual([{ page: 2, count: 3 }]);
      expect(await look("aardvark")).toEqual([]);

      // Placed after the file, it shows where every page is (tests/unit/pdf-map.test.js opens one with it).
      const map = await anyone.get(`/reference/own/files/${fileId}/map`).buffer(true).expect(200);
      expect(map.headers["content-encoding"]).toBe("gzip");
      expect(map.body.toString("latin1")).toContain("startxref");

      // What a reader may not open, they may not search either.
      const draft = (await api.post(`/reference/own/${doc.document_id}/editions`).expect(201)).body.data.draft;
      const hidden = (await upload(api, draft.edition_id, files.fr)).body.data.draft.files[0].file_id;
      await readQueued(own, companyA);
      expect((await anyone.get(`/reference/own/files/${hidden}/find?q=declaration`)).status).toBe(404);
      expect((await anyone.get(`/reference/reading/own/${hidden}`)).status).toBe(404);
      expect((await anyone.get(`/reference/own/files/${hidden}/map`)).status).toBe(404);
      expect((await as(null, { company: companyB, slug: "other" }).get(`/reference/own/files/${fileId}/find?q=declaration`)).status).toBe(404);

      // Any other PDF of the Library: only the place is ours to keep.
      const paper = "/reference/reading/vault/00000000-0000-4000-8000-000000000009";
      await anyone.put(paper).send({ page: 7 }).expect(200);
      expect((await anyone.get(paper)).body.data).toEqual({ page: 7, highlights: [], chapters: null });
    });

    it("keeps each person's highlights to themselves", async () => {
      const api = as("uploader");
      const doc = await published(api, "Marked Guide");
      const { file_id: fileId } = doc.edition.files[0];
      const at = `/reference/reading/own/${fileId}`;
      const [me, other] = [as(null), as("keeper", { userId: "00000000-0000-4000-8000-0000000000bb" })];
      const id = (n) => `00000000-0000-4000-8000-0000000001${String(n).padStart(2, "0")}`;
      const mark = (n, over = {}) => ({ highlight_id: id(n), page: 1, colour: "green", words: "detailed declaration", areas: [[1, 1000, 2000, 3000, 120]], ...over });
      const mine = async (who = me) => (await who.get(at).expect(200)).body.data.highlights;

      const made = (await me.post(`${at}/highlights`).send(mark(1)).expect(201)).body.data;
      expect(made).toEqual(mark(1));
      // Sent twice by a bad line, it is one.
      await me.post(`${at}/highlights`).send(mark(1)).expect(201);
      expect(await mine()).toEqual([mark(1)]);

      // Nobody else sees it, changes it, removes it or takes its place, whatever their rights.
      expect(await mine(other)).toEqual([]);
      expect((await other.patch(`/reference/reading/highlights/${id(1)}`).send({ colour: "pink" })).status).toBe(404);
      await other.delete(`/reference/reading/highlights/${id(1)}`).expect(200);
      expect((await other.post(`${at}/highlights`).send(mark(1, { words: "Theirs", colour: "pink" }))).status).toBeGreaterThanOrEqual(400);
      await other.post(`${at}/highlights`).send(mark(2, { replaces: [id(1)] })).expect(201);
      expect(await mine()).toEqual([mark(1)]);

      await me.patch(`/reference/reading/highlights/${id(1)}`).send({ colour: "blue" }).expect(200);
      await me.post(`${at}/highlights`).send(mark(3, { replaces: [id(1)] })).expect(201);
      expect(await mine()).toEqual([mark(3)]);
      for (const bad of [mark(4, { colour: "red" }), mark(4, { areas: [] }), mark(4, { words: " " }), mark(4, { areas: [[1, 0, 0, 10001, 1]] })]) {
        expect((await me.post(`${at}/highlights`).send(bad)).status).toBe(422);
      }

      // Not on a text they may not open, and gone with a text deleted for good.
      expect((await me.post(`/reference/reading/own/${id(9)}/highlights`).send(mark(5))).status).toBe(404);
      await as("uploader").delete(`/reference/own/${doc.document_id}`).expect(200);
      await as("keeper").delete(`/reference/own/${doc.document_id}/forever`).expect(200);
      const left = await companyA.query("SELECT count(*)::int AS n FROM reading_highlight WHERE item_id = $1", [fileId]);
      expect(left.rows[0].n).toBe(0);
    });

    it("gives a company no way to write to the shared texts", async () => {
      const id = "00000000-0000-4000-8000-000000000001";
      for (const r of [as("keeper").patch(`/reference/included/${id}`).send({ topic: "labour" }), as("keeper").delete(`/reference/included/${id}`), as("keeper").post("/reference/included")]) {
        expect((await r).status).toBe(404);
      }
    });

    it("deletes for good only for Full on the Library, and only from the Trash", async () => {
      const doc = await published(as("uploader"), "Old Guide");
      expect((await as("keeper").delete(`/reference/own/${doc.document_id}/forever`)).status).toBe(404);
      await as("uploader").delete(`/reference/own/${doc.document_id}`).expect(200);
      expect((await as("uploader").delete(`/reference/own/${doc.document_id}/forever`)).status).toBe(403);
      await as("keeper").delete(`/reference/own/${doc.document_id}/forever`).expect(200);
      expect((await as("uploader").get("/reference/own/removed")).body.data.map((x) => x.title_en)).not.toContain("Old Guide");
    });
  });

  it("never shows a company another company's own documents", async () => {
    const mine = await published(as("uploader"), "Only For Acme");
    const other = as("keeper", { company: companyB, slug: "other" });
    expect(await titles(other)).not.toContain("Only For Acme");
    expect((await other.get(`/reference/own/${mine.document_id}`)).status).toBe(404);
    expect((await other.get(`/reference/own/files/${mine.edition.files[0].file_id}`)).status).toBe(404);
    expect((await other.delete(`/reference/own/${mine.document_id}`)).status).toBe(404);
    expect(await found("only for acme", companyB)).toEqual([]);
    expect(await found("only for acme")).toEqual(["Only For Acme"]);
  });

  describe("what is not on the shelf is not found", () => {
    const reader = () => as(null);

    it("a draft: listed for who may add documents, and for nobody else", async () => {
      const api = as("uploader");
      const doc = (await api.post("/reference/own").send({ title_fr: "Brouillon douanier", topic: "customs", region: "CM" }).expect(201)).body.data;
      const withFile = (await upload(api, doc.draft.edition_id, files.fr)).body.data;
      expect((await api.get("/reference")).body.data.documents.map((x) => x.title_fr)).toContain("Brouillon douanier");
      expect((await reader().get("/reference")).body.data.documents.map((x) => x.title_fr)).not.toContain("Brouillon douanier");
      expect((await reader().get(`/reference/own/${doc.document_id}`)).status).toBe(404);
      expect((await reader().get(`/reference/own/files/${withFile.draft.files[0].file_id}`)).status).toBe(404);
      expect(await found("brouillon")).toEqual([]);
    });

    it("an unpublished one leaves every reader at once, and comes back when published again", async () => {
      const api = as("uploader");
      const doc = await published(api, "Seal Rules");
      await api.post(`/reference/own/${doc.document_id}/unpublish`).expect(200);
      expect(await titles(reader())).not.toContain("Seal Rules");
      expect(await found("seal rules")).toEqual([]);
      expect((await reader().get(`/reference/own/files/${doc.edition.files[0].file_id}`)).status).toBe(404);
      await api.post(`/reference/own/editions/${doc.edition.edition_id}/publish`).expect(200);
      expect(await titles(reader())).toContain("Seal Rules");
    });

    it("a replaced edition: kept under Earlier Editions, never the text itself", async () => {
      const api = as("uploader");
      const doc = await published(api, "Tariff");
      await api.patch(`/reference/own/editions/${doc.edition.edition_id}`).send({ label: "2019" }).expect(200);
      const next = (await api.post(`/reference/own/${doc.document_id}/editions`).expect(201)).body.data.draft;
      await api.patch(`/reference/own/editions/${next.edition_id}`).send({ label: "2026", text_date: "2026-01-12" }).expect(200);
      const up = (await upload(api, next.edition_id, files.en)).body.data;
      await readQueued(own, companyA);
      // Until it is published, everyone still reads the old one.
      expect((await reader().get(`/reference/own/${doc.document_id}`)).body.data).toMatchObject({ edition: { label: "2019" }, draft: null, earlier: [] });
      await api.patch(`/reference/own/files/${up.draft.files[0].file_id}`).send(SOURCE).expect(200);
      await api.post(`/reference/own/editions/${next.edition_id}/publish`).expect(200);
      const now = (await reader().get(`/reference/own/${doc.document_id}`)).body.data;
      expect(now).toMatchObject({ edition: { label: "2026", text_date: "2026-01-12" }, earlier: [{ label: "2019", state: "replaced" }] });
      expect((await titles(reader())).filter((x) => x === "Tariff")).toHaveLength(1);
      expect(await found("tariff 2019")).toEqual([]);
      expect(await found("tariff 2026")).toEqual(["Tariff"]);
      // A note written on the old edition can still open its page.
      await reader().get(`/reference/own/files/${doc.edition.files[0].file_id}`).expect(200);
      expect((await api.post(`/reference/own/editions/${doc.edition.edition_id}/publish`)).body.error.code).toBe("REFERENCE_REPLACED");
    });

    it("a removed one waits in the Trash, and comes back whole", async () => {
      const api = as("uploader");
      const doc = await published(api, "Gate Pass Guide");
      await api.delete(`/reference/own/${doc.document_id}`).expect(200);
      expect(await titles(api)).not.toContain("Gate Pass Guide");
      expect(await found("gate pass")).toEqual([]);
      expect((await reader().get(`/reference/own/files/${doc.edition.files[0].file_id}`)).status).toBe(404);
      const [inTrash] = (await api.get("/reference/own/removed")).body.data.filter((x) => x.title_en === "Gate Pass Guide");
      expect(inTrash).toMatchObject({ days_left: 30, removed_by_name: "Test Person" });
      await api.post(`/reference/own/${doc.document_id}/restore`).expect(200);
      expect(await titles(reader())).toContain("Gate Pass Guide");
    });

    it("goes for good after 30 days", async () => {
      const doc = await published(as("uploader"), "Forgotten");
      await as("uploader").delete(`/reference/own/${doc.document_id}`).expect(200);
      await companyA.query("UPDATE reference_document SET removed_at = now() - interval '31 days' WHERE document_id = $1", [doc.document_id]);
      const { rows } = await companyA.query("SELECT storage_key FROM reference_file WHERE file_id = $1", [doc.edition.files[0].file_id]);
      expect(rows[0].storage_key).toMatch(/^tenant_acme\/reference\//);
      expect(fs.existsSync(path.join(TMP, rows[0].storage_key))).toBe(true);
      expect(await service.tidy(companyA, {})).toMatchObject({ reference_deleted: 1 });
      expect(fs.existsSync(path.join(TMP, rows[0].storage_key))).toBe(false);
    });
  });

  describe("a file that does not say where it comes from", () => {
    it("is refused at Publish, and by the table itself", async () => {
      const api = as("uploader");
      const doc = (await api.post("/reference/own").send({ title_en: "No Source", topic: "other", region: "INTL" }).expect(201)).body.data;
      const up = (await upload(api, doc.draft.edition_id, files.fr)).body.data;
      await readQueued(own, companyA);
      const no = await api.post(`/reference/own/editions/${doc.draft.edition_id}/publish`).expect(422);
      expect(no.body.error).toMatchObject({ code: "REFERENCE_NOT_READY", message: expect.stringContaining("where each file comes from") });
      await companyA.query("SAVEPOINT t");
      await expect(companyA.query("UPDATE reference_file SET live = true WHERE file_id = $1", [up.draft.files[0].file_id])).rejects.toMatchObject({ code: "23514" });
      await companyA.query("ROLLBACK TO SAVEPOINT t");
    });

    it("cannot lose its source once people read it", async () => {
      const doc = await published(as("uploader"), "Keeps Its Source");
      const no = await as("uploader").patch(`/reference/own/files/${doc.edition.files[0].file_id}`).send({ source_name: "" });
      expect(no.status).toBe(422);
    });
  });

  describe("French and English", () => {
    const shared = require("@praxis/shared").reference;

    it("reads each file's language in its own words, and gives each reader theirs", async () => {
      const doc = await published(as("uploader"), "Two Languages", ["fr", "en"]);
      expect(doc.edition.files.map((f) => f.language).sort()).toEqual(["en", "fr"]);
      const got = (await as(null).get(`/reference/own/${doc.document_id}`)).body.data.edition.files;
      expect(shared.languagesOf(got)).toEqual(["fr", "en"]);
      expect(shared.fileFor(got, "fr").language).toBe("fr");
      expect(shared.fileFor(got, "en").language).toBe("en");
    });

    it("knows a file in both languages, keeps each page's own, and its chapters", async () => {
      const doc = await published(as("uploader"), "Bilingual Bulletin", ["both"]);
      const [f] = doc.edition.files;
      expect(f).toMatchObject({ language: "both", language_found: "both", pages: 2, words_state: "ready" });
      const { rows } = await companyA.query("SELECT page, language, words FROM reference_page WHERE file_id = $1 ORDER BY page", [f.file_id]);
      expect(rows.map((r) => [r.page, r.language])).toEqual([[1, "fr"], [2, "en"]]);
      expect(rows[1].words).toContain("customs declaration");
      const { rows: [{ chapters }] } = await companyA.query("SELECT chapters FROM reference_file WHERE file_id = $1", [f.file_id]);
      expect(chapters).toEqual([{ title: "Chapter 1", page: 1, depth: 0 }, { title: "Chapter 2", page: 2, depth: 0 }]);
    });

    describe("the chapters of a text whose PDF lists none", () => {
      const law = (n) => `CHAPITRE ${["I", "II", "III"][n]}\nTITRE NUMÉRO ${["UN", "DEUX", "TROIS"][n]}\n${FRENCH.repeat(3)}`;
      const LISTED = ["CHAPITRE I. TITRE NUMÉRO UN", "CHAPITRE II. TITRE NUMÉRO DEUX", "CHAPITRE III. TITRE NUMÉRO TROIS"].map((title, i) => ({ title, page: i + 1, depth: 0, at: 0 }));
      const kept = async (id) => (await companyA.query("SELECT headings, headings_v AS v FROM reference_file WHERE file_id = $1", [id])).rows[0];
      const shown = async (id) => (await as(null).get(`/reference/reading/own/${id}`).expect(200)).body.data.chapters;

      async function shelved(title, bytes, read = async () => {}) {
        const api = as("uploader");
        let doc = (await api.post("/reference/own").send({ title_en: title, topic: "customs", region: "CM" }).expect(201)).body.data;
        doc = (await upload(api, doc.draft.edition_id, bytes)).body.data;
        await readQueued(own, companyA);
        const { file_id: id } = doc.draft.files[0];
        await read(id);
        await api.patch(`/reference/own/files/${id}`).send({ ...SOURCE, language: "fr" }).expect(200);
        await api.post(`/reference/own/editions/${doc.draft.edition_id}/publish`).expect(200);
        return id;
      }

      it("are the headings printed in it, for everyone who reads", async () => {
        const id = await shelved("Printed Headings", await pdf([law(0), law(1), law(2)], { listed: false }));
        expect(await shown(id)).toEqual(LISTED);
      });

      it("come by themselves to a text read before this release, with nothing uploaded again", async () => {
        const id = await shelved("Read Before", await pdf([law(0), law(1), law(2)], { listed: false }));
        await companyA.query("UPDATE reference_file SET headings = '[]', headings_v = 0 WHERE file_id = $1", [id]);
        expect(await shown(id)).toEqual([]);
        await own.tidy(companyA);
        expect(await shown(id)).toEqual(LISTED);
        expect(mockQueued).toEqual([]);
      });

      it("come to a scan once its pages are read", async () => {
        const picture = await require("sharp")({ create: { width: 600, height: 840, channels: 3, background: "#ddd" } }).png().toBuffer();
        const id = await shelved("Scanned Law", await pdf([picture, picture, picture], { listed: false }), async (file) => {
          mockPage.mockReset().mockImplementation(async ({ n }) => ({ ...seen("x"), words: law(n - 1).trim().split("\n").flatMap((l, line) => l.trim().split(" ").map((text, i) => ({ text, x: i * 10, y: line * 30, w: 9, h: 20, line, para: "1", sure: 95 }))) }));
          await own.tidy(companyA);
          expect((await kept(file)).v).toBe(0); // still being read: not looked at half way
          await own.readScan((fn) => fn(companyA), file, { ask: async () => null, done: async () => {}, stopping: () => false });
        });
        expect(await shown(id)).toEqual(LISTED);
      });

      it("are the PDF's own when it lists them, and none when what is printed cannot be trusted", async () => {
        const listed = await shelved("Own List", await pdf([law(0), law(1), law(2)]));
        expect((await shown(listed)).map((c) => c.title)).toEqual(["Chapter 1", "Chapter 2", "Chapter 3"]);
        const doubtful = await shelved("Doubtful List", await pdf([law(2), law(0), law(2)], { listed: false }));
        expect(await shown(doubtful)).toEqual([]);
        expect((await kept(doubtful)).v).toBeGreaterThan(0); // looked at once, and not again at each start
      });
    });

    it("keeps the language a person chose, and refuses two files in the same one", async () => {
      const api = as("uploader");
      let doc = (await api.post("/reference/own").send({ title_en: "Corrected", topic: "customs", region: "CM" }).expect(201)).body.data;
      doc = (await upload(api, doc.draft.edition_id, files.fr)).body.data;
      await api.patch(`/reference/own/files/${doc.draft.files[0].file_id}`).send({ language: "en", ...SOURCE }).expect(200);
      doc = (await upload(api, doc.draft.edition_id, files.en)).body.data;
      await readQueued(own, companyA);
      doc = (await api.get(`/reference/own/${doc.document_id}`)).body.data;
      expect(doc.draft.files.map((f) => [f.language, f.language_found])).toEqual([["en", "fr"], ["en", "en"]]);
      await api.patch(`/reference/own/files/${doc.draft.files[1].file_id}`).send(SOURCE).expect(200);
      expect((await api.post(`/reference/own/editions/${doc.draft.edition_id}/publish`)).body.error.code).toBe("REFERENCE_LANGUAGE_TWICE");
    });

    it("never publishes a file that asks for a password", async () => {
      const api = as("uploader");
      let doc = (await api.post("/reference/own").send({ title_en: "Locked Guide", topic: "customs", region: "CM" }).expect(201)).body.data;
      doc = (await upload(api, doc.draft.edition_id, files.locked)).body.data;
      await readQueued(own, companyA);
      doc = (await api.get(`/reference/own/${doc.document_id}`)).body.data;
      expect(doc.draft.files[0].words_state).toBe("locked");
      await api.patch(`/reference/own/files/${doc.draft.files[0].file_id}`).send({ language: "fr", source_name: "Our company" }).expect(200);
      const refused = await api.post(`/reference/own/editions/${doc.draft.edition_id}/publish`);
      expect(refused.status).toBe(409);
      expect(refused.body.error.code).toBe("REFERENCE_FILE_LOCKED");
    });

    it("reads the scans people already read before the drafts, and says how long from the last ones", async () => {
      const api = as("uploader");
      for (const [db, name] of [[companyA, "reference_file"], [platformClient, "platform.reference_file"]]) await db.query(`UPDATE ${name} SET scan_ms = NULL`);
      let doc = (await api.post("/reference/own").send({ title_en: "Waiting Gazette", topic: "customs", region: "CM" }).expect(201)).body.data;
      doc = (await upload(api, doc.draft.edition_id, files.scan)).body.data;
      await readQueued(own, companyA);
      const { file_id: id } = doc.draft.files[0];
      const left = async () => (await api.get(`/reference/own/${doc.document_id}`)).body.data[doc.edition ? "edition" : "draft"].files[0].scan.left_ms;
      expect(await left()).toBeNull(); // nothing was ever measured here
      const measured = (ms) => companyA.query("UPDATE reference_file SET scan_ms = $2, scan_page_at = now() WHERE file_id = (SELECT file_id FROM reference_file WHERE file_id <> $1 LIMIT 1)", [id, ms]);
      await measured(30000);
      expect(await left()).toBe(60000);

      const queued = async () => {
        mockQueued.length = 0;
        await api.post(`/reference/own/files/${id}/scan`).send({ on: false }).expect(200);
        await api.post(`/reference/own/files/${id}/scan`).send({ on: true }).expect(200);
        return mockQueued.map((q) => [q.name, q.options.jobId, q.options.priority]);
      };
      const job = `reference-scan-${id}-0`;
      expect(await queued()).toEqual([["reference-scan", job, 10]]);
      await api.patch(`/reference/own/files/${id}`).send({ language: "fr", ...SOURCE }).expect(200);
      doc = (await api.post(`/reference/own/editions/${doc.draft.edition_id}/publish`).expect(200)).body.data;
      expect(mockHurried).toEqual([[job, 0]]); // it was waiting as a draft
      expect(await queued()).toEqual([["reference-scan", job, undefined]]);
      expect(await own.readScan((fn) => fn(companyA), id, { ask: async () => null, done: async () => {}, stopping: () => true })).toMatchObject({ more: true, live: true });
      mockQueued.length = 0;
    });

    it("reads a scan page by page: it opens at once, and is searched when it is done", async () => {
      const api = as("uploader");
      let doc = (await api.post("/reference/own").send({ title_en: "Old Gazette", topic: "customs", region: "CM" }).expect(201)).body.data;
      doc = (await upload(api, doc.draft.edition_id, files.scan)).body.data;
      await readQueued(own, companyA);
      const id = doc.draft.files[0].file_id;
      const file = async () => (await api.get(`/reference/own/${doc.document_id}`)).body.data.draft.files[0];
      expect(await file()).toMatchObject({ words_state: "scan", scan: { state: "reading", total: 2, done: 0 } });
      const told = jest.spyOn(require("../../src/modules/notification/notification.service"), "notify").mockResolvedValue(undefined);
      const read = (stopping) => own.readScan((fn) => fn(companyA), id, { ask: async () => null, done: service.tellScanned, stopping });

      // The worker is stopped after the first page: that page is kept, and the time left is known.
      mockPage.mockImplementation(async () => seen(FRENCH.repeat(2)));
      let pages = 0;
      expect(await read(() => pages++ > 0)).toMatchObject({ more: true, from: 1 });
      expect(await file()).toMatchObject({ scan: { state: "reading", done: 1, left_ms: expect.any(Number) } });
      expect(told).not.toHaveBeenCalled();

      // Skip stops it, and it goes on from the second page when it is asked for again.
      await api.post(`/reference/own/files/${id}/scan`).send({ on: false }).expect(200);
      expect(await read()).toMatchObject({ more: false, read: 0 });
      expect((await file()).scan.state).toBe("skipped");
      mockQueued.length = 0;
      await api.post(`/reference/own/files/${id}/scan`).send({ on: true }).expect(200);
      expect(mockQueued.map((q) => q.name)).toEqual(["reference-scan"]);
      mockQueued.length = 0;
      mockPage.mockClear();
      mockPage.mockImplementation(async () => seen(ENGLISH.repeat(2), { bad: true }));
      await read();
      expect(mockPage.mock.calls.map(([job]) => job.n)).toEqual([2]);

      expect(await file()).toMatchObject({ words_state: "ready", language: "both", scan: { state: "ready", hard: 1 } });
      expect(told).toHaveBeenCalledTimes(1);
      expect(told.mock.calls[0]).toEqual(expect.arrayContaining([expect.objectContaining({ userId: PERSON, eventTypeKey: "reference.scan_ready" })]));
      told.mockRestore();

      await api.patch(`/reference/own/files/${id}`).send(SOURCE).expect(200);
      await api.post(`/reference/own/editions/${doc.draft.edition_id}/publish`).expect(200);
      const anyone = as(null);
      expect((await anyone.get(`/reference/own/files/${id}/find?q=declaration en douane`).expect(200)).body.data.pages).toEqual([{ page: 1, count: 2 }]);
      const { words } = (await anyone.get(`/reference/own/files/${id}/pages/1/words`).expect(200)).body.data;
      expect(words[1]).toEqual({ text: "déclarant", x: 10, y: 100, w: 9, h: 20, line: 0 });
      // Another company opens none of it, and someone with no Library right cannot start or stop it.
      expect((await as(null, { company: companyB, slug: "other" }).get(`/reference/own/files/${id}/pages/1/words`)).status).toBe(404);
      expect((await anyone.post(`/reference/own/files/${id}/scan`).send({ on: false })).status).toBe(403);
    });

    it("reads only the pages with no words of their own", async () => {
      const api = as("uploader");
      let doc = (await api.post("/reference/own").send({ title_en: "Half Scanned", topic: "customs", region: "CM" }).expect(201)).body.data;
      doc = (await upload(api, doc.draft.edition_id, files.mixed)).body.data;
      await readQueued(own, companyA);
      const id = doc.draft.files[0].file_id;
      doc = (await api.get(`/reference/own/${doc.document_id}`)).body.data;
      expect(doc.draft.files[0]).toMatchObject({ words_state: "ready", language: "fr", scan: { state: "reading", total: 1 } });
      mockPage.mockClear();
      mockPage.mockImplementation(async () => seen(FRENCH));
      await own.readScan((fn) => fn(companyA), id, { ask: async () => null, done: async () => undefined });
      expect(mockPage.mock.calls.map(([job]) => job.n)).toEqual([2]);
      expect((await api.get(`/reference/own/files/${id}/pages/1/words`).expect(200)).body.data.words).toBeNull();
    });

    it("says when the pages are pictures, and asks for the language until it is read", async () => {
      const api = as("uploader");
      let doc = (await api.post("/reference/own").send({ title_en: "Scanned", topic: "customs", region: "CM" }).expect(201)).body.data;
      doc = (await upload(api, doc.draft.edition_id, files.scan)).body.data;
      await readQueued(own, companyA);
      doc = (await api.get(`/reference/own/${doc.document_id}`)).body.data;
      expect(doc.draft.files[0]).toMatchObject({ words_state: "scan", pages: 2, language: null });
      expect(shared.missing(doc.draft)).toEqual(["language", "source"]);
    });
  });

  it("replaces a file on Publish, never before, and refuses what is not a PDF", async () => {
    const api = as("uploader");
    const doc = await published(api, "Corrected Print");
    const old = doc.edition.files[0].file_id;
    const up = (await upload(api, doc.edition.edition_id, files.fr, "Better.pdf")).body.data;
    await readQueued(own, companyA);
    const next = up.edition.files.find((f) => !f.live).file_id;
    expect((await as(null).get(`/reference/own/${doc.document_id}`)).body.data.edition.files.map((f) => f.file_id)).toEqual([old]);
    expect((await as(null).get(`/reference/own/files/${next}`)).status).toBe(404);
    await api.patch(`/reference/own/files/${next}`).send(SOURCE).expect(200);
    await api.post(`/reference/own/editions/${doc.edition.edition_id}/publish`).expect(200);
    expect((await as(null).get(`/reference/own/${doc.document_id}`)).body.data.edition.files.map((f) => f.file_id)).toEqual([next]);
    expect((await api.delete(`/reference/own/files/${next}`)).body.error.code).toBe("REFERENCE_LAST_FILE");
    const bad = await upload(api, doc.edition.edition_id, Buffer.from("just words, not a PDF"), "notes.pdf");
    expect(bad.body.error.code).toBe("REFERENCE_FILE_REFUSED");
  });

  describe("the shared texts", () => {
    it("ask for an edition, a date, a source and the right to share, then reach every company", async () => {
      const api = staffApp();
      let doc = (await api.post("/reference/own").send({ title_en: "Uniform Act Test", title_fr: "Acte uniforme test", topic: "accounting-tax", region: "OHADA" }).expect(201)).body.data;
      doc = (await upload(api, doc.draft.edition_id, files.fr)).body.data;
      await readQueued(included, platformClient);
      const fileId = doc.draft.files[0].file_id;
      const shelf = (await api.get("/reference/own")).body.data;
      expect(shelf.documents.find((x) => x.document_id === doc.document_id).missing).toEqual(["label", "text_date", "source", "right"]);
      expect(shelf.topics).toContainEqual({ key: "customs", name: "Customs" });
      expect(shelf.regions).toEqual(expect.arrayContaining([expect.objectContaining({ code: "OHADA" }), expect.objectContaining({ code: "CM", name: "Cameroon" })]));
      expect((await api.post(`/reference/own/editions/${doc.draft.edition_id}/publish`)).body.error.code).toBe("REFERENCE_NOT_READY");
      await api.patch(`/reference/own/editions/${doc.draft.edition_id}`).send({ label: "2017", text_date: "2017-01-26" }).expect(200);
      await api.patch(`/reference/own/files/${fileId}`).send({ ...SOURCE, right_to_share: "official", source_url: "https://www.ohada.org/" }).expect(200);
      for (const c of [as(null), as(null, { company: companyB, slug: "other" })]) expect(await titles(c)).not.toContain("Uniform Act Test");

      await api.post(`/reference/own/editions/${doc.draft.edition_id}/publish`).expect(200);
      for (const company of [companyA, companyB]) {
        const reader = as(null, { company, slug: "x" });
        const mine = (await reader.get("/reference")).body.data.documents.find((x) => x.title_en === "Uniform Act Test");
        expect(mine).toMatchObject({ scope: "included", topic: "accounting-tax", draft: null });
        await reader.get(`/reference/included/files/${fileId}`).expect(200);
        expect(await found("acte uniforme", company)).toEqual(["Uniform Act Test"]);
      }
      const { rows } = await platformClient.query("SELECT storage_key FROM platform.reference_file WHERE file_id = $1", [fileId]);
      expect(rows[0].storage_key).toMatch(/^reference-library\//);

      expect((await api.delete(`/reference/own/${doc.document_id}`)).body.error.code).toBe("REFERENCE_PUBLISHED");
      await api.post(`/reference/own/${doc.document_id}/unpublish`).expect(200);
      expect(await titles(as(null))).not.toContain("Uniform Act Test");
      expect((await as(null).get(`/reference/included/files/${fileId}`)).status).toBe(404);
      await api.delete(`/reference/own/${doc.document_id}`).expect(200);
      expect((await platform.list()).documents).not.toContainEqual(expect.objectContaining({ title_en: "Uniform Act Test" }));
    });

    it("leaves a company its own when they cannot be read", async () => {
      const spy = jest.spyOn(included, "list").mockRejectedValueOnce(new Error("platform away"));
      const { data } = (await as(null).get("/reference").expect(200)).body;
      expect(data.incomplete).toBe(true);
      expect(data.documents.length).toBeGreaterThan(0);
      spy.mockRestore();
    });
  });

  describe("Praxis AI finds the page", () => {
    const api = () => as("uploader");
    const ask = async (question, { who = as(null), ...rest } = {}) => (await who.post("/reference/ask").send({ question, ...rest }).expect(200)).body.data.pages;
    const memory = (on, c = companyA) => c.query(
      "INSERT INTO feature_state (feature_key, state) VALUES ('ai.vectorization', $1) ON CONFLICT (feature_key) DO UPDATE SET state = EXCLUDED.state", [on ? "on" : "off"]);
    const learn = () => service.learnOwn((fn) => fn(companyA), {});
    const kept = async (fileId) => (await companyA.query("SELECT count(*)::int AS n, count(embedding)::int AS learnt FROM reference_passage WHERE file_id = $1", [fileId])).rows[0];
    const LEAVE = "Article 84. Toute femme enceinte a droit à un congé de maternité de quatorze (14) semaines, et les droits de la salariée sont ceux de la loi.";
    let doc;

    beforeAll(async () => {
      const essai = "Article 28. Le contrat est passé à l'essai par écrit, et la durée de cette période est fixée par les parties dans le contrat.";
      const trial = "Section 28. The contract may begin with a trial period, and the length of that period is set by the parties in the contract.";
      const leave = "Section 84. The mother is entitled to maternity leave of fourteen (14) weeks, and the rights of the worker are those of the law.";
      files.labourFr = await pdf([essai, LEAVE]);
      files.labourEn = await pdf([trial, "This page of the law is about the inspection of the places of work and of the tools that are in use there.", leave]);
      files.newFr = await pdf(["Article 1. Le présent code est celui de la nouvelle édition et il est applicable dans les entreprises.", "Article 84. Toute femme enceinte a droit à un congé de maternité de seize (16) semaines, et les droits de la salariée sont ceux de la loi."]);
      await memory(true);
      doc = await published(api(), "Labour Code", ["labourFr", "labourEn"]);
      await learn();
    });
    beforeEach(() => Object.assign(mockAi, { away: false, off: false, budget: false, texts: [] }));

    it("opens the right page in the language of the question, with the sentence as it is written there", async () => {
      const [fr] = await ask("Quelle est la durée du congé de maternité ?");
      expect(fr).toMatchObject({ scope: "own", title_en: "Labour Code", language: "fr", page: 2, chapter: "Chapter 2", sentence: LEAVE });
      expect(fr.link).toBe(`/library/learning?focus=${doc.document_id}&read=${fr.file_id}&page=2`);
      expect(fr.shown).toContain(`${fr.link}&find=Article%2084.`);
      const [en] = await ask("How long is maternity leave?");
      expect(en).toMatchObject({ language: "en", page: 3, sentence: expect.stringContaining("fourteen (14) weeks") });
      expect((await ask("article 28 of the labour code"))[0]).toMatchObject({ page: 1, language: "en", sentence: expect.stringMatching(/^Section 28\./) });
      expect(await ask("Que mange-t-on à midi aujourd'hui ?")).toEqual([]);
      expect((await as(null).post("/reference/ask").send({ question: "x" })).status).toBe(422);
    });

    it("names the chapter the sentence stands in, never the next one printed further down its page", async () => {
      files.headedFr = await pdf(["TITRE I\nDU TRAVAIL\nLe présent code est applicable dans les entreprises.", `TITRE II\nDES CONGÉS\n${LEAVE}\nTITRE III\nDES SALAIRES\nLe salaire est payé au travailleur dans les délais fixés.`], { listed: false });
      const { edition, document_id: id } = await published(api(), "Headed Code", ["headedFr"]);
      // Somebody else: a person asks twenty questions a minute, and these tests ask that many.
      const who = as(null, { userId: "00000000-0000-4000-8000-0000000000bb" });
      const [answer] = await ask("congé de maternité", { who, within: edition.files[0].file_id });
      expect(answer).toMatchObject({ page: 2, sentence: LEAVE, chapter: "TITRE II. DES CONGÉS" });
      await api().delete(`/reference/own/${id}`).expect(200);
    });

    it("finds what a law writes in full for the four letters people ask in, in the chapter called by that name", async () => {
      files.companiesFr = await pdf([
        "TITRE I\nDES LIENS ENTRE LES SOCIÉTÉS\nArticle 177. Une société à responsabilité limitée ne peut posséder plus de dix pour cent (10 %) du capital d'une autre.",
        "TITRE II\nSOCIÉTÉ À RESPONSABILITÉ LIMITÉE\nArticle 311. Le capital social doit être d'un million (1.000.000) de francs au moins.",
        "TITRE III\nDISPOSITIONS FINALES\nArticle 900. Le présent acte entre en vigueur le jour de sa publication.",
      ], { listed: false });
      const { document_id: id } = await published(api(), "Companies Act", ["companiesFr"]);
      const who = as(null, { userId: "00000000-0000-4000-8000-0000000000bb" });
      for (const q of ["Capital minimum d'une SARL", "capital minimum de la société à responsabilité limitée ?"]) {
        expect((await ask(q, { who }))[0]).toMatchObject({ document_id: id, page: 2, chapter: "TITRE II. SOCIÉTÉ À RESPONSABILITÉ LIMITÉE", sentence: "Article 311. Le capital social doit être d'un million (1.000.000) de francs au moins." });
      }
      await api().delete(`/reference/own/${id}`).expect(200);
    });

    it("answers from a text that exists in one language only, whatever the question is written in", async () => {
      await published(api(), "Trial Decree", ["labourFr"]);
      await api().post(`/reference/own/${doc.document_id}/unpublish`).expect(200);
      await learn();
      expect((await ask("How long is maternity leave?"))[0]).toMatchObject({ title_en: "Trial Decree", language: "fr", page: 2, sentence: LEAVE });
      await api().post(`/reference/own/editions/${doc.edition.edition_id}/publish`).expect(200);
    });

    it("asks each law in its own language, so one that exists in French only answers a question in English", async () => {
      const { findInLearning } = require("../../src/modules/vault/reference/reference.ai");
      files.regimesFr = await pdf(["Article 221. La durée de l'admission temporaire des marchandises est fixée à un (1) an par le bureau des douanes, et elles sont réexportées dans les délais."]);
      files.regimesEn = await pdf(["Standard 12. The customs shall fix in each case the time limit for the goods in temporary admission, and the rights of the owner are those of the law."]);
      files.ratesFr = await pdf(["Article 142. Le taux de la taxe sur la valeur ajoutée est fixé à dix-sept pour cent (17 %) par la loi, et il est le même dans les régions."]);
      files.ratesEn = await pdf(["This first page of the law is about the offices of the tax service and the hours that they keep.", "Section 142. The rate of the value added tax shall be fixed at seventeen per cent (17 %) by the law, and it is the same in the regions."]);
      const code = await published(api(), "Regimes Code", ["regimesFr"]);
      const convention = await published(api(), "Regimes Convention", ["regimesEn"]);
      const rates = await published(api(), "Rates Code", ["ratesFr", "ratesEn"]);
      const asked = async (question, other_language) => findInLearning(companyA, { question, other_language }, { user_id: PERSON });
      const docsOf = (out) => out.pages.map((p) => p.document.split(",")[0]);
      const [EN, FR] = ["How long can goods stay in temporary admission?", "Combien de temps les marchandises peuvent-elles rester en admission temporaire ?"];
      const rateEn = "What is the rate of value added tax?";
      const rateFr = "Quel est le taux de la taxe sur la valeur ajoutée ?";
      try {
        // By words alone, then with the meanings too.
        for (const away of [true, false]) {
          mockAi.away = away;
          expect(docsOf(await asked(EN))).toEqual(["Regimes Convention"]);
          for (const both of [[EN, FR], [FR, EN]]) expect(docsOf(await asked(...both))).toContain("Regimes Code");
          expect((await asked(EN, FR)).pages[0]).toMatchObject({ document: expect.stringContaining("Regimes Code"), page: 1, sentence: expect.stringMatching(/^Article 221\..+un \(1\) an/) });

          // A law that can be read in the language of the question is given in it.
          const english = await asked(rateEn, rateFr);
          expect(english.pages).toEqual([expect.objectContaining({ document: expect.stringContaining("Rates Code"), page: 2, sentence: expect.stringMatching(/^Section 142\./) })]);
          expect((await asked(rateFr, rateEn)).pages).toEqual([expect.objectContaining({ page: 1, sentence: expect.stringMatching(/^Article 142\./) })]);
          // None of these is a scan, and the assistant is not told of one.
          expect(english.how_to_answer).not.toMatch(/scan|hard to read/);

          expect((await asked("What is for lunch today?", "Que mange-t-on à midi aujourd'hui ?")).pages).toEqual([]);
          // Said twice in one language, it is asked once, of every text.
          expect(docsOf(await asked(EN, "How long may goods remain in temporary admission?"))).toEqual(["Regimes Convention"]);
        }
      } finally {
        for (const { document_id: id } of [code, convention, rates]) await api().delete(`/reference/own/${id}`).expect(200);
      }
    });

    it("asks a document in the other language only when it has no edition in the reader's", async () => {
      const { findPages } = require("../../src/modules/vault/reference/reference.find");
      // The English edition of the first says it nowhere; the second has no English edition.
      files.silentEn = await pdf(["This page of the law is about the inspection of the places of work and of the tools that are in use there."]);
      const two = await published(api(), "Two Editions", ["labourFr", "silentEn"]);
      const one = await published(api(), "One Edition", ["labourFr"]);
      await learn();
      const of = async (what) => {
        const pages = await findPages((fn) => fn(companyA), what);
        return pages.filter((p) => [two.document_id, one.document_id].includes(p.document_id)).map((p) => p.title_en);
      };
      // The others on the shelf that say the same.
      const { rows: others } = await companyA.query("SELECT file_id FROM reference_file JOIN reference_edition USING (edition_id) WHERE live AND document_id <> ALL ($1)", [[two.document_id, one.document_id]]);
      const shown = (live) => companyA.query("UPDATE reference_file SET live = $2 WHERE file_id = ANY ($1)", [others.map((r) => r.file_id), live]);
      await shown(false);
      try {
        const [question, other] = ["Is there maternity leave for the worker?", "Y a-t-il un congé de maternité pour la salariée ?"];
        expect(await of({ question, other })).toEqual(["One Edition"]);
        expect(await of({ question: other, other: question })).toHaveLength(1);
        // In one language only its meaning finds it, and the document with an English edition comes after.
        expect(await of({ question })).toEqual(["One Edition"]);
        await api().post(`/reference/own/${one.document_id}/unpublish`).expect(200);
        expect(await of({ question, other })).toEqual([]);
        expect(await of({ question })).toEqual(["Two Editions"]);
      } finally {
        await shown(true);
        for (const { document_id: id } of [two, one]) await api().delete(`/reference/own/${id}`).expect(200);
      }
    });

    it("answers from the text being read first", async () => {
      const other = await published(api(), "Reading This One", ["labourFr"]);
      await learn();
      const { file_id: within } = other.edition.files[0];
      expect((await ask("Quelle est la durée du congé de maternité ?", { within })).map((p) => p.document_id)).toEqual([other.document_id]);
      // It has nothing on it: the others are asked.
      await companyA.query("DELETE FROM reference_passage WHERE file_id = $1", [within]);
      expect((await ask("Quelle est la durée du congé de maternité ?", { within })).map((p) => p.document_id)).not.toContain(other.document_id);
    });

    it("never finds a draft, a replaced edition, a document taken off the shelf or another company's", async () => {
      const q = "Quelle est la durée du congé de maternité ?";
      const mine = await published(api(), "Only Here", ["labourFr"]);
      await learn();
      const pagesOf = async (options) => (await ask(q, options)).filter((p) => p.title_en === "Only Here");
      const { file_id: old } = mine.edition.files[0];
      const inside = { within: old };
      expect(await pagesOf(inside)).toHaveLength(1);
      expect(await ask(q, { who: as(null, { company: companyB, slug: "other" }) })).toEqual([]);

      // The next edition is learnt while nobody is shown it...
      const draft = (await api().post(`/reference/own/${mine.document_id}/editions`).expect(201)).body.data.draft;
      const next = (await upload(api(), draft.edition_id, files.newFr)).body.data.draft.files[0].file_id;
      await readQueued(own, companyA);
      await learn();
      expect(await kept(next)).toEqual({ n: 2, learnt: 2 });
      expect((await pagesOf(inside))[0].sentence).toContain("quatorze (14)");
      // ...and takes the place of the one before in one step.
      await api().patch(`/reference/own/files/${next}`).send(SOURCE).expect(200);
      await api().post(`/reference/own/editions/${draft.edition_id}/publish`).expect(200);
      expect((await pagesOf({ within: next })).map((p) => [p.file_id, p.sentence])).toEqual([[next, expect.stringContaining("seize (16)")]]);
      expect(await kept(old)).toEqual({ n: 0, learnt: 0 });
      await service.tidy(companyA, { tenantMeta: { slug: "acme" }, env: "live" });
      expect(await kept(old)).toEqual({ n: 0, learnt: 0 });

      await api().post(`/reference/own/${mine.document_id}/unpublish`).expect(200);
      expect(await pagesOf()).toEqual([]);
      await api().post(`/reference/own/editions/${draft.edition_id}/publish`).expect(200);
      expect(await pagesOf({ within: next })).toHaveLength(1);
      await api().delete(`/reference/own/${mine.document_id}`).expect(200);
      expect(await pagesOf()).toEqual([]);
    });

    it("sends nothing of a company that keeps no AI memory, and still finds its texts by their words", async () => {
      await memory(false);
      const quiet = await published(api(), "Quiet Code", ["labourFr"]);
      expect(await learn()).toEqual({ skipped: "ai.vectorization off" });
      expect(await kept(quiet.edition.files[0].file_id)).toEqual({ n: 2, learnt: 0 });
      expect(mockAi.texts).toEqual([]);
      const within = quiet.edition.files[0].file_id;
      expect((await ask("congé de maternité", { within }))[0]).toMatchObject({ page: 2, sentence: LEAVE });
      // What it learnt before is not read either: only the question itself was sent.
      expect((await ask("How long is maternity leave?", { within })).filter((p) => p.language === "fr")).toEqual([]);
      await memory(true);
    });

    it("answers by words while the vendor is away, and learns when it is back", async () => {
      mockAi.away = true;
      const late = await published(api(), "Late Code", ["labourFr"]);
      expect(await learn()).toEqual({ cut: 0, learnt: 0, waiting: true });
      const within = late.edition.files[0].file_id;
      expect((await ask("congé de maternité", { within }))[0]).toMatchObject({ page: 2 });
      mockAi.away = false;
      expect((await learn()).learnt).toBe(4); // and the two pages of the quiet one
      expect(mockAi.texts).toContainEqual(expect.stringMatching(/^Late Code\nArticle 28\./));
      expect(await learn()).toEqual({ cut: 0, learnt: 0 });
    });

    it("cuts a file once when two jobs come for it together", async () => {
      // Two connections that see each other's work: what is written here is taken away at the end.
      const { Pool } = require("pg");
      const two = new Pool({ connectionString: process.env.DATABASE_URL, max: 2 });
      const { cutWaiting } = require("../../src/modules/vault/reference/reference.learn");
      const tx = async (db, fn) => {
        await db.query("BEGIN");
        try {
          const out = await fn(db);
          await db.query("COMMIT");
          return out;
        } catch (err) {
          await db.query("ROLLBACK");
          throw err;
        }
      };
      const { repo } = own;
      let documentId;
      try {
        documentId = await repo.createDocument(two, { title_en: "Two Jobs", topic: "customs", region: "CEMAC" });
        const editionId = await repo.createEdition(two, documentId, { label: "2026" });
        const fileId = await repo.createFile(two, { editionId, name: "a.pdf", key: "none", bytes: 1 });
        await repo.saveWords(two, fileId, { state: "ready", language: "fr", pages: 1, words: [{ page: 1, language: "fr", words: FRENCH.repeat(6) }] });
        // Neither writes before the other has read, or shows that it waits.
        let here = 0;
        let both;
        const together = new Promise((r) => { both = r; });
        const slow = { ...repo, uncut: async () => [fileId], pages: async (...of) => {
          const read = await repo.pages(...of);
          here += 1;
          if (here === 2) both();
          await Promise.race([together, new Promise((r) => setTimeout(r, 500))]);
          return read;
        } };
        const lend = async (fn) => {
          const c = await two.connect();
          try { return await fn(c); } finally { c.release(); }
        };
        await Promise.all([cutWaiting(lend, slow, tx), cutWaiting(lend, slow, tx)]);
        expect(here).toBe(1);
        const { rows } = await two.query("SELECT count(*)::int AS n FROM reference_passage WHERE file_id = $1", [fileId]);
        expect(rows[0].n).toBeGreaterThan(0);
      } finally {
        if (documentId) await two.query("DELETE FROM reference_document WHERE document_id = $1", [documentId]);
        await two.end();
      }
    });

    it("is not made to forget by a deploy, and learns again what an earlier release read", async () => {
      const staff = staffApp();
      let shared = (await staff.post("/reference/own").send({ title_en: "Everyone's Labour Act", topic: "labour", region: "OHADA" }).expect(201)).body.data;
      shared = (await upload(staff, shared.draft.edition_id, files.labourEn)).body.data;
      await readQueued(included, platformClient);
      await staff.patch(`/reference/own/editions/${shared.draft.edition_id}`).send({ label: "2020", text_date: "2020-01-01" }).expect(200);
      const { file_id: within } = shared.draft.files[0];
      await staff.patch(`/reference/own/files/${within}`).send({ ...SOURCE, right_to_share: "official" }).expect(200);
      await staff.post(`/reference/own/editions/${shared.draft.edition_id}/publish`).expect(200);
      await included.learn((fn) => fn(platformClient));
      const seenBy = async () => (await ask("How long is maternity leave?", { within, who: as(null, { company: companyB, slug: "other" }) })).map((p) => [p.scope, p.page]);
      expect(await seenBy()).toEqual([["included", 3]]);

      // What scripts/ai/reindex.js does at each deploy: keep the texts of the release, remove every other source.
      await require("../../src/services/ai/ingest.service").ingestGlobal([{ kind: "doc", ref: "doc/ONLY.md", title: "Only", content: "The only text of this release." }], { prune: true });
      expect(await seenBy()).toEqual([["included", 3]]);

      await platformClient.query("DELETE FROM platform.reference_passage WHERE file_id = $1", [within]);
      await platformClient.query("UPDATE platform.reference_file SET passages_v = 0 WHERE file_id = $1", [within]);
      expect(await seenBy()).toEqual([]);
      expect(await included.learn((fn) => fn(platformClient))).toMatchObject({ cut: expect.any(Number), learnt: 3 });
      expect(await seenBy()).toEqual([["included", 3]]);
    });

    it("opens a page of a scan and quotes only what was read for sure", async () => {
      const who = as(null, { userId: "00000000-0000-4000-8000-0000000000bb" });
      const scanned = async (title, page) => {
        let paper = (await api().post("/reference/own").send({ title_en: title, topic: "customs", region: "CEMAC" }).expect(201)).body.data;
        paper = (await upload(api(), paper.draft.edition_id, files.scan)).body.data;
        await readQueued(own, companyA);
        const { file_id: id } = paper.draft.files[0];
        mockPage.mockReset().mockResolvedValue(page);
        await own.readScan((fn) => fn(companyA), id, { ask: async () => null, done: async () => {}, stopping: () => false });
        await api().patch(`/reference/own/files/${id}`).send({ ...SOURCE, language: "fr" }).expect(200);
        await api().post(`/reference/own/editions/${paper.draft.edition_id}/publish`).expect(200);
        return (await ask("congé de maternité", { who, within: id }))[0];
      };
      const RIGHT = "Toute femme enceinte a droit à un congé de maternité, et les droits de la salariée sont ceux de la loi.";
      expect(await scanned("Clean Scan", seen(`Article 84. ${RIGHT}`))).toMatchObject({ sentence: RIGHT, check_figures: false });
      // A figure read on a scan may be wrong and look right: the page is opened, and the person checks it there.
      expect(await scanned("A Figure", seen(LEAVE))).toMatchObject({ page: 1, sentence: null, check_figures: true });
      const one = seen(LEAVE);
      one.words.find((w) => w.text === "quatorze").sure = 20;
      expect(await scanned("One Doubt", one)).toMatchObject({ page: 1, sentence: null });
      expect(await scanned("Hard To Read", seen(LEAVE, { bad: true }))).toMatchObject({ page: 1, sentence: null, check_figures: false });
    });

    it("says when Praxis AI is off or its budget is used up", async () => {
      const asked = () => as(null, { slug: "budget" }).post("/reference/ask").send({ question: "congé de maternité" });
      mockAi.off = true;
      expect((await asked().expect(403)).body.error.code).toBe("AI_UNAVAILABLE");
      Object.assign(mockAi, { off: false, budget: true });
      expect((await asked().expect(403)).body.error.code).toBe("AI_BUDGET_USED_UP");
    });

    it("gives the assistant the page, the sentence and the rule not to explain", async () => {
      const { findInLearning } = require("../../src/modules/vault/reference/reference.ai");
      const { buildSources } = require("../../src/services/ai/answer-sources");
      const out = await findInLearning(companyA, { question: "Quelle est la durée du congé de maternité ?" }, { user_id: PERSON });
      expect(out.pages.find((p) => p.sentence)).toMatchObject({ sentence: LEAVE, link: expect.stringMatching(/^\/library\/learning\?focus=.+&page=\d$/) });
      expect(out.how_to_answer).toContain("you do not explain the law");
      const [chip] = buildSources([{ actionKey: "find_in_learning", result: out }]);
      expect(chip).toMatchObject({ label: expect.stringMatching(/ · p\. \d$/), href: expect.stringContaining("&find="), kind: "record" });
      expect(await findInLearning(companyA, { question: "congé de maternité" }, null)).toEqual({ pages: [] });
      expect((await findInLearning(companyA, { question: "Que mange-t-on à midi ?" }, { user_id: PERSON })).how_to_answer).toContain("do not answer from memory");
    });
  });

  describe("Ask to Read", () => {
    const id = (n) => `00000000-0000-4000-8000-0000000002${String(n).padStart(2, "0")}`;
    /* The head of the company runs Training. Awa leads Operations; Brice and Chloe report to
       her, Denis to Brice; Eric is in another department; Fatou has no login. */
    const [BOSS, AWA, BRICE, CHLOE, DENIS, ERIC] = [1, 2, 3, 4, 5, 6].map(id);
    const staffNo = (user) => user.replace("-0000000002", "-0000000003");
    const FATOU = id(7);
    const day = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
    let told;
    let doc;
    const by = (userId, role = null) => as(role, { userId, employeeId: staffNo(userId) });
    const tasksOf = async (userId) =>
      (await companyA.query("SELECT task_id, title, status, due_at, created_by, entity_id FROM task WHERE assigned_to = $1 AND entity_type = 'reading_request' ORDER BY created_at", [userId])).rows;
    const wish = (over) => ({ scope: "own", document_id: doc.document_id, due_on: day(7), user_ids: [BRICE], ...over });

    beforeAll(async () => {
      mockGrants.trainer = { "MOD-18": [{ can_read: true, can_create: true }] };
      const { rows: [entity] } = await companyA.query("SELECT entity_id FROM corporate_entity LIMIT 1");
      const scope = async (n, name, parent = null) => companyA.query("INSERT INTO scope (scope_id, entity_id, code, name, parent_scope_id) VALUES ($1,$2,$3,$4,$5)", [id(n), entity ? entity.entity_id : null, `TEST_${n}`, name, parent]);
      await scope(21, "Test Operations");
      await scope(22, "Test Port Desk", id(21));
      await scope(23, "Test Finance");
      const person = async (user, name, { reports = null, dept = null, login = true } = {}) => {
        await companyA.query("INSERT INTO employee (employee_id, full_name, status, is_active, reports_to, scope_id) VALUES ($1,$2,'ACTIVE',true,$3,$4)", [staffNo(user), name, reports && staffNo(reports), dept]);
        if (login) await companyA.query("INSERT INTO app_user (user_id, email, full_name, password_hash, employee_id, status) VALUES ($1,$2,$3,'x',$4,'ACTIVE')", [user, `${user}@company.test`, name, staffNo(user)]);
      };
      await person(BOSS, "Boss Test");
      await person(AWA, "Awa Test", { reports: BOSS, dept: id(21) });
      await person(BRICE, "Brice Test", { reports: AWA, dept: id(22) });
      await person(CHLOE, "Chloe Test", { reports: AWA, dept: id(21) });
      await person(DENIS, "Denis Test", { reports: BRICE, dept: id(22) });
      await person(ERIC, "Eric Test", { reports: BOSS, dept: id(23) });
      await person(FATOU, "Fatou Test", { reports: AWA, dept: id(22), login: false });
      told = jest.spyOn(require("../../src/modules/notification/notification.service"), "notify").mockResolvedValue({});
      doc = await published(as("uploader"), "Safety at the Port", ["fr", "en"]);
    }, 60000);
    afterAll(() => told.mockRestore());
    beforeEach(() => {
      told.mockClear();
      companyA[Symbol.for("praxis.tx.after")] = [];
    });

    it("lets a manager ask their own people, whoever runs Training anybody, and nobody else anyone", async () => {
      const mine = (await by(AWA).get("/reference/asks/people").expect(200)).body.data;
      expect(mine).toMatchObject({ all: false, no_login: 1 });
      expect(mine.people.map((p) => p.name)).toEqual(["Brice Test", "Chloe Test", "Denis Test"]);
      expect(mine.departments.map((s) => [s.name, s.user_ids.length, s.no_login])).toEqual([["Test Operations", 3, 1], ["Test Port Desk", 2, 1]]);
      const everyone = (await by(BOSS, "trainer").get("/reference/asks/people").expect(200)).body.data;
      expect(everyone.people.map((p) => p.user_id)).toEqual(expect.arrayContaining([AWA, BRICE, ERIC, PERSON]));

      const may = async (api) => (await api.get("/reference").expect(200)).body.data.may_ask;
      expect([await may(by(AWA)), await may(by(BOSS, "trainer")), await may(by(ERIC)), await may(as("uploader"))]).toEqual([true, true, false, false]);
      expect((await by(AWA).post("/reference/asks").send(wish({ user_ids: [BRICE, ERIC] }))).body.error.code).toBe("NOT_YOUR_TEAM");
      expect((await by(ERIC).post("/reference/asks").send(wish())).status).toBe(403);
      expect(await tasksOf(BRICE)).toEqual([]);

      // The head of a department has its people, whoever they report to.
      await companyA.query("UPDATE scope SET head_employee_id = $1 WHERE scope_id = $2", [staffNo(ERIC), id(21)]);
      expect((await by(ERIC).get("/reference/asks/people")).body.data.people.map((p) => p.name)).toEqual(["Awa Test", "Brice Test", "Chloe Test", "Denis Test"]);
      await companyA.query("UPDATE scope SET head_employee_id = NULL WHERE scope_id = $1", [id(21)]);
    });

    it("gives each person a task, and the manager sees who has marked it as read", async () => {
      const awa = by(AWA);
      const made = (await awa.post("/reference/asks").send(wish({ user_ids: [BRICE, CHLOE], note: "Before the audit." })).expect(201)).body.data;
      expect(made).toMatchObject({ asked: 2, already: 0 });
      const [task] = await tasksOf(BRICE);
      expect(task).toMatchObject({ title: "Read Safety at the Port", status: "TO_DO", created_by: AWA, entity_id: made.request_id });
      const { rows: reminders } = await companyA.query("SELECT reminder_minutes FROM workspace_reminder WHERE owner_id = $1", [task.task_id]);
      expect(reminders).toEqual([{ reminder_minutes: 1440 }]);

      const brice = by(BRICE);
      const [todo] = (await brice.get("/reference/asks/to-read").expect(200)).body.data;
      expect(todo).toMatchObject({ request_id: made.request_id, scope: "own", document_id: doc.document_id, asked_by_name: "Awa Test", due_on: day(7), note: "Before the audit.", page_from: null });
      expect((await brice.get(`/reference/asks/${made.request_id}`)).body.data).toMatchObject({ asked: true, manages: false, read_at: null, over: false });

      told.mockClear();
      await brice.post(`/reference/asks/${made.request_id}/read`).expect(200);
      await brice.post(`/reference/asks/${made.request_id}/read`).expect(200);
      expect((await tasksOf(BRICE))[0].status).toBe("DONE");
      expect((await brice.get("/reference/asks/to-read")).body.data).toEqual([]);
      const list = async (api = awa) => (await api.get("/reference/asks").query({ scope: "own", document_id: doc.document_id }).expect(200)).body.data;
      expect((await list())[0].people.map((p) => [p.name, Boolean(p.read_at)])).toEqual([["Chloe Test", false], ["Brice Test", true]]);
      // One reader of two tells the manager nothing; the last one does, once.
      expect(told.mock.calls.filter(([, n]) => n.userId === AWA)).toEqual([]);

      // Ticked off from the board, it is read as well; reopened, it is not.
      const tasks = require("../../src/modules/dashboard/workspace/tasks.service");
      const chloe = { user: { user_id: CHLOE }, permission_scope: "scoped", scope_ids: null };
      const [hers] = await tasksOf(CHLOE);
      await tasks.changeStatus(companyA, chloe, hers.task_id, "DONE");
      // What waits for the commit (shared/db/tx.js) goes now: this suite never commits.
      for (const after of companyA[Symbol.for("praxis.tx.after")].splice(0)) await after();
      expect((await list())[0].people.every((p) => p.read_at)).toBe(true);
      expect(told.mock.calls.filter(([, n]) => n.userId === AWA).map(([, n]) => n.eventTypeKey)).toEqual(["reference.read_by_all"]);
      await tasks.changeStatus(companyA, chloe, hers.task_id, "TO_DO");
      expect((await list())[0].people.map((p) => Boolean(p.read_at))).toEqual([false, true]);

      // Seen by who asked and whoever runs Training; by nobody else.
      expect(await list(by(BOSS, "trainer"))).toHaveLength(1);
      expect(await list(by(ERIC))).toEqual([]);
      expect((await by(ERIC).get(`/reference/asks/${made.request_id}`)).status).toBe(404);
      expect((await by(ERIC).post(`/reference/asks/${made.request_id}/read`)).status).toBe(404);
      expect((await by(ERIC).post(`/reference/asks/${made.request_id}/stop`)).status).toBe(404);
      expect((await as(null, { company: companyB, slug: "other", userId: BRICE }).get(`/reference/asks/${made.request_id}`)).status).toBe(404);

      // Asked twice, somebody still reading has one task.
      expect((await awa.post("/reference/asks").send(wish({ user_ids: [CHLOE] }))).body.error.code).toBe("ALREADY_ASKED");
      await awa.post(`/reference/asks/${made.request_id}/stop`).expect(200);
      expect((await tasksOf(CHLOE))[0].status).toBe("CANCELLED");
      expect((await tasksOf(BRICE))[0].status).toBe("DONE");
      expect((await by(CHLOE).get("/reference/asks/to-read")).body.data).toEqual([]);
      expect(await list()).toEqual([]);
    });

    it("asks for some pages of one of its files, in the language of whoever reads", async () => {
      const french = doc.edition.files.find((f) => f.language === "fr").file_id;
      const awa = by(AWA);
      const pages = (over) => wish({ file_id: french, page_from: 1, page_to: 2, ...over });
      expect((await awa.post("/reference/asks").send(pages({ page_to: 9 }))).body.error.fields).toEqual({ page_to: ["This text has 2 pages."] });
      expect((await awa.post("/reference/asks").send(pages({ page_from: 2, page_to: 1 }))).status).toBe(422);
      expect((await awa.post("/reference/asks").send(wish({ page_from: 1, page_to: 2 }))).status).toBe(422);
      expect((await awa.post("/reference/asks").send(pages({ due_on: day(-3) }))).body.error.fields).toEqual({ due_on: ["Choose today or a later day."] });
      const made = (await awa.post("/reference/asks").send(pages({ user_ids: [DENIS] })).expect(201)).body.data;
      expect((await tasksOf(DENIS))[0].title).toBe("Read Safety at the Port, p. 1-2");
      expect((await by(DENIS).get("/reference/asks/to-read")).body.data[0]).toMatchObject({ file_id: french, page_from: 1, page_to: 2 });
      await awa.post(`/reference/asks/${made.request_id}/stop`).expect(200);
    });

    /** The next edition of one of the company's own, with the tick or without it. */
    async function nextEdition(body) {
      const api = as("uploader");
      const { draft } = (await api.post(`/reference/own/${doc.document_id}/editions`).expect(201)).body.data;
      const up = (await upload(api, draft.edition_id, files.fr)).body.data;
      await readQueued(own, companyA);
      await api.patch(`/reference/own/files/${up.draft.files[0].file_id}`).send(SOURCE).expect(200);
      return api.post(`/reference/own/editions/${draft.edition_id}/publish`).send(body).expect(200);
    }

    it("asks again for a new edition only when it is ticked, everybody once", async () => {
      const awa = by(AWA);
      const first = (await awa.post("/reference/asks").send(wish({ user_ids: [BRICE, CHLOE] })).expect(201)).body.data;
      await by(BRICE).post(`/reference/asks/${first.request_id}/read`).expect(200);
      await by(BOSS, "trainer").post("/reference/asks").send(wish({ user_ids: [ERIC] })).expect(201);
      const before = (await tasksOf(BRICE)).length;
      await nextEdition();
      expect(await tasksOf(BRICE)).toHaveLength(before);
      expect((await as("uploader").get(`/reference/own/${doc.document_id}/asked`).expect(200)).body.data).toEqual({ people: 3 });

      await nextEdition({ ask_again_by: day(10) });
      for (const [who, asker] of [[BRICE, AWA], [CHLOE, AWA], [ERIC, BOSS]]) {
        // One transaction holds the whole suite, so every task has the same date: the open one is the new one.
        expect((await tasksOf(who)).filter((t) => t.status === "TO_DO")).toEqual([expect.objectContaining({ title: "Read the new edition of Safety at the Port", created_by: asker })]);
        expect((await by(who).get("/reference/asks/to-read")).body.data).toEqual([expect.objectContaining({ again: true, due_on: day(10) })]);
      }
      // The manager keeps the list of who had read the old one.
      const list = (await awa.get("/reference/asks").query({ scope: "own", document_id: doc.document_id })).body.data;
      expect(list.map((r) => [r.again, Boolean(r.replaced_at)])).toEqual([[true, false], [false, true]]);

      // Taken out of Learning, there is nothing left to read.
      await as("uploader").delete(`/reference/own/${doc.document_id}`).expect(200);
      expect((await by(BRICE).get("/reference/asks/to-read")).body.data).toEqual([]);
      expect((await tasksOf(BRICE)).filter((t) => t.status === "TO_DO")).toEqual([]);
      await as("uploader").post(`/reference/own/${doc.document_id}/restore`).expect(200);
    });

    it("asks again in a company when our staff tick it for a shared text", async () => {
      const api = staffApp();
      const edition = async (draft, label, body) => {
        const up = (await upload(api, draft.edition_id, files.fr)).body.data;
        await readQueued(included, platformClient);
        await api.patch(`/reference/own/editions/${draft.edition_id}`).send({ label, text_date: "2020-01-01" }).expect(200);
        await api.patch(`/reference/own/files/${up.draft.files[0].file_id}`).send({ ...SOURCE, right_to_share: "official" }).expect(200);
        return (await api.post(`/reference/own/editions/${draft.edition_id}/publish`).send(body).expect(200)).body.data;
      };
      const made = (await api.post("/reference/own").send({ title_fr: "Code des tests", topic: "customs", region: "CEMAC" }).expect(201)).body.data;
      const shared_ = await edition(made.draft, "2020", {});
      const ask = { scope: "included", document_id: shared_.document_id, due_on: day(5), user_ids: [BRICE] };
      await by(AWA).post("/reference/asks").send(ask).expect(201);
      const open = async () => (await tasksOf(BRICE)).filter((t) => t.status === "TO_DO").map((t) => t.title);
      expect(await open()).toEqual(["Read Code des tests"]);
      expect(await service.followIncluded(companyA)).toEqual({ again: 0 });

      const next = async (label, body) => edition((await api.post(`/reference/own/${shared_.document_id}/editions`).expect(201)).body.data.draft, label, body);
      await next("2021", {});
      expect(await service.followIncluded(companyA)).toEqual({ again: 0 });
      mockQueued.length = 0;
      await next("2022", { ask_again_by: day(9) });
      expect(mockQueued.map((q) => q.name)).toEqual(["reference-ask-again"]);
      expect(await service.followIncluded(companyA)).toEqual({ again: 1 });
      expect(await service.followIncluded(companyA)).toEqual({ again: 0 });
      expect(await service.followIncluded(companyB)).toEqual({ again: 0 });
      expect(await open()).toEqual(["Read the new edition of Code des tests"]);
      expect((await by(BRICE).get("/reference/asks/to-read")).body.data).toHaveLength(1);

      // Deleted for good, it is no longer asked for.
      await api.post(`/reference/own/${shared_.document_id}/unpublish`).expect(200);
      await api.delete(`/reference/own/${shared_.document_id}`).expect(200);
      await service.followIncluded(companyA);
      expect((await by(BRICE).get("/reference/asks/to-read")).body.data).toEqual([]);
    });
  });

  describe("Move to Learning", () => {
    const storage = require("../../src/services/storage.service");
    async function filed(extra = {}) {
      const key = `tenant_acme/vault/doc_${Math.random().toString(16).slice(2, 10)}.pdf`;
      await storage.put(files.fr, { key, contentType: "application/pdf" });
      const { rows } = await companyA.query(
        `INSERT INTO document_vault (doc_type, entity_ref, storage_path, status, original_name, title) VALUES ($1, $2, $3, 'VERIFIED', 'Acte.pdf', 'Accounting Act') RETURNING doc_id`,
        [extra.type || null, extra.ref || null, key],
      );
      return rows[0].doc_id;
    }

    it("copies the file, and only at Publish sends the Library's to the Trash", async () => {
      const docId = await filed();
      expect((await as("uploader").post("/reference/own/from-document").send({ doc_id: docId })).status).not.toBe(201);
      const api = as("keeper");
      mockGrants.keeper["MOD-64"][0].can_approve = true;
      const doc = (await api.post("/reference/own/from-document").send({ doc_id: docId }).expect(201)).body.data;
      expect(doc).toMatchObject({ title_en: "Accounting Act", moved_from_doc_id: docId });
      // Asked twice, it is the same draft.
      expect((await api.post("/reference/own/from-document").send({ doc_id: docId })).body.data.document_id).toBe(doc.document_id);
      const trashed = async () => (await companyA.query("SELECT trashed_at FROM document_vault WHERE doc_id = $1", [docId])).rows[0].trashed_at;
      expect(await trashed()).toBeNull();
      await readQueued(own, companyA);
      // The text is French, so its one name is a French name.
      expect((await api.get(`/reference/own/${doc.document_id}`)).body.data).toMatchObject({ title_en: null, title_fr: "Accounting Act" });
      await api.patch(`/reference/own/files/${doc.draft.files[0].file_id}`).send(SOURCE).expect(200);
      await api.post(`/reference/own/editions/${doc.draft.edition_id}/publish`).expect(200);
      expect(await trashed()).not.toBeNull();
      expect(await titles(as(null))).toContain("Accounting Act");
    });

    it("never moves a paper of somebody's", async () => {
      const { rows: [{ client_id: clientId }] } = await companyA.query("INSERT INTO client_master (name) VALUES ('Reference Client') RETURNING client_id");
      for (const extra of [{ ref: `client:${clientId}` }, { type: "PAYSLIP" }]) {
        const r = await as("keeper").post("/reference/own/from-document").send({ doc_id: await filed(extra) });
        expect([404, 422]).toContain(r.status);
      }
    });
  });
});
