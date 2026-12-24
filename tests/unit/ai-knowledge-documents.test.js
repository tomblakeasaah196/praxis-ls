"use strict";
/**
 * What the shared knowledge base is made of (services/ai/knowledge/documents.js,
 * ingest.ingestGlobal, scripts/ai/reindex.js).
 *
 * Until 24/12/2026 the re-index walked the whole repository: five thousand
 * sources, of which only the documents were ever read; the screen sources were
 * refused by the database, so every run ended in failure; and `doc/` was taken
 * whole, audits, deployment notes and one company's files included.
 *
 * Pinned here:
 *   · the corpus is the listed documents and nothing else: no source code, no
 *     screen, no table structure;
 *   · every listed document exists (a renamed guide fails here, by name);
 *   · nothing of the kinds the owner left out is on the list;
 *   · no stored document names a company or carries an email address;
 *   · a re-index removes what is not on the list, and removes NOTHING when it
 *     found no document (the production image has no doc/);
 *   · the search hands out only what is on the list, so an old corpus is cut
 *     to it before any re-index;
 *   · a place that holds part of doc/ (the production image) keeps the stored
 *     copy of every listed document it does not hold;
 *   · a re-index cut short is carried on by the next, never taken for done.
 */

const mockPoolQuery = jest.fn();
const mockEmbedBatch = jest.fn();
jest.mock("../../src/services/platform/db", () => ({
  getPool: () => ({ query: (...a) => mockPoolQuery(...a) }),
  query: jest.fn(),
}));
jest.mock("../../src/services/ai/embeddings.service", () => ({
  embedBatch: (...a) => mockEmbedBatch(...a),
  embedOne: jest.fn(),
}));
jest.mock("../../src/config/logger", () => ({
  logger: {
    error: jest.fn(),
    warn: jest.fn(),
    info: jest.fn(),
    debug: jest.fn(),
  },
}));

const fs = require("fs");
const path = require("path");
const documents = require("../../src/services/ai/knowledge/documents");
const { tenantNames } = require("../../scripts/check-guide");
const ingest = require("../../src/services/ai/ingest.service");

const ROOT = path.join(__dirname, "../..");
const NAMES = tenantNames();
const collected = documents.collect({ names: NAMES });

describe("the corpus is the listed documents", () => {
  it("every listed document is there, and was taken", () => {
    expect(collected.missing).toEqual([]);
    expect(collected.skipped).toEqual([]);
    expect(collected.items.length).toBe(documents.listed().length);
  });

  it("is documents only: no source code, no screen, no table structure", () => {
    expect(collected.items.length).toBeGreaterThan(40);
    for (const it of collected.items) {
      expect(it.kind).toBe("doc");
      expect(it.ref).toMatch(/^doc\/[^ ]+\.md$/);
      expect(it.content.trim().length).toBeGreaterThan(0);
    }
  });

  it("holds the accounting base, the glossary and the Help Center's chapters in both languages", () => {
    const refs = collected.items.map((i) => i.ref);
    expect(refs).toContain("doc/OHADA_KB.md");
    expect(refs).toContain("doc/BRAND_GLOSSARY_FR_EN.md");
    const chapters = refs.filter((r) => r.startsWith("doc/manual/"));
    expect(chapters.length).toBeGreaterThanOrEqual(20);
    expect(chapters.some((r) => r.endsWith(".fr.md"))).toBe(true);
    expect(refs).not.toContain("doc/manual/README.md"); // how a chapter is written, not a chapter
  });

  it("each name is listed once, and in one group", () => {
    const all = [...documents.PRODUCT, ...documents.DEVELOPER];
    expect(new Set(all).size).toBe(all.length);
    for (const name of all) expect(name).toMatch(/^[A-Za-z0-9_]+\.md$/);
  });
});

