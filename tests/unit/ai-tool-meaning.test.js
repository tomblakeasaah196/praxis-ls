"use strict";
/**
 * Praxis AI's tools by meaning (services/ai/tool-meaning.js, the worker's
 * `ai-tool-index` tick, platform migration 0151).
 *
 * Pinned here:
 *   · the tick embeds each tool's text once, costs no vendor call when nothing
 *     changed, and drops what no tool says any more;
 *   · a lookup maps the stored hashes back to this release's tools, best
 *     first, and stops at the floor;
 *   · nothing here can fail a turn: no vendor, no vector, a short question or
 *     a database that does not answer all mean "the words choose alone";
 *   · the question is never embedded here (the turn's own vector is reused),
 *     never stored and never logged.
 */

const mockState = {
  model: "test-embed",
  rows: new Map(),
  embedBatch: null,
  failQuery: null,
  sql: [],
};
const mockWarn = jest.fn();

jest.mock("../../src/config/logger", () => ({
  logger: {
    error: jest.fn(),
    warn: (...a) => mockWarn(...a),
    info: jest.fn(),
    debug: jest.fn(),
  },
}));
jest.mock("../../src/services/ai/embeddings.service", () => ({
  dim: 1536,
  currentModel: async () => mockState.model,
  embedOne: jest.fn(async () => {
    throw new Error("a question must never be embedded here");
  }),
  embedBatch: (...a) => mockState.embedBatch(...a),
}));
// The platform table, in memory: text_hash|model → { hash, model, sim }.
jest.mock("../../src/services/platform/db", () => ({
  query: jest.fn(async (sql, params) => {
    mockState.sql.push(sql);
    if (mockState.failQuery) throw mockState.failQuery;
    const rows = [...mockState.rows.values()];
    if (
      /^SELECT text_hash FROM platform\.ai_tool_passage WHERE model = \$1/.test(
        sql,
      )
    ) {
      return {
        rows: rows
          .filter((r) => r.model === params[0])
          .map((r) => ({ text_hash: r.hash })),
      };
    }
    if (/INSERT INTO platform\.ai_tool_passage/.test(sql)) {
      for (let i = 1; i < params.length; i += 2) {
        const key = `${params[i]}|${params[0]}`;
        if (!mockState.rows.has(key))
          mockState.rows.set(key, {
            hash: params[i],
            model: params[0],
            sim: 0.5,
          });
      }
      return { rowCount: (params.length - 1) / 2 };
    }
    if (
      /DELETE FROM platform\.ai_tool_passage WHERE model = \$1 AND NOT/.test(
        sql,
      )
    ) {
      let n = 0;
      for (const [k, r] of mockState.rows)
        if (r.model === params[0] && !params[1].includes(r.hash)) {
          mockState.rows.delete(k);
          n += 1;
        }
      return { rowCount: n };
    }
    if (/DELETE FROM platform\.ai_tool_passage WHERE model <> \$1/.test(sql)) {
      let n = 0;
      for (const [k, r] of mockState.rows)
        if (r.model !== params[0]) {
          mockState.rows.delete(k);
          n += 1;
        }
      return { rowCount: n };
    }
    if (
      /SELECT text_hash, 1 - \(embedding <=> \$1::vector\) AS similarity/.test(
        sql,
      )
    ) {
      return {
        rows: rows
          .filter((r) => r.model === params[1])
          .sort((a, b) => b.sim - a.sim)
          .map((r) => ({ text_hash: r.hash, similarity: r.sim })),
      };
    }
    throw new Error(`unexpected statement: ${sql}`);
  }),
}));

const fs = require("fs");
const path = require("path");
const toolMeaning = require("../../src/services/ai/tool-meaning");
const embeddings = require("../../src/services/ai/embeddings.service");

const VEC = new Array(1536).fill(0.01);
const UNITS = toolMeaning.units();
const hashOfKey = (key) =>
  toolMeaning.hashOf(UNITS.find((u) => u.key === key).text);

beforeEach(() => {
  mockState.model = "test-embed";
  mockState.rows.clear();
  mockState.failQuery = null;
  mockState.sql = [];
  mockState.embedBatch = async (_c, texts) => texts.map(() => VEC);
  mockWarn.mockReset();
  embeddings.embedOne.mockClear();
});

