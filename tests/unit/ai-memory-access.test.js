"use strict";
/**
 * Who is handed what from the company memory (services/ai/memory-access.js,
 * services/ai/retrieval.service.js).
 *
 * Until 23/12/2026 the only check was the card's confidentiality tag, and every
 * caller had the same one ("normal"): a person with no right on clients was
 * handed client cards in the prompt that tells the model to ground its answer
 * in them, while the tools beside them refused that same person. And the
 * memory was read whatever the company's switch said.
 *
 * Pinned here:
 *   · a kind of card reaches a reader only when the authorisation rule the
 *     tools use would let them run a read on that module (grants, the CEO
 *     rule, a module switched off for the company);
 *   · no reader, no company cards;
 *   · memory off for the company: its memory is not queried at all;
 *   · mail threads are searched only by a caller that names that kind, never
 *     by the assistant's own grounding.
 */

const mockGetGrants = jest.fn();
const mockOffModuleKeys = jest.fn();
const mockEmbedOne = jest.fn();
jest.mock("../../src/shared/cache/identity-cache", () => ({ getGrants: (...a) => mockGetGrants(...a) }));
jest.mock("../../src/shared/http/feature-modules", () => ({ offModuleKeys: (...a) => mockOffModuleKeys(...a) }));
jest.mock("../../src/services/ai/embeddings.service", () => ({ embedOne: (...a) => mockEmbedOne(...a), embedBatch: jest.fn() }));
jest.mock("../../src/services/platform/db", () => ({ query: jest.fn(async () => ({ rows: [] })) }));
jest.mock("../../src/config/logger", () => ({
  logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn() },
}));

const fs = require("fs");
const path = require("path");
const memoryAccess = require("../../src/services/ai/memory-access");
const actionAuthz = require("../../src/services/ai/action-authz");
const { retrieve } = require("../../src/services/ai/retrieval.service");
const { KINDS } = require("../../src/services/ai/knowledge/entity-cards");

const ROOT = path.join(__dirname, "..", "..");

/** A role that may read exactly `modules`. */
const grantsOn = (...modules) => async (_client, { module }) => (modules.includes(module) ? [{ can_read: true }] : []);

/** A tenant connection: the memory switch, and the vector search. */
function tenantClient({ vectorization = "on", rows = [] } = {}) {
  const c = { searches: [] };
  c.query = jest.fn(async (sql, params) => {
    if (/FROM feature_state/.test(sql)) return { rows: vectorization ? [{ state: vectorization }] : [] };
    if (/\bai_chunk\b/.test(sql)) {
      c.searches.push({ sql, params });
      return { rows };
    }
    throw new Error(`unexpected statement: ${sql}`);
  });
  return c;
}

const CEO = { user_id: "u-ceo", role_ids: ["r-ceo"], is_ceo: true };
const STAFF = { user_id: "u-1", role_ids: ["r-1"], is_ceo: false };

beforeEach(() => {
  mockGetGrants.mockReset();
  mockGetGrants.mockResolvedValue([]);
  mockOffModuleKeys.mockReset();
  mockOffModuleKeys.mockResolvedValue([]);
  mockEmbedOne.mockReset();
  mockEmbedOne.mockResolvedValue([0.1, 0.2, 0.3]);
});