describe("what the owner left out stays out (24/12/2026)", () => {
  const listed = [...documents.PRODUCT, ...documents.DEVELOPER];

  it("no audit, review, plan, handoff or session note", () => {
    const notes =
      /AUDIT|REAUDIT|_PLAN|PLAN_|GAP_|HANDOFF|HANDOVER|SESSION|WORK_|CHECKLIST|QUESTIONNAIRE|KICKOFF|BACKLOG|SWEEP|VERIFICATION|FIELD_NOTES|REMEDIATION/i;
    // A feature's review guide is an engineering guide, not a review of the code.
    expect(
      listed.filter(
        (n) =>
          notes.test(n) || (/REVIEW/i.test(n) && !/ENGINEERING_GUIDE/.test(n)),
      ),
    ).toEqual([]);
  });

  it("no deployment, operations or security note", () => {
    const ops =
      /DEPLOY|INFRASTRUCTURE|STANDBY|RUNBOOK|MONITORING|^OPS_|BACKUP|SECURITY|AUTH_SESSIONS|^SETUP|PRODUCTION|BRANCH_PROTECTION|CAPACITY|PURGE|VPS/i;
    expect(listed.filter((n) => ops.test(n))).toEqual([]);
  });

  it("nothing generated from the routes, and no file named after a company", () => {
    expect(listed).not.toContain("API_REFERENCE.md");
    expect(listed.filter((n) => NAMES.some((re) => re.test(n)))).toEqual([]);
  });

  it("a file in doc/ that is not listed is not collected", () => {
    const top = fs
      .readdirSync(path.join(ROOT, "doc"))
      .filter((n) => n.endsWith(".md"));
    const unlisted = top.filter((n) => !listed.includes(n));
    expect(unlisted.length).toBeGreaterThan(50); // most of doc/ is not knowledge for a company's assistant
    const refs = new Set(collected.items.map((i) => i.ref));
    for (const n of unlisted) expect(refs.has(`doc/${n}`)).toBe(false);
  });
});

describe("a stored document never names a company", () => {
  it("the gate knows at least one name to look for (guards the checks below)", () => {
    expect(NAMES.length).toBeGreaterThan(0);
    for (const re of NAMES) expect(re).toBeInstanceOf(RegExp);
  });

  it("some kept documents do name one as written, which is why they are rewritten", () => {
    const raw = documents.collect();
    expect(
      raw.items.filter((i) => NAMES.some((re) => re.test(i.content))).length,
    ).toBeGreaterThan(0);
  });

  it("no collected document does", () => {
    const naming = collected.items
      .filter((i) => NAMES.some((re) => re.test(i.content)))
      .map((i) => i.ref);
    expect(naming).toEqual([]);
  });

  it("no collected document carries an email address", () => {
    const address = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/;
    expect(
      collected.items.filter((i) => address.test(i.content)).map((i) => i.ref),
    ).toEqual([]);
  });

  it("unnamed() replaces every occurrence, whatever the case, and leaves the rest alone", () => {
    const out = documents.unnamed(
      "Acme posts VAT. ACME's ledger; write to someone at acme-freight dot example.",
      [/acme/i],
    );
    expect(out).toBe(
      "the company posts VAT. the company's ledger; write to someone at the company-freight dot example.",
    );
    expect(documents.unnamed("Nothing to change.")).toBe("Nothing to change.");
  });
});

