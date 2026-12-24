"use strict";
/**
 * Storing and refreshing the company memory (services/ai/ingest.service.js).
 *
 * What is pinned, against a small in-memory stand-in for the two tables:
 *
 *   · a card that says what its stored copy says is NOT embedded again;
 *   · a changed card is embedded BEFORE its old copy is touched, so a vendor
 *     that is down, paused or not configured loses nothing;
 *   · a refresh removes cards whose record is gone and cards of retired kinds,
 *     never a mail thread, and never a kind whose lookup failed;
 *   · a company whose memory is off is not read, embedded, written or pruned.
 *
 * The fingerprint the database computes over stored chunks is checked against
 * a real Postgres in tests/integration/ai-memory-lookups.test.js; here the
 * stand-in computes it the same way the service expects.
 */

const mockEmbedBatch = jest.fn();
jest.mock("../../src/services/ai/embeddings.service", () => ({
  embedBatch: (...a) => mockEmbedBatch(...a),
  embedOne: jest.fn(),
}));
jest.mock("../../src/services/platform/db", () => ({ getPool: jest.fn(), query: jest.fn() }));
jest.mock("../../src/config/logger", () => ({
  logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn() },
}));
jest.mock("../../src/shared/observability/capture", () => ({ captureIfOurs: jest.fn() }));

const crypto = require("crypto");
const ingest = require("../../src/services/ai/ingest.service");
const entityCards = require("../../src/services/ai/knowledge/entity-cards");

const sha = (s) => crypto.createHash("sha256").update(s).digest("hex");
const vector = () => [0.1, 0.2, 0.3];

/** ai_document + ai_chunk + feature_state, answering exactly the statements ingest sends. */
function memoryDb({ vectorization = "on", inTransaction = false } = {}) {
  const db = {
    docs: [], chunks: [], nextId: 1, log: [], failChunkInsertFor: null,
    getTransactionStatus: () => (inTransaction ? "T" : "I"),
  };
  const removeDoc = (pred) => {
    const gone = db.docs.filter(pred);
    db.docs = db.docs.filter((d) => !pred(d));
    db.chunks = db.chunks.filter((c) => !gone.some((d) => d.id === c.docId));
    return gone.length;
  };
  db.query = jest.fn(async (sql, params = []) => {
    const q = sql.replace(/\s+/g, " ").trim();
    db.log.push(q);
    if (/SAVEPOINT/.test(q)) return { rows: [] };
    if (/FROM feature_state/.test(q)) return { rows: vectorization ? [{ state: vectorization }] : [] };
    if (/FROM ai_document d LEFT JOIN ai_chunk c/.test(q)) {
      const refs = params[0];
      const rows = refs.filter((ref) => db.docs.some((d) => d.ref === ref)).map((ref) => {
        const docs = db.docs.filter((d) => d.ref === ref);
        const chunks = db.chunks.filter((c) => docs.some((d) => d.id === c.docId)).sort((a, b) => a.chunk_no - b.chunk_no);
        return {
          source_ref: ref,
          title: docs.map((d) => d.title).sort()[0],
          confidentiality: docs.map((d) => d.confidentiality).sort()[0],
          docs: docs.length,
          hash: sha(chunks.map((c) => c.content).join("\u001e")),
          embedded: chunks.length > 0 && chunks.every((c) => c.embedding !== null),
        };
      });
      return { rows };
    }
    if (/^INSERT INTO ai_document/.test(q)) {
      const doc = { id: db.nextId++, kind: params[0], ref: params[1], title: params[2], confidentiality: params[3] };
      db.docs.push(doc);
      return { rows: [{ ai_document_id: doc.id }] };
    }
    if (/^INSERT INTO ai_chunk/.test(q)) {
      const doc = db.docs.find((d) => d.id === params[0]);
      if (db.failChunkInsertFor && doc.ref === db.failChunkInsertFor) throw new Error("chunk insert refused");
      db.chunks.push({ docId: params[0], chunk_no: params[1], content: params[2], embedding: params[3] });
      return { rows: [] };
    }
    if (/^DELETE FROM ai_document WHERE ai_document_id = \$1/.test(q)) return { rowCount: removeDoc((d) => d.id === params[0]) };
    if (/^DELETE FROM ai_document WHERE source_ref = \$1 AND ai_document_id <> \$2/.test(q)) {
      return { rowCount: removeDoc((d) => d.ref === params[0] && d.id !== params[1]) };
    }
    if (/^DELETE FROM ai_document WHERE source_kind = ANY/.test(q)) {
      return { rowCount: removeDoc((d) => params[0].includes(d.kind) && !params[1].includes(d.ref)) };
    }
    throw new Error(`memoryDb: unexpected statement: ${q}`);
  });
  /** Put a card in as an earlier release (or an earlier pass) left it. */
  db.seed = (ref, text, { title = ref, confidentiality = "normal", embedded = true } = {}) => {
    const doc = { id: db.nextId++, kind: ref.split(":")[0], ref, title, confidentiality };
    db.docs.push(doc);
    db.chunks.push({ docId: doc.id, chunk_no: 0, content: text, embedding: embedded ? "[0.1,0.2,0.3]" : null });
    return doc;
  };
  db.refs = () => db.docs.map((d) => d.ref).sort();
  db.textOf = (ref) => db.chunks.filter((c) => db.docs.some((d) => d.ref === ref && d.id === c.docId)).map((c) => c.content).join("");
  return db;
}

