"use strict";
/**
 * Praxis AI's company memory against a REAL database.
 *
 * ── WHY IT NEEDS ONE ────────────────────────────────────────────────────────
 *
 * On 23/12/2026 the 36 lookups that built the memory were run against a freshly
 * provisioned company: 26 did not run (a table or a column that does not
 * exist), and the first failure stopped the rest, so no company had a card. The
 * unit suite beside them tested each card function with a hand-made row and
 * never the statement that fetches the row, and a mock answers any statement.
 * Only a database says whether `c.trading_name` is there.
 *
 * tests/unit/ai-memory-lookups.test.js checks the same statements against the
 * migrations, with no database, on every run. This file is the other half: the
 * schema as it really is after every migration has been applied, which is what
 * CI's `migrations` job provisions. It self-skips without DATABASE_URL, and CI
 * checks BY NAME that it did not (.github/workflows/ci.yaml), because a suite
 * that skips is how the last one went dark.
 *
 * ── WHAT IT PROVES ──────────────────────────────────────────────────────────
 *
 *   1. every lookup's table is there and its statement runs: none is skipped,
 *      none fails;
 *   2. inside a transaction, one broken lookup does not poison the next (the
 *      savepoint is real SQL, and a mock cannot tell);
 *   3. a refresh writes the cards, and a second one finds every card unchanged
 *      and embeds nothing: the fingerprint Postgres computes over the stored
 *      chunks IS the one the service computes over a card;
 *   4. a refresh removes retired kinds and leaves mail threads alone;
 *   5. the search finds a card by its own words once the table has statistics
 *      (the approximate index does not get to answer), reads only the kinds it
 *      is given, and reads nothing when the company's memory is off.
 *
 * Everything runs in ONE transaction that is rolled back, so the tenant
 * database is left exactly as it was found. The embeddings vendor is replaced
 * by a deterministic stand-in: no network, no cost.
 */
const hasDb = !!process.env.DATABASE_URL;
const d = hasDb ? describe : describe.skip;

const mockEmbedBatch = jest.fn();
const mockEmbedOne = jest.fn();
jest.mock("../../src/services/ai/embeddings.service", () => ({
  embedBatch: (...a) => mockEmbedBatch(...a),
  embedOne: (...a) => mockEmbedOne(...a),
}));
// The global corpus lives in the platform database, which this suite does not open.
jest.mock("../../src/services/platform/db", () => ({ query: jest.fn(async () => ({ rows: [] })), getPool: jest.fn() }));

const crypto = require("crypto");

/** A unit vector of the memory's width, the same for the same text. */
function vectorOf(text) {
  const out = new Array(1536);
  let seed = crypto.createHash("sha256").update(String(text)).digest();
  for (let i = 0; i < 1536; i += 1) {
    if (i % 32 === 0 && i > 0) seed = crypto.createHash("sha256").update(seed).digest();
    out[i] = (seed[i % 32] - 127.5) / 127.5;
  }
  const norm = Math.sqrt(out.reduce((n, v) => n + v * v, 0)) || 1;
  return out.map((v) => Number((v / norm).toFixed(6)));
}