describe("ingestGlobal: the corpus becomes exactly the list", () => {
  /** A platform pool that has `stored` sources and accepts anything. */
  function pool(statements) {
    mockPoolQuery.mockImplementation(async (sql, params) => {
      statements.push({ sql: sql.replace(/\s+/g, " ").trim(), params });
      if (/INSERT INTO platform\.ai_source/.test(sql))
        return {
          rows: [{ ai_source_id: `src-${params[1]}`, content_hash: null }],
        };
      if (/INSERT INTO platform\.ai_document/.test(sql))
        return { rows: [{ ai_document_id: `doc-${params[2]}` }] };
      if (/^\s*DELETE FROM platform\.ai_source/.test(sql))
        return { rowCount: 4951 };
      if (/SELECT count\(\*\)/.test(sql)) return { rows: [{ n: 0 }] };
      return { rows: [], rowCount: 0 };
    });
  }
  const ITEMS = [
    {
      kind: "doc",
      ref: "doc/OHADA_KB.md",
      title: "doc/OHADA_KB.md",
      content: "Débours are not revenue.",
    },
    {
      kind: "doc",
      ref: "doc/manual/hr-pay.md",
      title: "doc/manual/hr-pay.md",
      content: "How a payroll run is made.",
    },
  ];

  beforeEach(() => {
    mockPoolQuery.mockReset();
    mockEmbedBatch.mockReset();
    mockEmbedBatch.mockImplementation(async (_c, texts) =>
      texts.map(() => [0.1, 0.2, 0.3]),
    );
  });

  it("with prune, every stored source that is not on the list goes, in one statement", async () => {
    const statements = [];
    pool(statements);
    const out = await ingest.ingestGlobal(ITEMS, { prune: true });
    expect(out).toMatchObject({
      total: 2,
      changed: 2,
      removed: 4951,
      failed: [],
    });
    const prune = statements.filter((s) =>
      /^DELETE FROM platform\.ai_source/.test(s.sql),
    );
    expect(prune).toHaveLength(1);
    expect(prune[0].sql).toMatch(
      /WHERE NOT \(\(kind \|\| ':' \|\| ref\) = ANY\(\$1::text\[\]\)\)/,
    );
    expect(prune[0].sql).toMatch(
      /AND NOT \(\$2::text IS NOT NULL AND kind = 'doc' AND ref ~ \$2::text\)/,
    );
    expect(prune[0].params).toEqual([
      ["doc:doc/OHADA_KB.md", "doc:doc/manual/hr-pay.md"],
      null,
    ]);
    // After the documents are in: a run that dies half way has removed nothing yet.
    expect(statements.indexOf(prune[0])).toBe(statements.length - 1);
  });

  it("without prune, nothing is removed (the default)", async () => {
    const statements = [];
    pool(statements);
    const out = await ingest.ingestGlobal(ITEMS);
    expect(out.removed).toBe(0);
    expect(
      statements.some((s) => /^DELETE FROM platform\.ai_source/.test(s.sql)),
    ).toBe(false);
  });

  it("with nothing to store, nothing is removed: an empty list is a place without doc/, not an order to forget", async () => {
    const statements = [];
    pool(statements);
    const out = await ingest.ingestGlobal([], { prune: true });
    expect(out).toMatchObject({ total: 0, changed: 0, removed: 0 });
    expect(statements).toEqual([]);
  });

  it("a document that could not be stored is kept on the list, so its old copy is not pruned", async () => {
    const statements = [];
    pool(statements);
    mockEmbedBatch.mockImplementation(async () => []); // the vendor is away
    const out = await ingest.ingestGlobal(ITEMS, { prune: true });
    expect(out.notEmbedded).toBe(2);
    const prune = statements.find((s) =>
      /^DELETE FROM platform\.ai_source/.test(s.sql),
    );
    expect(prune.params[0]).toEqual([
      "doc:doc/OHADA_KB.md",
      "doc:doc/manual/hr-pay.md",
    ]);
  });
});