const card = (ref, text, extra = {}) => ({ ref, title: ref, text, confidentiality: "normal", ...extra });

beforeEach(() => {
  mockEmbedBatch.mockReset();
  mockEmbedBatch.mockImplementation(async (_client, texts) => texts.map(vector));
});

describe("ingestTenantCards: only what changed is embedded", () => {
  it("a first pass stores every card and says how much was embedded", async () => {
    const db = memoryDb();
    const r = await ingest.ingestTenantCards(db, [card("client:CL-1", "Client A."), card("client:CL-2", "Client B.")]);
    expect(r).toEqual({ cards: 2, unchanged: 0, failed: [], tokens: 6 });
    expect(db.refs()).toEqual(["client:CL-1", "client:CL-2"]);
    expect(mockEmbedBatch).toHaveBeenCalledTimes(1);
    expect(mockEmbedBatch.mock.calls[0][1]).toEqual(["Client A.", "Client B."]);
  });

  it("a second pass with nothing changed calls the vendor not at all", async () => {
    const db = memoryDb();
    const cards = [card("client:CL-1", "Client A."), card("dict:X", "Billing item X.")];
    await ingest.ingestTenantCards(db, cards);
    mockEmbedBatch.mockClear();
    const before = JSON.stringify(db.docs);

    const r = await ingest.ingestTenantCards(db, cards);

    expect(r).toEqual({ cards: 0, unchanged: 2, failed: [], tokens: 0 });
    expect(mockEmbedBatch).not.toHaveBeenCalled();
    expect(JSON.stringify(db.docs)).toBe(before);
  });

  it("only the card whose words changed is embedded, and it replaces its old copy", async () => {
    const db = memoryDb();
    await ingest.ingestTenantCards(db, [card("client:CL-1", "Client A."), card("client:CL-2", "Client B.")]);
    mockEmbedBatch.mockClear();

    const r = await ingest.ingestTenantCards(db, [card("client:CL-1", "Client A, renamed."), card("client:CL-2", "Client B.")]);

    expect(r).toMatchObject({ cards: 1, unchanged: 1 });
    expect(mockEmbedBatch.mock.calls[0][1]).toEqual(["Client A, renamed."]);
    expect(db.docs.filter((d) => d.ref === "client:CL-1")).toHaveLength(1);
    expect(db.textOf("client:CL-1")).toBe("Client A, renamed.");
  });

  it("a changed title or tag is a change too", async () => {
    const db = memoryDb();
    await ingest.ingestTenantCards(db, [card("client:CL-1", "Client A.")]);
    expect((await ingest.ingestTenantCards(db, [card("client:CL-1", "Client A.", { title: "Client A" })])).cards).toBe(1);
    expect((await ingest.ingestTenantCards(db, [card("client:CL-1", "Client A.", { title: "Client A", confidentiality: "restricted" })])).cards).toBe(1);
    expect(db.docs).toHaveLength(1);
    expect(db.docs[0]).toMatchObject({ title: "Client A", confidentiality: "restricted" });
  });

  it("a card stored without its vector, or stored twice, is due again", async () => {
    const db = memoryDb();
    db.seed("client:CL-1", "Client A.", { embedded: false });
    db.seed("client:CL-2", "Client B.");
    db.seed("client:CL-2", "Client B.");
    const r = await ingest.ingestTenantCards(db, [card("client:CL-1", "Client A."), card("client:CL-2", "Client B.")]);
    expect(r.cards).toBe(2);
    expect(db.docs).toHaveLength(2);
    expect(db.chunks.every((c) => c.embedding !== null)).toBe(true);
  });
});