describe("readableKinds: a card follows the rule its record's tools follow", () => {
  it("nobody signed in is handed nothing", async () => {
    expect(await memoryAccess.readableKinds(tenantClient(), null)).toEqual([]);
    expect(await memoryAccess.readableKinds(null, CEO)).toEqual([]);
  });

  it("the CEO is handed every kind", async () => {
    expect(await memoryAccess.readableKinds(tenantClient(), CEO)).toEqual(KINDS);
  });

  it("a person with no grant at all is handed none", async () => {
    expect(await memoryAccess.readableKinds(tenantClient(), STAFF)).toEqual([]);
  });

  it("a person is handed exactly the kinds whose module they may read", async () => {
    mockGetGrants.mockImplementation(grantsOn("MOD-03"));
    expect(await memoryAccess.readableKinds(tenantClient(), STAFF)).toEqual(["client"]);

    mockGetGrants.mockImplementation(grantsOn("MOD-29", "MOD-05"));
    expect(await memoryAccess.readableKinds(tenantClient(), STAFF)).toEqual(["dossier", "dict"]);

    // Our own companies and their registrations are one module, so one right.
    mockGetGrants.mockImplementation(grantsOn("MOD-01"));
    expect(await memoryAccess.readableKinds(tenantClient(), STAFF)).toEqual(["entity", "entity-registration"]);
  });

  it("a right other than view does not open a card", async () => {
    mockGetGrants.mockImplementation(async (_c, { module }) => (module === "MOD-03" ? [{ can_read: false, can_create: true, can_update: true }] : []));
    expect(await memoryAccess.readableKinds(tenantClient(), STAFF)).toEqual([]);
  });

  it("a module switched off for the company closes its cards to everyone, the CEO included", async () => {
    mockOffModuleKeys.mockResolvedValue(["MOD-03", "MOD-20"]);
    expect(await memoryAccess.readableKinds(tenantClient(), CEO)).toEqual(KINDS.filter((k) => k !== "client" && k !== "lead"));
  });

  it("asks quietly: the switched-off modules are read once, and nothing is logged as a refusal", async () => {
    const { logger } = require("../../src/config/logger");
    await memoryAccess.readableKinds(tenantClient(), STAFF);
    expect(mockOffModuleKeys).toHaveBeenCalledTimes(1);
    expect(logger.warn).not.toHaveBeenCalled();
    expect(logger.error).not.toHaveBeenCalled();
  });
});

describe("allowedOf: the same answer as the rule the tools use", () => {
  const def = (module, action = "view") => ({ action_key: `k:${module}:${action}`, required_permission: `${module}:${action}`, is_write: false });

  it("agrees with `allows` for every definition", async () => {
    mockGetGrants.mockImplementation(grantsOn("MOD-03", "MOD-29"));
    const defs = [def("MOD-03"), def("MOD-04"), def("MOD-29"), def("MOD-06")];
    const viaList = (await actionAuthz.allowedOf({}, STAFF, defs)).map((d) => d.action_key);
    const oneByOne = [];
    for (const d of defs) if (await actionAuthz.allows({}, STAFF, d)) oneByOne.push(d.action_key);
    expect(viaList).toEqual(oneByOne);
    expect(viaList).toEqual(["k:MOD-03:view", "k:MOD-29:view"]);
  });

  it("an empty or missing list is nothing, without a query", async () => {
    expect(await actionAuthz.allowedOf({}, STAFF, [])).toEqual([]);
    expect(await actionAuthz.allowedOf({}, STAFF, null)).toEqual([]);
    expect(mockOffModuleKeys).not.toHaveBeenCalled();
  });

  it("a definition with no right declared is never allowed", async () => {
    expect(await actionAuthz.allowedOf({}, STAFF, [{ action_key: "x", required_permission: null }])).toEqual([]);
  });
});