describe("a place that holds part of doc/ does not empty the corpus of the rest", () => {
  // Caught on a local copy on 24/12/2026, before any run on a server: the
  // production image carries the Help chapters (doc/manual) and none of the
  // other listed documents. A re-index inside it found forty of eighty-six,
  // and pruning to what was FOUND removed the other forty-six, the accounting
  // base among them.
  const statements = [];
  const CHAPTERS = [
    {
      kind: "doc",
      ref: "doc/manual/hr-pay.md",
      title: "doc/manual/hr-pay.md",
      content: "How a payroll run is made.",
    },
  ];
  const pruneOf = () =>
    statements.find((x) => /^DELETE FROM platform\.ai_source/.test(x.sql));

  beforeEach(() => {
    statements.length = 0;
    mockPoolQuery.mockReset();
    mockEmbedBatch.mockReset();
    mockEmbedBatch.mockImplementation(async (_c, texts) =>
      texts.map(() => [0.1, 0.2, 0.3]),
    );
    mockPoolQuery.mockImplementation(async (sql, params) => {
      statements.push({ sql: sql.replace(/\s+/g, " ").trim(), params });
      if (/INSERT INTO platform\.ai_source/.test(sql))
        return {
          rows: [{ ai_source_id: `src-${params[1]}`, content_hash: null }],
        };
      if (/INSERT INTO platform\.ai_document/.test(sql))
        return { rows: [{ ai_document_id: `doc-${params[2]}` }] };
      if (/SELECT count\(\*\)/.test(sql)) return { rows: [{ n: 0 }] };
      return { rows: [], rowCount: 0 };
    });
  });

  it("a listed document that was not found here is kept", async () => {
    const keep = documents.namedRefs().map((ref) => `doc:${ref}`);
    await ingest.ingestGlobal(CHAPTERS, { prune: true, keep });
    const kept = pruneOf().params[0];
    expect(kept).toContain("doc:doc/OHADA_KB.md");
    expect(kept).toContain("doc:doc/manual/hr-pay.md");
    for (const ref of keep) expect(kept).toContain(ref);
    // What is not listed still goes: it is in neither list.
    expect(kept).not.toContain("codebase:src/server.js");
  });

  it("where the chapters' folder could not be read, every stored chapter is kept too", async () => {
    await ingest.ingestGlobal(
      [
        {
          kind: "doc",
          ref: "doc/OHADA_KB.md",
          title: "doc/OHADA_KB.md",
          content: "Débours are not revenue.",
        },
      ],
      { prune: true, keep: [], keepPattern: documents.CHAPTER_REF },
    );
    expect(pruneOf().params[1]).toBe(documents.CHAPTER_REF);
  });

  it("listed means every name on the lists, whether or not its file is here", () => {
    const listed = documents.listed();
    for (const ref of documents.namedRefs()) expect(listed).toContain(ref);
    const chapters = documents.chapters();
    expect(chapters.read).toBe(true); // this checkout has them
    expect(chapters.refs.length).toBeGreaterThanOrEqual(20);
    for (const ref of chapters.refs) expect(listed).toContain(ref);
  });

  it("the script keeps what is listed, and the chapters where their folder was not read", () => {
    const src = fs
      .readFileSync(path.join(ROOT, "scripts/ai/reindex.js"), "utf8")
      .replace(/\s+/g, " ");
    expect(src).toContain(
      "keep: documents.listed().map((ref) => `doc:${ref}`),",
    );
    expect(src).toContain(
      "keepPattern: chapters.read ? null : documents.CHAPTER_REF,",
    );
  });
});

