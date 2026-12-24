"use strict";
/**
 * The two worker jobs that keep the company memory current
 * (jobs/handlers/ai-memory-refresh*.js, registered in jobs/workers.js).
 *
 * Until 23/12/2026 nothing refreshed a card: the only writer was a script run
 * by hand, and the function meant to refresh one card when its record changed
 * had no caller. A card said what its record said on the day of the last
 * re-index, for ever.
 */

const mockListActiveTenants = jest.fn();
const mockWithTenantConnection = jest.fn();
const mockEnqueue = jest.fn();
const mockRefresh = jest.fn();
jest.mock("../../src/services/tenant/registry.service", () => ({
  listActiveTenants: (...a) => mockListActiveTenants(...a),
  withTenantConnection: (...a) => mockWithTenantConnection(...a),
}));
jest.mock("../../src/jobs/queue-producer", () => ({ enqueue: (...a) => mockEnqueue(...a) }));
jest.mock("../../src/services/ai/ingest.service", () => ({ refreshTenantMemory: (...a) => mockRefresh(...a) }));
jest.mock("../../src/config/logger", () => ({
  logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn() },
}));

const fs = require("fs");
const path = require("path");
const scheduler = require("../../src/jobs/handlers/ai-memory-refresh-scheduler");
const refresh = require("../../src/jobs/handlers/ai-memory-refresh");
const { logger } = require("../../src/config/logger");

const tenant = (slug) => ({ slug, db_name: `tenant_${slug}` });
const ok = (key, extra = {}) => ({ key, kind: key, status: "ok", cards: 1, capped: false, duplicates: 0, error: null, ...extra });

beforeEach(() => {
  jest.clearAllMocks();
  mockWithTenantConnection.mockImplementation(async (_meta, _env, fn) => fn({ the: "connection" }));
});

describe("the scheduler", () => {
  it("queues one pass per company AND environment: TEST has a memory of its own", async () => {
    mockListActiveTenants.mockResolvedValue([tenant("acme"), tenant("globex")]);

    const out = await scheduler();

    expect(out).toEqual({ tenants: 2, enqueued: 4 });
    expect(mockEnqueue.mock.calls.map((c) => [c[0], c[2].tenantMeta.slug, c[2].env])).toEqual([
      ["ai-memory-refresh", "acme", "live"], ["ai-memory-refresh", "acme", "sandbox"],
      ["ai-memory-refresh", "globex", "live"], ["ai-memory-refresh", "globex", "sandbox"],
    ]);
  });

  it("one company and environment is never two passes at once, and a failed pass is not retried before the next tick", async () => {
    mockListActiveTenants.mockResolvedValue([tenant("acme")]);
    await scheduler();
    const opts = mockEnqueue.mock.calls.map((c) => c[3]);
    expect(opts.map((o) => o.jobId)).toEqual(["ai-memory:tenant_acme:live", "ai-memory:tenant_acme:sandbox"]);
    for (const o of opts) expect(o).toMatchObject({ attempts: 1, removeOnComplete: true, removeOnFail: true });
  });

  it("no company, no job", async () => {
    mockListActiveTenants.mockResolvedValue([]);
    expect(await scheduler()).toEqual({ tenants: 0, enqueued: 0 });
    expect(mockEnqueue).not.toHaveBeenCalled();
  });
});

