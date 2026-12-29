"use strict";
/**
 * Owner decision, 3 Dec 2026: Test and Live AI spend count together, one cap
 * and one spend figure per organisation. So the ledger and the budget are read
 * and written on the LIVE schema even when the question is asked in TEST
 * (`governance.onLedger`), and a usage row carries the question's turn id and
 * Claude's cache split.
 */
jest.mock("../../src/services/tenant/registry.service", () => {
  const ENV = Symbol.for("praxis.conn.env");
  const TENANT_ID = Symbol.for("praxis.conn.tenant");
  return {
    ENV,
    TENANT_ID,
    tenantIdOf: (c) => (c && c[TENANT_ID]) || null,
    resolveById: jest.fn(async (id) => ({ tenant_id: id, slug: "smartls" })),
    withTenantConnection: jest.fn(),
  };
});

const registry = require("../../src/services/tenant/registry.service");
const governance = require("../../src/modules/ai/governance/governance.service");

const client = (env) => {
  const c = { query: jest.fn(async () => ({ rows: [] })) };
  c[registry.ENV] = env;
  c[registry.TENANT_ID] = "tenant-1";
  return c;
};

beforeEach(() => jest.clearAllMocks());

test("a LIVE client meters on itself: no second connection", async () => {
  const live = client("live");
  await governance.onLedger(live, async (c) => c.query("SELECT 1"));
  expect(live.query).toHaveBeenCalledWith("SELECT 1");
  expect(registry.withTenantConnection).not.toHaveBeenCalled();
});

test("a TEST (sandbox) client meters on the tenant's live schema", async () => {
  const sandbox = client("sandbox");
  const live = client("live");
  registry.withTenantConnection.mockImplementation(async (meta, env, fn) => fn(live));

  await governance.recordUsage(sandbox, {
    userId: "u1", featureKey: "assistant", turnId: "11111111-2222-4333-8444-555555555555",
    provider: "anthropic", model: "claude-haiku-5-5",
    inputTokens: 12000, outputTokens: 400, cacheReadTokens: 9000, cacheWriteTokens: 1500,
    costNative: 0.0007, costNativeCurrency: "USD",
  });

  expect(registry.resolveById).toHaveBeenCalledWith("tenant-1");
  expect(registry.withTenantConnection).toHaveBeenCalledWith(expect.objectContaining({ tenant_id: "tenant-1" }), "live", expect.any(Function), { viewer: "system" });
  expect(sandbox.query).not.toHaveBeenCalled();
  const insert = live.query.mock.calls.find((c) => /INSERT INTO ai_usage_ledger/.test(String(c[0])));
  expect(insert).toBeTruthy();
  const sql = String(insert[0]);
  expect(sql).toMatch(/turn_id/);
  expect(sql).toMatch(/cache_read_tokens/);
  expect(sql).toMatch(/cache_write_tokens/);
  expect(insert[1]).toEqual(expect.arrayContaining(["11111111-2222-4333-8444-555555555555", 9000, 1500]));
});

test("the budget the gate reads is the live one too", async () => {
  const sandbox = client("sandbox");
  const live = client("live");
  registry.withTenantConnection.mockImplementation(async (meta, env, fn) => fn(live));
  await governance.budgetStatus(sandbox);
  expect(live.query.mock.calls.some((c) => /FROM ai_budget_period/.test(String(c[0])))).toBe(true);
  expect(sandbox.query).not.toHaveBeenCalled();
});

test("an unresolvable tenant meters where it stands rather than not at all", async () => {
  registry.resolveById.mockResolvedValueOnce(null);
  const sandbox = client("sandbox");
  await governance.onLedger(sandbox, async (c) => c.query("SELECT 2"));
  expect(sandbox.query).toHaveBeenCalledWith("SELECT 2");
});

/* The automatic email summary (year-end review, MLB-06). Mail is LIVE only, so its switch is too. */
describe("the switch of the automatic email summary", () => {
  const KEY = "ai.mail_auto_summary";
  const withFlags = (env, on) => {
    const c = client(env);
    c.flags = { [KEY]: on, assistant: on };
    c.query = jest.fn(async (text, params = []) => {
      const sql = String(text);
      const row = (key) => ({ feature_key: key, is_enabled: c.flags[key] });
      if (/UPDATE ai_feature_flag/.test(sql)) {
        const key = params.find((p) => p in c.flags);
        c.flags[key] = params.find((p) => typeof p === "boolean");
        return { rows: [row(key)] };
      }
      if (/FROM ai_feature_flag WHERE/.test(sql)) return { rows: [row(params[0])].filter((r) => r.is_enabled !== undefined) };
      if (/FROM ai_feature_flag/.test(sql)) return { rows: Object.keys(c.flags).map(row) };
      return { rows: [] };
    });
    return c;
  };
  let sandbox;
  let live;
  beforeEach(() => {
    sandbox = withFlags("sandbox", true);
    live = withFlags("live", true);
    registry.withTenantConnection.mockImplementation(async (meta, env, fn) => fn(live));
  });

  test("switched off in TEST, it is off in Mail", async () => {
    await governance.setFeature(sandbox, { featureKey: KEY, patch: { is_enabled: false }, actor: {} });
    expect(live.flags[KEY]).toBe(false);
    expect(sandbox.flags[KEY]).toBe(true);
    expect(await governance.mailAutoSummary(live)).toBe(false);
  });

  test("the settings screen shows that one value in TEST, and leaves every other switch to its own mode", async () => {
    live.flags = { [KEY]: false, assistant: false };
    const seen = Object.fromEntries((await governance.listFeatures(sandbox)).map((f) => [f.feature_key, f.is_enabled]));
    expect(seen).toEqual({ [KEY]: false, assistant: true });
    await governance.setFeature(sandbox, { featureKey: "assistant", patch: { is_enabled: false }, actor: {} });
    expect(sandbox.flags.assistant).toBe(false);
  });

  test("a company that has no row for it yet has it on, as today", async () => {
    live.flags = {};
    expect(await governance.mailAutoSummary(live)).toBe(true);
  });
});