describe("a re-index that is cut short carries on at the next one", () => {
  // The deploy runs it under a time limit. A source's fingerprint used to be
  // written with its row, before the first passage, so a NEW document cut
  // while it was being written kept some of its passages under a fingerprint
  // that matched, and every later run read it as unchanged.
  /** The three tables, in memory, with a statement that can be made to fail. */
  function corpus() {
    const db = { sources: new Map(), documents: [], chunks: [], failOn: null };
    let id = 0;
    mockPoolQuery.mockImplementation(async (sql, params) => {
      if (db.failOn && db.failOn(sql, params)) throw new Error("cut");
      if (/INSERT INTO platform\.ai_source/.test(sql)) {
        const key = `${params[0]}:${params[1]}`;
        if (!db.sources.has(key))
          db.sources.set(key, {
            ai_source_id: `s${(id += 1)}`,
            content_hash: /content_hash/.test(sql.split("VALUES")[0])
              ? params[3]
              : null,
          });
        return { rows: [db.sources.get(key)] };
      }
      const byId = (sid) =>
        [...db.sources.values()].find((x) => x.ai_source_id === sid);
      if (/UPDATE platform\.ai_source SET content_hash=NULL/.test(sql)) {
        byId(params[0]).content_hash = null;
        return { rowCount: 1 };
      }
      if (/UPDATE platform\.ai_source SET content_hash=\$2/.test(sql)) {
        byId(params[0]).content_hash = params[1];
        return { rowCount: 1 };
      }
      if (/SELECT count\(\*\)::int AS n FROM platform\.ai_document/.test(sql))
        return {
          rows: [
            { n: db.documents.filter((d) => d.source === params[0]).length },
          ],
        };
      if (/DELETE FROM platform\.ai_document/.test(sql)) {
        const gone = db.documents
          .filter((d) => d.source === params[0])
          .map((d) => d.id);
        db.documents = db.documents.filter((d) => d.source !== params[0]);
        db.chunks = db.chunks.filter((c) => !gone.includes(c.doc));
        return { rowCount: gone.length };
      }
      if (/INSERT INTO platform\.ai_document/.test(sql)) {
        const doc = { id: `d${(id += 1)}`, source: params[0] };
        db.documents.push(doc);
        return { rows: [{ ai_document_id: doc.id }] };
      }
      if (/INSERT INTO platform\.ai_chunk/.test(sql)) {
        db.chunks.push({ doc: params[0], no: params[1] });
        return { rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    });
    return db;
  }
  // Long enough for several passages.
  const LONG = Array.from(
    { length: 400 },
    (_, i) =>
      `Paragraph ${i} of the guide, about the same thing as the others.`,
  ).join("\n\n");
  const ITEM = {
    kind: "doc",
    ref: "doc/OHADA_KB.md",
    title: "t",
    content: LONG,
  };

  beforeEach(() => {
    mockPoolQuery.mockReset();
    mockEmbedBatch.mockReset();
    mockEmbedBatch.mockImplementation(async (_c, texts) =>
      texts.map(() => [0.1, 0.2, 0.3]),
    );
  });

  it("guards itself: the document is several passages long", async () => {
    const db = corpus();
    await ingest.ingestGlobal([ITEM]);
    expect(db.chunks.length).toBeGreaterThan(2);
  });

  it("a new document cut while it is written is written again, whole", async () => {
    const whole = corpus();
    await ingest.ingestGlobal([ITEM]);
    const passages = whole.chunks.length;

    const db = corpus();
    let written = 0;
    db.failOn = (sql) =>
      /INSERT INTO platform\.ai_chunk/.test(sql) && (written += 1) > 2;
    const cut = await ingest.ingestGlobal([ITEM]);
    expect(cut.failed).toHaveLength(1);
    expect(db.chunks.length).toBe(2); // some of it is stored
    // ...and nothing says it is whole.
    expect(db.sources.get("doc:doc/OHADA_KB.md").content_hash).toBeNull();

    db.failOn = null;
    const next = await ingest.ingestGlobal([ITEM]);
    expect(next).toMatchObject({ changed: 1, failed: [] });
    expect(db.documents).toHaveLength(1);
    expect(db.chunks.length).toBe(passages);
    expect(db.sources.get("doc:doc/OHADA_KB.md").content_hash).toMatch(
      /^[0-9a-f]{64}$/,
    );
    // And a third run has nothing to do.
    expect(await ingest.ingestGlobal([ITEM])).toMatchObject({ changed: 0 });
  });

  it("a changed document cut while it is rewritten is not taken for either version", async () => {
    const db = corpus();
    await ingest.ingestGlobal([ITEM]);
    const first = db.sources.get("doc:doc/OHADA_KB.md").content_hash;
    let written = 0;
    db.failOn = (sql) =>
      /INSERT INTO platform\.ai_chunk/.test(sql) && (written += 1) > 1;
    await ingest.ingestGlobal([{ ...ITEM, content: `${LONG}\n\nOne more.` }]);
    expect(db.sources.get("doc:doc/OHADA_KB.md").content_hash).toBeNull();
    // Even if the text goes back to what it was, the half-written copy is redone.
    db.failOn = null;
    const back = await ingest.ingestGlobal([ITEM]);
    expect(back.changed).toBe(1);
    expect(db.sources.get("doc:doc/OHADA_KB.md").content_hash).toBe(first);
  });

  it("with the embeddings service away, the stored copy and its fingerprint are left alone", async () => {
    const db = corpus();
    await ingest.ingestGlobal([ITEM]);
    const before = {
      hash: db.sources.get("doc:doc/OHADA_KB.md").content_hash,
      chunks: db.chunks.length,
    };
    mockEmbedBatch.mockImplementation(async () => []);
    const out = await ingest.ingestGlobal([
      { ...ITEM, content: `${LONG}\n\nOne more.` },
    ]);
    expect(out.notEmbedded).toBe(1);
    expect(db.sources.get("doc:doc/OHADA_KB.md").content_hash).toBe(
      before.hash,
    );
    expect(db.chunks.length).toBe(before.chunks);
  });
});

describe("only a listed document is handed out, re-index or not", () => {
  // A corpus filled before the list existed holds every file of doc/. The
  // search reads by the same list, so those stop being handed out when this
  // ships, not when someone next re-indexes.
  const retrievalSrc = fs.readFileSync(
    path.join(ROOT, "src/services/ai/retrieval.service.js"),
    "utf8",
  );

  it("the rule, for one ref", () => {
    expect(documents.isListed("doc/OHADA_KB.md")).toBe(true);
    expect(documents.isListed("doc/manual/hr-pay.md")).toBe(true);
    expect(documents.isListed("doc/manual/hr-pay.fr.md")).toBe(true);
    expect(documents.isListed("doc/manual/README.md")).toBe(false);
    expect(documents.isListed("doc/manual/videos/anything.md")).toBe(false);
    expect(documents.isListed("doc/SOME_SECURITY_AUDIT.md")).toBe(false);
    expect(documents.isListed("src/app.js")).toBe(false);
    expect(
      documents.isListed("ui-screen:client/src/features/hr/PayrollPage.tsx"),
    ).toBe(false);
  });

  it("everything collected passes it, and nothing else in doc/ does", () => {
    for (const it of collected.items)
      expect(documents.isListed(it.ref)).toBe(true);
    const top = fs
      .readdirSync(path.join(ROOT, "doc"))
      .filter((n) => n.endsWith(".md"));
    const refs = new Set(collected.items.map((i) => i.ref));
    for (const n of top)
      expect(documents.isListed(`doc/${n}`)).toBe(refs.has(`doc/${n}`));
  });

  it("the shared search asks for exactly that", () => {
    const sql = retrievalSrc
      .slice(
        retrievalSrc.indexOf("const GLOBAL_SEARCH"),
        retrievalSrc.indexOf("async function tenantKinds"),
      )
      .replace(/\s+/g, " ");
    expect(sql).toContain(
      "AND (d.ref = ANY($4) OR (d.ref ~ $5 AND NOT d.ref = ANY($6)))",
    );
    expect(retrievalSrc).toContain(
      "[qvec, width, KNOWLEDGE_KINDS, documents.namedRefs(), documents.CHAPTER_REF, documents.notChapterRefs()]",
    );
    // What it is given is the list itself.
    expect(documents.namedRefs()).toEqual(
      [...documents.PRODUCT, ...documents.DEVELOPER].map((n) => `doc/${n}`),
    );
    expect(documents.notChapterRefs()).toEqual(["doc/manual/README.md"]);
    expect(
      new RegExp(documents.CHAPTER_REF).test("doc/manual/hr-pay.fr.md"),
    ).toBe(true);
  });
});

describe("the re-index script", () => {
  const src = fs.readFileSync(path.join(ROOT, "scripts/ai/reindex.js"), "utf8");

  it("stores documents only, written without a company's name, and prunes the rest", () => {
    expect(src).toMatch(/documents\.collect\(\{ names: tenantNames\(\) \}\)/);
    expect(src).toMatch(/ingest\.ingestGlobal\(items, \{\s+prune: true,/);
    expect(src).not.toMatch(
      /codebase|buildSchemaCards|platform_schema|ui-screen/,
    );
  });

  it("refuses to touch the corpus where it finds no document", () => {
    const guard = src.indexOf("if (!items.length) {");
    expect(guard).toBeGreaterThan(-1);
    expect(guard).toBeLessThan(src.indexOf("ingest.ingestGlobal(items"));
    expect(src.slice(guard, src.indexOf("ingest.ingestGlobal(items"))).toMatch(
      /return;/,
    );
  });
});