describe("ingestTenantCards: nothing is lost to a bad day", () => {
  it.each([
    ["nothing at all", () => []],
    ["undefined", () => undefined],
    ["fewer vectors than texts", (texts) => texts.slice(1).map(vector)],
    ["an empty vector", (texts) => texts.map(() => [])],
  ])("the vendor returns %s: the old card stays, word for word, and the card is reported", async (_label, answer) => {
    const db = memoryDb();
    db.seed("client:CL-1", "Client A, as it was.");
    mockEmbedBatch.mockImplementation(async (_c, texts) => answer(texts));

    const r = await ingest.ingestTenantCards(db, [card("client:CL-1", "Client A, as it is now."), card("client:CL-2", "Client B.")]);

    expect(r.cards).toBe(0);
    expect(r.failed.map((f) => f.ref)).toEqual(["client:CL-1", "client:CL-2"]);
    expect(r.failed[0].reason).toMatch(/not embedded/);
    expect(db.refs()).toEqual(["client:CL-1"]);
    expect(db.textOf("client:CL-1")).toBe("Client A, as it was.");
    // Nothing was deleted or inserted: the statements stop at the comparison.
    expect(db.log.some((q) => /^(DELETE|INSERT)/.test(q))).toBe(false);
  });

  it("one card that cannot be written does not stop the next, and keeps its old copy", async () => {
    const db = memoryDb();
    db.seed("client:CL-1", "Client A, as it was.");
    db.failChunkInsertFor = "client:CL-1";

    const r = await ingest.ingestTenantCards(db, [card("client:CL-1", "Client A, as it is now."), card("client:CL-2", "Client B.")]);

    expect(r.cards).toBe(1);
    expect(r.failed).toEqual([{ ref: "client:CL-1", reason: "chunk insert refused" }]);
    expect(db.textOf("client:CL-1")).toBe("Client A, as it was.");
    expect(db.docs.filter((d) => d.ref === "client:CL-1")).toHaveLength(1);
    expect(db.refs()).toEqual(["client:CL-1", "client:CL-2"]);
  });

  it("inside a transaction a card that cannot be written is rolled back to its savepoint", async () => {
    const db = memoryDb({ inTransaction: true });
    db.failChunkInsertFor = "client:CL-1";
    await ingest.ingestTenantCards(db, [card("client:CL-1", "Client A."), card("client:CL-2", "Client B.")]);
    expect(db.log.filter((q) => /^ROLLBACK TO SAVEPOINT/.test(q))).toHaveLength(1);
    expect(db.log.filter((q) => /^RELEASE SAVEPOINT/.test(q))).toHaveLength(1);
  });

  it("a card with no text is reported, not stored empty", async () => {
    const db = memoryDb();
    const r = await ingest.ingestTenantCards(db, [card("client:CL-1", "   ")]);
    expect(r.cards).toBe(0);
    expect(r.failed[0].ref).toBe("client:CL-1");
    expect(db.docs).toEqual([]);
  });

  it("many cards go to the vendor in batches, whole cards at a time", async () => {
    const db = memoryDb();
    const cards = Array.from({ length: 150 }, (_, i) => card(`dict:${i}`, `Billing item ${i}.`));
    const r = await ingest.ingestTenantCards(db, cards);
    expect(r.cards).toBe(150);
    expect(mockEmbedBatch.mock.calls.map((c) => c[1].length)).toEqual([64, 64, 22]);
  });
});

describe("the switch", () => {
  it("isVectorizationOn: on is on; off, absent and unreadable are off", async () => {
    expect(await ingest.isVectorizationOn(memoryDb({ vectorization: "on" }))).toBe(true);
    expect(await ingest.isVectorizationOn(memoryDb({ vectorization: "off" }))).toBe(false);
    expect(await ingest.isVectorizationOn(memoryDb({ vectorization: null }))).toBe(false);
    expect(await ingest.isVectorizationOn({ query: jest.fn().mockRejectedValue(new Error("no feature_state")) })).toBe(false);
  });

  it("off: ingestTenantCards reads the switch and does nothing else", async () => {
    const db = memoryDb({ vectorization: "off" });
    const r = await ingest.ingestTenantCards(db, [card("email_thread:t-1", "Subject: hello")]);
    expect(r).toMatchObject({ cards: 0, skipped: "ai.vectorization off" });
    expect(db.query).toHaveBeenCalledTimes(1);
    expect(mockEmbedBatch).not.toHaveBeenCalled();
  });

  it("off: refreshTenantMemory runs no lookup and removes nothing, even what is stored", async () => {
    const db = memoryDb({ vectorization: "off" });
    db.seed("client:CL-1", "Client A.");
    const spy = jest.spyOn(entityCards, "buildEntityCards");
    const r = await ingest.refreshTenantMemory(db);
    expect(r).toEqual({ skipped: "ai.vectorization off" });
    expect(spy).not.toHaveBeenCalled();
    expect(db.refs()).toEqual(["client:CL-1"]);
    spy.mockRestore();
  });
});