describe("the pass", () => {
  const job = (env) => ({ data: { tenantMeta: tenant("acme"), ...(env ? { env } : {}) } });

  it("runs the refresh on that company's connection, in the environment it was queued for", async () => {
    mockRefresh.mockResolvedValue({ lookups: [ok("client_master")], cards: 1, written: 1, unchanged: 0, removed: 0, tokens: 5, failed: [] });

    const out = await refresh(job("sandbox"));

    expect(mockWithTenantConnection).toHaveBeenCalledWith(tenant("acme"), "sandbox", expect.any(Function));
    expect(mockRefresh).toHaveBeenCalledWith({ the: "connection" });
    expect(out).toMatchObject({ tenant: "acme", env: "sandbox", cards: 1, written: 1, tokens: 5, failed_lookups: [], not_stored: 0 });
    expect(logger.info).toHaveBeenCalledTimes(1);
    expect(logger.error).not.toHaveBeenCalled();
  });

  it("a company whose memory is off is passed over without a word", async () => {
    mockRefresh.mockResolvedValue({ skipped: "ai.vectorization off" });
    expect(await refresh(job("live"))).toEqual({ skipped: "ai.vectorization off" });
    expect(logger.info).not.toHaveBeenCalled();
    expect(logger.error).not.toHaveBeenCalled();
  });

  it("a pass that changed nothing is not a log line", async () => {
    mockRefresh.mockResolvedValue({ lookups: [ok("client_master")], cards: 1, written: 0, unchanged: 1, removed: 0, tokens: 0, failed: [] });
    await refresh(job("live"));
    expect(logger.info).not.toHaveBeenCalled();
  });

  it("a failed lookup is reported by name, and the job still succeeds: the others were done", async () => {
    mockRefresh.mockResolvedValue({
      lookups: [ok("client_master"), ok("supplier_master", { status: "failed", cards: 0, error: "column s.nope does not exist" })],
      cards: 1, written: 1, unchanged: 0, removed: 0, tokens: 5, failed: [],
    });

    const out = await refresh(job("live"));

    expect(out.failed_lookups).toEqual(["supplier_master: column s.nope does not exist"]);
    expect(logger.error).toHaveBeenCalledTimes(1);
    expect(logger.error.mock.calls[0][0]).toMatchObject({ tenant: "acme", env: "live", failed_lookups: ["supplier_master: column s.nope does not exist"] });
  });

  it("cards that could not be stored are counted and reported", async () => {
    mockRefresh.mockResolvedValue({
      lookups: [ok("client_master")], cards: 2, written: 0, unchanged: 0, removed: 0, tokens: 0,
      failed: [{ ref: "client:CL-1", reason: "not embedded" }, { ref: "client:CL-2", reason: "not embedded" }],
    });
    const out = await refresh(job("live"));
    expect(out.not_stored).toBe(2);
    expect(logger.error).toHaveBeenCalledTimes(1);
  });

  it("says which lookups reached their limit", async () => {
    mockRefresh.mockResolvedValue({ lookups: [ok("lead", { capped: true })], cards: 1, written: 0, unchanged: 1, removed: 0, tokens: 0, failed: [] });
    expect((await refresh(job("live"))).capped).toEqual(["lead"]);
    expect(logger.info).toHaveBeenCalledTimes(1);
  });

  it("a job with no company is a fault, not a silent success", async () => {
    await expect(refresh({ data: {} })).rejects.toThrow(/tenantMeta/);
  });

  it("a connection that cannot be had fails the job, so it shows in the queue", async () => {
    mockWithTenantConnection.mockRejectedValue(new Error("no route to database"));
    await expect(refresh(job("live"))).rejects.toThrow("no route to database");
  });
});

describe("registration", () => {
  const src = fs.readFileSync(path.join(__dirname, "..", "..", "src", "jobs", "workers.js"), "utf8");

  it("both queues have a worker", () => {
    expect(src).toMatch(/name: "ai-memory-refresh", concurrency: 2, handler: require\("\.\/handlers\/ai-memory-refresh"\)/);
    expect(src).toMatch(/name: "ai-memory-refresh-scheduler", concurrency: 1, handler: require\("\.\/handlers\/ai-memory-refresh-scheduler"\)/);
  });

  it("the tick repeats every fifteen minutes", () => {
    expect(src).toMatch(/enqueue\("ai-memory-refresh-scheduler", "tick", \{\}, \{ repeat: \{ every: 15 \* 60 \* 1000 \}/);
  });
});