describe("what is embedded", () => {
  it("is every tool the assistant may be handed, said in both languages", () => {
    expect(UNITS.length).toBeGreaterThan(300);
    const dn = UNITS.find((u) => u.key === "list_delivery_notes");
    expect(dn.text).toMatch(/delivery notes/i);
    expect(dn.text).toMatch(/Bons de livraison/);
    expect(new Set(UNITS.map((u) => u.key)).size).toBe(UNITS.length);
  });

  it("is short: the whole catalogue is a few cents at most, once", () => {
    const chars = UNITS.reduce((n, u) => n + u.text.length, 0);
    expect(chars).toBeLessThan(600000); // about 150,000 tokens
    for (const u of UNITS) expect(u.text.length).toBeLessThanOrEqual(2000);
  });
});

describe("the ai-tool-index tick", () => {
  it("embeds every text once, costs no vendor call when nothing changed, and drops what no tool says", async () => {
    let sent = 0;
    mockState.embedBatch = async (_c, texts) => {
      sent += texts.length;
      return texts.map(() => VEC);
    };
    const distinct = new Set(UNITS.map((u) => toolMeaning.hashOf(u.text))).size;

    const first = await toolMeaning.refresh();
    expect(first).toMatchObject({
      model: "test-embed",
      tools: distinct,
      embedded: distinct,
      missing: 0,
      dropped: 0,
    });
    expect(sent).toBe(distinct);

    sent = 0;
    expect(await toolMeaning.refresh()).toMatchObject({
      embedded: 0,
      dropped: 0,
    });
    expect(sent).toBe(0);

    mockState.rows.set("stale|test-embed", {
      hash: "0".repeat(64),
      model: "test-embed",
      sim: 0.9,
    });
    mockState.rows.set("old|other-model", {
      hash: "1".repeat(64),
      model: "other-model",
      sim: 0.9,
    });
    expect((await toolMeaning.refresh()).dropped).toBe(2);
  });

  it("does nothing without an embeddings vendor", async () => {
    mockState.model = null;
    expect(await toolMeaning.refresh()).toEqual({
      skipped: "no embeddings vendor",
    });
    expect(mockState.sql).toEqual([]);
  });

  it("a vendor that stops half way keeps what is in, and keeps the other model's vectors until this one is whole", async () => {
    mockState.rows.set("old|other-model", {
      hash: "1".repeat(64),
      model: "other-model",
      sim: 0.9,
    });
    let calls = 0;
    mockState.embedBatch = async (_c, texts) => {
      calls += 1;
      return calls === 1 ? texts.map(() => VEC) : [];
    };
    const out = await toolMeaning.refresh();
    expect(out.embedded).toBe(64);
    expect(out.missing).toBeGreaterThan(0);
    expect(mockState.rows.has("old|other-model")).toBe(true);
    // The next tick carries on from what is in.
    mockState.embedBatch = async (_c, texts) => texts.map(() => VEC);
    const next = await toolMeaning.refresh();
    expect(next.missing).toBe(0);
    expect(mockState.rows.has("old|other-model")).toBe(false);
  });

  it("a vector of the wrong size is not stored", async () => {
    mockState.embedBatch = async (_c, texts) => texts.map(() => [0.1, 0.2]);
    const out = await toolMeaning.refresh();
    expect(out.embedded).toBe(0);
    expect(mockState.rows.size).toBe(0);
  });
});