d("the company memory, against the real schema", () => {
  const { Client } = require("pg");
  const entityCards = require("../../src/services/ai/knowledge/entity-cards");
  const ingest = require("../../src/services/ai/ingest.service");
  const { retrieve } = require("../../src/services/ai/retrieval.service");

  const { BUILDERS, buildEntityCards } = entityCards;
  let client;

  const setMemory = (state) => client.query(
    `INSERT INTO feature_state (feature_key, state, source) VALUES ('ai.vectorization', $1, 'override')
     ON CONFLICT (feature_key) DO UPDATE SET state = EXCLUDED.state, source = EXCLUDED.source`,
    [state],
  );
  const stored = async () => (await client.query("SELECT source_kind, source_ref FROM ai_document ORDER BY source_ref")).rows;
  const seedOld = async (ref, text) => {
    const { rows } = await client.query(
      "INSERT INTO ai_document (source_kind, source_ref, title, confidentiality) VALUES ($1,$2,$2,'normal') RETURNING ai_document_id",
      [ref.split(":")[0], ref],
    );
    await client.query(
      "INSERT INTO ai_chunk (ai_document_id, chunk_no, content, embedding, token_count) VALUES ($1,0,$2,$3::vector,1)",
      [rows[0].ai_document_id, text, `[${vectorOf(text).join(",")}]`],
    );
  };

  beforeAll(async () => {
    client = new Client({ connectionString: process.env.DATABASE_URL });
    await client.connect();
    await client.query("BEGIN");
    // An empty memory to start from, whatever this database held (rolled back
    // with everything else): the passes below then say exactly what they wrote.
    await client.query("DELETE FROM ai_document");
  });

  afterAll(async () => {
    if (!client) return;
    await client.query("ROLLBACK");
    await client.end();
  });

  beforeEach(() => {
    mockEmbedBatch.mockReset();
    mockEmbedBatch.mockImplementation(async (_c, texts) => texts.map(vectorOf));
    mockEmbedOne.mockReset();
    mockEmbedOne.mockImplementation(async (_c, text) => vectorOf(text));
  });

  /* ── 1. Every lookup, as the database sees it ──────────────────────────── */

  it.each(BUILDERS.map((b) => [b.key, b]))("%s: its table is there and its statement runs", async (_key, b) => {
    const { lookups } = await buildEntityCards(client, { builders: [b], limitPerEntity: 50 });
    expect(lookups).toHaveLength(1);
    // "skipped" would mean the table this lookup is keyed on does not exist:
    // on a fully migrated tenant that is a lookup naming the wrong table.
    expect({ key: lookups[0].key, status: lookups[0].status, error: lookups[0].error })
      .toEqual({ key: b.key, status: "ok", error: null });
  });

  it("every card a lookup makes here has a ref of its kind, a title and words", async () => {
    const { cards } = await buildEntityCards(client, { limitPerEntity: 50 });
    const kinds = new Set(BUILDERS.map((b) => b.kind));
    for (const c of cards) {
      expect(kinds.has(c.ref.split(":")[0])).toBe(true);
      expect(c.ref).not.toMatch(/:(undefined|null)?$/);
      expect(String(c.title).length).toBeGreaterThan(0);
      expect(String(c.text).length).toBeGreaterThan(0);
    }
    expect(new Set(cards.map((c) => c.ref)).size).toBe(cards.length);
  });

  /* ── 2. One broken lookup, in a real transaction ───────────────────────── */

  it("a lookup that reads a column that is not there is reported, and the ones after it still run", async () => {
    const broken = {
      key: "client_master", kind: "broken", permission: "MOD-03:view",
      sql: "SELECT c.zz_not_a_column FROM client_master c LIMIT $1",
      card: () => ({ ref: "broken:x", title: "x", text: "x", confidentiality: "normal" }),
    };
    const good = BUILDERS.find((b) => b.key === "chart_of_accounts");

    const { lookups } = await buildEntityCards(client, { builders: [good, broken, good, BUILDERS[0]], limitPerEntity: 5 });

    expect(lookups.map((l) => l.status)).toEqual(["ok", "failed", "ok", "ok"]);
    expect(lookups[1].error).toMatch(/zz_not_a_column/);
    // Without the savepoint this is where Postgres answers 25P02: "current
    // transaction is aborted, commands ignored until end of transaction block".
    expect((await client.query("SELECT 1 AS alive")).rows[0].alive).toBe(1);
  });

  /* ── 3 and 4. A refresh ────────────────────────────────────────────────── */

  it("memory off: a refresh reads nothing and removes nothing", async () => {
    await setMemory("off");
    await seedOld("payroll:kept-while-off", "old payroll card");
    expect(await ingest.refreshTenantMemory(client)).toEqual({ skipped: "ai.vectorization off" });
    expect((await stored()).map((r) => r.source_ref)).toContain("payroll:kept-while-off");
    expect(mockEmbedBatch).not.toHaveBeenCalled();
  });

  it("memory on: the first pass writes the cards, removes retired kinds, and leaves mail threads", async () => {
    await setMemory("on");
    await seedOld("journal_entry:JE-OLD", "old journal entry card");
    await seedOld("schema:employee", "old table structure card");
    await seedOld("email_thread:t-kept", "Subject: storage charges");

    const r = await ingest.refreshTenantMemory(client);

    expect(r.lookups.map((l) => [l.key, l.status])).toEqual(BUILDERS.map((b) => [b.key, "ok"]));
    expect(r.failed).toEqual([]);
    // A provisioned company has its chart of accounts before it has anything else.
    expect(r.cards).toBeGreaterThan(0);
    expect(r.written).toBe(r.cards);
    expect(r.unchanged).toBe(0);
    expect(r.removed).toBeGreaterThanOrEqual(3); // payroll (from the test above), journal_entry, schema

    const refs = (await stored()).map((x) => x.source_ref);
    expect(refs).toContain("email_thread:t-kept");
    expect(refs.filter((x) => /^(payroll|journal_entry|schema):/.test(x))).toEqual([]);
    expect(refs.filter((x) => !x.startsWith("email_thread:")).length).toBe(r.cards);
    const nulls = await client.query("SELECT count(*)::int AS n FROM ai_chunk WHERE embedding IS NULL");
    expect(nulls.rows[0].n).toBe(0);
  });

  it("the second pass finds every card unchanged and embeds nothing", async () => {
    const before = await client.query("SELECT ai_document_id FROM ai_document ORDER BY ai_document_id");

    const r = await ingest.refreshTenantMemory(client);

    expect(r.written).toBe(0);
    expect(r.unchanged).toBe(r.cards);
    expect(r.unchanged).toBeGreaterThan(0);
    expect(r.removed).toBe(0);
    expect(r.tokens).toBe(0);
    expect(mockEmbedBatch).not.toHaveBeenCalled();
    const after = await client.query("SELECT ai_document_id FROM ai_document ORDER BY ai_document_id");
    expect(after.rows).toEqual(before.rows);
  });

  it("the vendor going down changes nothing that is stored", async () => {
    // One card made stale by hand, so the pass has something to embed.
    const { rows } = await client.query(
      `UPDATE ai_chunk SET content = content || ' (stale)'
        WHERE ai_chunk_id = (SELECT c.ai_chunk_id FROM ai_chunk c JOIN ai_document d ON d.ai_document_id = c.ai_document_id
                              WHERE d.source_kind = 'account' ORDER BY d.source_ref LIMIT 1)
        RETURNING ai_document_id, content`,
    );
    expect(rows).toHaveLength(1);
    mockEmbedBatch.mockResolvedValue([]);

    const r = await ingest.refreshTenantMemory(client);

    expect(r.written).toBe(0);
    expect(r.removed).toBe(0);
    expect(r.failed).toHaveLength(1);
    const still = await client.query("SELECT content FROM ai_chunk WHERE ai_document_id = $1", [rows[0].ai_document_id]);
    expect(still.rows[0].content).toBe(rows[0].content);

    // And the next pass, with the vendor back, repairs exactly that one card.
    mockEmbedBatch.mockReset();
    mockEmbedBatch.mockImplementation(async (_c, texts) => texts.map(vectorOf));
    const again = await ingest.refreshTenantMemory(client);
    expect(again.written).toBe(1);
    expect(again.failed).toEqual([]);
    expect(mockEmbedBatch).toHaveBeenCalledTimes(1);
  });

  /* ── 5. The search ─────────────────────────────────────────────────────── */

  /**
   * The index on the stored vectors (ivfflat, 100 lists) was created by 0400 on
   * an empty table, so it reads one list in a hundred of lists drawn from no
   * data. Once Postgres has statistics for the table it prefers that index, and
   * the old `ORDER BY embedding <=> $1 LIMIT n` then missed nearly every card
   * (measured 24/12/2026: none of the five nearest, for six questions out of
   * six). ANALYZE is what autovacuum does on its own a little after a first
   * fill, which is why a memory that had just been filled looked fine.
   *
   * Whether the planner takes the index depends on sizes and statistics this
   * test does not control, so it is PUSHED to: with sequential scans priced
   * out, a statement the index can answer is answered by it. The search must
   * be right anyway, because it gives the index nothing it can answer.
   */
  it("returns the nearest cards exactly, even when the planner would rather use the vector index", async () => {
    await client.query("ANALYZE ai_chunk");
    await client.query("ANALYZE ai_document");
    await client.query("SET LOCAL enable_seqscan = off");
    await client.query("SET LOCAL enable_bitmapscan = off");

    // The truth, computed here: every stored card scored against the question.
    const { rows } = await client.query(
      `SELECT d.source_ref, c.embedding::text AS embedding
         FROM ai_document d JOIN ai_chunk c ON c.ai_document_id = d.ai_document_id
        WHERE d.source_kind = ANY($1)`,
      [entityCards.KINDS],
    );
    expect(rows.length).toBeGreaterThan(20);
    const all = rows.map((r) => ({ ref: r.source_ref, vec: JSON.parse(r.embedding) }));
    const cosine = (a, b) => {
      let dot = 0; let na = 0; let nb = 0;
      for (let i = 0; i < a.length; i += 1) { dot += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i]; }
      return dot / (Math.sqrt(na) * Math.sqrt(nb));
    };

    // Plain questions, none of them a card's own words: a card's own vector
    // always lands in the list the index reads, which would prove nothing.
    const questions = ["which haulier did we use last month", "where is the timber shipment", "port handling charge", "who do we invoice in Kribi", "bank fees", "new prospect from the trade fair"];
    for (const q of questions) {
      const qv = vectorOf(q);
      const nearest = all.map((c) => ({ ref: c.ref, sim: cosine(qv, c.vec) })).sort((x, y) => y.sim - x.sim).slice(0, 5).map((c) => c.ref);
      const hits = await retrieve({ query: q, tenantClient: client, kinds: entityCards.KINDS, k: 5, kbBudget: 0, minSim: -1 });
      expect({ q, found: hits.map((h) => h.ref).sort() }).toEqual({ q, found: [...nearest].sort() });
    }

    await client.query("SET LOCAL enable_seqscan = on");
    await client.query("SET LOCAL enable_bitmapscan = on");
  });

  it("the search returns only the kinds it is given", async () => {
    const accounts = await retrieve({ query: "OHADA account", tenantClient: client, kinds: ["account"], k: 6, minSim: -1 });
    expect(accounts.length).toBeGreaterThan(0);
    expect([...new Set(accounts.map((h) => h.kind))]).toEqual(["account"]);

    const mail = await retrieve({ query: "storage charges", tenantClient: client, kinds: ["email_thread"], k: 6, minSim: -1 });
    expect(mail.map((h) => h.ref)).toEqual(["email_thread:t-kept"]);

    expect(await retrieve({ query: "OHADA account", tenantClient: client, kinds: [], k: 6, minSim: -1 })).toEqual([]);
    // No reader and no kinds named: nothing of the company is read.
    expect(await retrieve({ query: "OHADA account", tenantClient: client, k: 6, minSim: -1 })).toEqual([]);
  });

  it("memory switched off again: what is stored is no longer read", async () => {
    await setMemory("off");
    expect(await retrieve({ query: "OHADA account", tenantClient: client, kinds: ["account"], k: 6, minSim: -1 })).toEqual([]);
  });
});