describe("retrieve: the company memory is cut to the reader before it is ranked", () => {
  const hit = (kind, ref, sim = 0.9) => ({ kind, ref, title: ref, content: "c", sim });

  it("searches only the kinds this reader's rights reach", async () => {
    mockGetGrants.mockImplementation(grantsOn("MOD-03"));
    const client = tenantClient({ rows: [hit("client", "client:CL-1")] });

    const out = await retrieve({ query: "who is Kribi Cocoa", tenantClient: client, user: STAFF, k: 6 });

    expect(client.searches).toHaveLength(1);
    expect(client.searches[0].sql).toContain("d.source_kind = ANY($4)");
    expect(client.searches[0].sql).toContain("d.confidentiality = ANY($3)");
    expect(client.searches[0].params[2]).toEqual(["normal"]);
    expect(client.searches[0].params[3]).toEqual(["client"]);
    expect(out.map((h) => h.ref)).toEqual(["client:CL-1"]);
  });

  it("scores every readable card exactly: the approximate index is not allowed to answer", async () => {
    // `ORDER BY c.embedding <=> $1 LIMIT n` straight over the join is what lets
    // Postgres use the ivfflat index, which picks its candidates before the
    // reader's kinds are applied and was built on an empty table (retrieval.service.js).
    const client = tenantClient();
    await retrieve({ query: "anything", tenantClient: client, user: CEO });
    const sql = client.searches[0].sql.replace(/\s+/g, " ");
    expect(sql).toMatch(/WITH scored AS MATERIALIZED \( SELECT c\.ai_chunk_id, c\.embedding <=> \$1::vector AS dist/);
    expect(sql).not.toMatch(/ORDER BY c\.embedding <=>/);
    // The kind and the tag are applied inside the scored step, before the limit.
    const scored = /WITH scored AS MATERIALIZED \((.*?)\) SELECT/.exec(sql)[1];
    expect(scored).toContain("d.source_kind = ANY($4)");
    expect(scored).toContain("d.confidentiality = ANY($3)");
    expect(scored).not.toMatch(/LIMIT/);
  });

  it("the knowledge base is scored exactly too, within its own kinds", async () => {
    const platformDb = require("../../src/services/platform/db");
    platformDb.query.mockClear();
    await retrieve({ query: "how do I post VAT", includeCodebase: true });
    expect(platformDb.query).toHaveBeenCalledTimes(2);
    const [knowledge, codebase] = platformDb.query.mock.calls.map((c) => c[0].replace(/\s+/g, " "));
    for (const sql of [knowledge, codebase]) {
      expect(sql).toMatch(/WITH scored AS MATERIALIZED \( SELECT c\.ai_chunk_id, c\.embedding <=> \$1::vector AS dist FROM platform\.ai_document d/);
      expect(sql).not.toMatch(/ORDER BY c\.embedding <=>/);
      expect(/WITH scored AS MATERIALIZED \((.*?)\) SELECT/.exec(sql)[1]).not.toMatch(/LIMIT/);
    }
    expect(/MATERIALIZED \((.*?)\) SELECT/.exec(knowledge)[1]).toMatch(/AND d\.kind = ANY\(\$3\)/);
    expect(/MATERIALIZED \((.*?)\) SELECT/.exec(codebase)[1]).toMatch(/AND NOT \(d\.kind = ANY\(\$3\)\)/);
  });

  it("a reader with no right on any carded module: the company memory is not searched", async () => {
    const client = tenantClient({ rows: [hit("client", "client:CL-1")] });
    const out = await retrieve({ query: "who is Kribi Cocoa", tenantClient: client, user: STAFF });
    expect(client.searches).toEqual([]);
    expect(out).toEqual([]);
  });

  it("no reader given: the company memory is not searched", async () => {
    const client = tenantClient({ rows: [hit("client", "client:CL-1")] });
    await retrieve({ query: "who is Kribi Cocoa", tenantClient: client });
    expect(client.searches).toEqual([]);
  });

  it("the assistant's own grounding never searches mail threads, whoever asks", async () => {
    const client = tenantClient();
    await retrieve({ query: "storage charges", tenantClient: client, user: CEO });
    expect(client.searches[0].params[3]).toEqual(KINDS);
    expect(client.searches[0].params[3]).not.toContain("email_thread");
  });

  it("a caller that names its kinds searches those, and the reader's rights are not asked", async () => {
    const client = tenantClient({ rows: [hit("email_thread", "email_thread:t-1")] });
    const out = await retrieve({ query: "storage charges", tenantClient: client, kinds: ["email_thread"], allowed: ["normal", "restricted"] });
    expect(client.searches[0].params[2]).toEqual(["normal", "restricted"]);
    expect(client.searches[0].params[3]).toEqual(["email_thread"]);
    expect(mockGetGrants).not.toHaveBeenCalled();
    expect(out.map((h) => h.ref)).toEqual(["email_thread:t-1"]);
  });

  it.each([["off", "off"], ["absent", null]])("memory %s for the company: nothing stored is read, by anyone", async (_label, state) => {
    const client = tenantClient({ vectorization: state, rows: [hit("client", "client:CL-1")] });
    expect(await retrieve({ query: "who is Kribi Cocoa", tenantClient: client, user: CEO })).toEqual([]);
    expect(await retrieve({ query: "storage charges", tenantClient: client, kinds: ["email_thread"] })).toEqual([]);
    expect(client.searches).toEqual([]);
  });
});

describe("the callers pass the reader", () => {
  const read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");

  it("both of the assistant's grounding calls name the user", () => {
    const calls = read("src/services/ai/orchestrator.service.js").match(/await retrieve\(\{[^}]*\}\)/g) || [];
    expect(calls.length).toBeGreaterThanOrEqual(2);
    for (const c of calls) expect(c).toMatch(/\buser\b/);
  });

  it("the mailbox's search names its own kind, and proves each hit itself", () => {
    const src = read("src/modules/mail/assist/semantic.service.js");
    expect(src).toMatch(/kinds: \[KIND\]/);
    expect(src).toMatch(/const KIND = "email_thread"/);
  });
});