describe("nearest: the tools nearest a question", () => {
  const seed = (key, sim) =>
    mockState.rows.set(`${hashOfKey(key)}|test-embed`, {
      hash: hashOfKey(key),
      model: "test-embed",
      sim,
    });

  it("maps the stored hashes back to this release's tools, best first", async () => {
    seed("list_delivery_notes", 0.61);
    seed("get_delivery_note", 0.58);
    seed("list_payroll_runs", 0.22);
    expect(
      await toolMeaning.nearest(VEC, "le bon de livraison de ce dossier"),
    ).toEqual([
      "list_delivery_notes",
      "get_delivery_note",
      "list_payroll_runs",
    ]);
  });

  it("stops at the floor: the closest thing there is is not always a match", async () => {
    seed("list_delivery_notes", 0.61);
    seed("list_payroll_runs", toolMeaning.MIN_SIMILARITY - 0.01);
    expect(
      await toolMeaning.nearest(VEC, "le bon de livraison de ce dossier"),
    ).toEqual(["list_delivery_notes"]);
  });

  it("a hash no tool of this release says is ignored", async () => {
    mockState.rows.set("gone|test-embed", {
      hash: "a".repeat(64),
      model: "test-embed",
      sim: 0.9,
    });
    seed("list_delivery_notes", 0.5);
    expect(
      await toolMeaning.nearest(VEC, "le bon de livraison de ce dossier"),
    ).toEqual(["list_delivery_notes"]);
  });

  it("reads only the current model's vectors, exactly, with no question in the statement", async () => {
    seed("list_delivery_notes", 0.5);
    await toolMeaning.nearest(VEC, "le bon de livraison de ce dossier");
    const sql = mockState.sql[mockState.sql.length - 1].replace(/\s+/g, " ");
    expect(sql).toMatch(
      /FROM platform\.ai_tool_passage WHERE model = \$2 ORDER BY embedding <=> \$1::vector LIMIT \d+/,
    );
    expect(sql).not.toMatch(/livraison/);
  });

  it.each([
    [
      "no vector (the turn skipped the knowledge search)",
      null,
      "le bon de livraison de ce dossier",
    ],
    [
      "an empty vector (no embeddings vendor)",
      [],
      "le bon de livraison de ce dossier",
    ],
    ["a question that says too little", VEC, "oui"],
    ["only little words", VEC, "ok, how do I do it"],
  ])(
    "answers null for %s, without touching the database",
    async (_why, vec, q) => {
      expect(await toolMeaning.nearest(vec, q)).toBeNull();
      expect(mockState.sql).toEqual([]);
    },
  );

  it("answers null when nothing is stored yet (before the first tick)", async () => {
    expect(
      await toolMeaning.nearest(VEC, "le bon de livraison de ce dossier"),
    ).toBeNull();
  });

  it("answers null without a vendor", async () => {
    mockState.model = null;
    expect(
      await toolMeaning.nearest(VEC, "le bon de livraison de ce dossier"),
    ).toBeNull();
  });

  it("a database that does not answer never fails the turn, and the question is not logged", async () => {
    mockState.failQuery = Object.assign(
      new Error('relation "platform.ai_tool_passage" does not exist'),
      { code: "42P01" },
    );
    expect(
      await toolMeaning.nearest(VEC, "le bon de livraison de ce dossier"),
    ).toBeNull();
    expect(mockWarn).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(mockWarn.mock.calls[0])).not.toMatch(/livraison/);
  });

  it("never embeds the question itself: the turn's own vector is the one used", async () => {
    seed("list_delivery_notes", 0.5);
    await toolMeaning.nearest(VEC, "le bon de livraison de ce dossier");
    expect(embeddings.embedOne).not.toHaveBeenCalled();
  });
});

describe("the worker runs the tick, and the table has no vector index", () => {
  const read = (rel) =>
    fs.readFileSync(path.join(__dirname, "../..", rel), "utf8");

  it("is registered at boot and every fifteen minutes", () => {
    const workers = read("src/jobs/workers.js");
    expect(workers).toMatch(
      /\{ name: "ai-tool-index", concurrency: 1, handler: require\("\.\/handlers\/ai-tool-index"\) \}/,
    );
    expect(workers).toMatch(/enqueue\("ai-tool-index", "boot"/);
    expect(workers).toMatch(
      /enqueue\("ai-tool-index", "tick", \{\}, \{ repeat: \{ every: 15 \* 60 \* 1000 \}/,
    );
  });

  it("the migration creates the table, without an approximate index to miss with", () => {
    const sql = read("migrations/platform/0151_ai_tool_passage.sql");
    const up = sql
      .split("-- DOWN")[0]
      .split("\n")
      .filter((l) => !l.trim().startsWith("--"))
      .join("\n");
    expect(up).toMatch(/CREATE TABLE IF NOT EXISTS platform\.ai_tool_passage/);
    expect(up).not.toMatch(/CREATE INDEX/);
    expect(up).not.toMatch(/ivfflat|hnsw/);
  });
});