describe("refreshTenantMemory: the stored cards say what the records say", () => {
  const ok = (key, kind, cards = 0) => ({ key, kind, status: "ok", cards, capped: false, duplicates: 0, error: null });
  let build;
  beforeEach(() => {
    build = jest.spyOn(entityCards, "buildEntityCards");
  });
  afterEach(() => build.mockRestore());

  it("writes what is new, leaves what is unchanged, removes what is gone", async () => {
    const db = memoryDb();
    db.seed("client:CL-1", "Client A.", { title: "client:CL-1" });
    db.seed("client:CL-GONE", "Client deleted since.");
    build.mockResolvedValue({
      cards: [card("client:CL-1", "Client A."), card("client:CL-2", "Client B.")],
      lookups: [ok("client_master", "client", 2)],
    });

    const r = await ingest.refreshTenantMemory(db);

    expect(r).toMatchObject({ cards: 2, written: 1, unchanged: 1, removed: 1, failed: [] });
    expect(db.refs()).toEqual(["client:CL-1", "client:CL-2"]);
    expect(mockEmbedBatch.mock.calls[0][1]).toEqual(["Client B."]);
  });

  it("removes every card of a retired kind: the sensitive ones an earlier release wrote, and the table structure", async () => {
    const db = memoryDb();
    for (const ref of ["payroll:2026-11", "contract:C-1", "treasury:BANK-1", "journal_entry:JE-9", "invoice:INV-7", "schema:employee"]) db.seed(ref, "old");
    build.mockResolvedValue({ cards: [], lookups: [] });

    const r = await ingest.refreshTenantMemory(db);

    expect(r.removed).toBe(6);
    expect(db.docs).toEqual([]);
  });

  it("never removes a mail thread: that kind is the mailbox's", async () => {
    const db = memoryDb();
    db.seed("email_thread:t-1", "Subject: storage charges", { confidentiality: "restricted" });
    build.mockResolvedValue({ cards: [], lookups: [] });
    await ingest.refreshTenantMemory(db);
    expect(db.refs()).toEqual(["email_thread:t-1"]);
  });

  it("a kind whose lookup FAILED is left exactly as it is, while the others are still cleaned", async () => {
    const db = memoryDb();
    db.seed("supplier:SUP-1", "Supplier kept.");
    db.seed("client:CL-GONE", "Client deleted since.");
    build.mockResolvedValue({
      cards: [],
      lookups: [ok("client_master", "client"), { key: "supplier_master", kind: "supplier", status: "failed", cards: 0, capped: false, duplicates: 0, error: "column s.nope does not exist" }],
    });

    const r = await ingest.refreshTenantMemory(db);

    expect(db.refs()).toEqual(["supplier:SUP-1"]);
    expect(r.lookups.find((l) => l.key === "supplier_master")).toMatchObject({ status: "failed", error: "column s.nope does not exist" });
  });

  it("a card the vendor could not embed is not pruned: its record is still there", async () => {
    const db = memoryDb();
    db.seed("client:CL-1", "Client A, as it was.");
    mockEmbedBatch.mockResolvedValue([]);
    build.mockResolvedValue({ cards: [card("client:CL-1", "Client A, as it is now.")], lookups: [ok("client_master", "client", 1)] });

    const r = await ingest.refreshTenantMemory(db);

    expect(r).toMatchObject({ written: 0, removed: 0 });
    expect(r.failed).toHaveLength(1);
    expect(db.textOf("client:CL-1")).toBe("Client A, as it was.");
  });

  it("a second pass over the same records embeds nothing and removes nothing", async () => {
    const db = memoryDb();
    const answer = { cards: [card("client:CL-1", "Client A."), card("dict:X", "Billing item X.")], lookups: [ok("client_master", "client", 1)] };
    build.mockResolvedValue(answer);
    await ingest.refreshTenantMemory(db);
    mockEmbedBatch.mockClear();

    const r = await ingest.refreshTenantMemory(db);

    expect(r).toMatchObject({ written: 0, unchanged: 2, removed: 0, tokens: 0 });
    expect(mockEmbedBatch).not.toHaveBeenCalled();
  });
});
