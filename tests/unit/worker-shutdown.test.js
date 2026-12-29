"use strict";
/**
 * Fault c8cc52b5 (08/12/2026): "A mail-sync job was abandoned mid-run (its
 * worker died or blocked) and was put back on the queue."
 *
 * It was a deploy. The deploy restarts the worker; Docker sent SIGTERM and
 * killed the process 10 s later (its default), and Smart LS's mail sync was
 * still reading. The kill rolled the sync back, its lock ran out, and the new
 * worker reported it stalled 50 s after the deploy ended. Every deploy that
 * caught a long job did the same.
 *
 * Pinned here:
 *   1. Docker gives the worker longer to stop than the worker waits for its
 *      jobs plus its telemetry flush, so a clean stop is never cut by a kill;
 *   2. the worker says it is stopping BEFORE it waits for its jobs, waits for
 *      them, and still exits when one never ends (that one is then reported
 *      as stalled, which is a real fault and stays reported);
 *   3. the mail-sync job hears it: it starts no more mailboxes and tells the
 *      sync in hand, which ends after its current message
 *      (mail-folder-sync.test.js pins that half).
 */
const fs = require("fs");
const path = require("path");

const mockWorkers = [];
jest.mock("bullmq", () => {
  const actual = jest.requireActual("bullmq");
  return {
    ...actual,
    Worker: class {
      constructor(name, processor) {
        this.name = name;
        this.processor = processor;
        this.close = jest.fn(async () => {});
        mockWorkers.push(this);
      }
      on() { return this; }
    },
  };
});
jest.mock("../../src/config/redis", () => ({
  createConnection: () => ({}), initRedis: async () => {}, closeRedis: jest.fn(async () => {}),
}));
jest.mock("../../src/config/logger", () => ({
  ...jest.requireActual("../../src/config/logger"),
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
}));
jest.mock("../../src/shared/observability/shutdown-flush", () => ({ flushTelemetry: jest.fn(async () => {}) }));

const mockConns = [];
const mockSync = jest.fn();
jest.mock("../../src/services/tenant/registry.service", () => ({
  listActiveTenants: async () => [],
  withTenantConnection: async (_meta, _env, fn) => fn({}),
}));
jest.mock("../../src/modules/mail/mail/mail.repo", () => ({ listSyncable: async () => mockConns }));
jest.mock("../../src/modules/mail/mail/mail.service", () => ({ syncConnection: (...a) => mockSync(...a), putRightUnreached: async () => 0 }));

const { logger } = require("../../src/config/logger");
const { flushTelemetry } = require("../../src/shared/observability/shutdown-flush");
const { closeRedis } = require("../../src/config/redis");
const stopping = require("../../src/jobs/stopping");
const mailSync = require("../../src/jobs/handlers/mail-sync");

/** A fresh copy of the worker module: its shutdown runs once per process. */
function freshWorkers() {
  let mod;
  jest.isolateModules(() => {
    // The isolated copy must share THIS stopping flag, logger and mocks.
    jest.doMock("../../src/jobs/stopping", () => stopping);
    mod = require("../../src/jobs/workers");
  });
  mockWorkers.length = 0;
  mod.startWorkers();
  return mod;
}

let exitSpy;
beforeEach(() => {
  jest.clearAllMocks();
  stopping.reset();
  mockConns.length = 0;
  exitSpy = jest.spyOn(process, "exit").mockImplementation(() => {});
});
afterEach(() => exitSpy.mockRestore());

/** The worker service's block in docker-compose.yml. */
function composeWorkerBlock() {
  const text = fs.readFileSync(path.join(__dirname, "../../docker-compose.yml"), "utf8");
  const start = text.search(/^ {2}worker:\s*$/m);
  expect(start).toBeGreaterThan(-1);
  const rest = text.slice(start + 1);
  const next = rest.search(/^ {2}\S/m);
  return next === -1 ? rest : rest.slice(0, next);
}

function seconds(value) {
  const m = /^(?:(\d+)m)?(?:(\d+)s)?$/.exec(String(value).trim());
  if (!m || (!m[1] && !m[2])) throw new Error(`unreadable duration ${value}`);
  return Number(m[1] || 0) * 60 + Number(m[2] || 0);
}

describe("a deploy gives the worker time to stop cleanly", () => {
  test("Docker waits longer than the worker's own wait plus its telemetry flush", () => {
    const { SHUTDOWN_WAIT_MS } = require("../../src/jobs/workers");
    const m = /^\s+stop_grace_period:\s*(\S+)\s*$/m.exec(composeWorkerBlock());
    // Without it, Docker kills the worker 10 s after asking it to stop.
    expect(m).not.toBeNull();
    const grace = seconds(m[1]);
    expect(grace).toBeGreaterThanOrEqual(120);
    // 3 s of flush and a margin, so the worker exits before the kill.
    expect(SHUTDOWN_WAIT_MS / 1000 + 3 + 5).toBeLessThan(grace);
  });
});

describe("the worker's stop", () => {
  test("says it is stopping before it waits for its jobs, then waits, flushes and exits", async () => {
    const workers = freshWorkers();
    const seenWhenClosing = [];
    for (const w of mockWorkers) w.close.mockImplementation(async () => { seenWhenClosing.push(stopping.isStopping()); });

    await workers.shutdown("SIGTERM", { waitMs: 1000 });

    expect(mockWorkers.length).toBe(workers.PROCESSORS.length);
    expect(seenWhenClosing.length).toBe(mockWorkers.length);
    expect(seenWhenClosing.every(Boolean)).toBe(true);
    expect(flushTelemetry).toHaveBeenCalled();
    expect(closeRedis).toHaveBeenCalled();
    expect(exitSpy).toHaveBeenCalledWith(0);
    expect(logger.error).not.toHaveBeenCalled();
  });

  test("a job that never ends does not hold the exit past the stop window", async () => {
    const workers = freshWorkers();
    mockWorkers[0].close.mockImplementation(() => new Promise(() => {}));

    await workers.shutdown("SIGTERM", { waitMs: 20 });

    expect(exitSpy).toHaveBeenCalledWith(0);
    expect(flushTelemetry).toHaveBeenCalled();
    expect(logger.error.mock.calls.some((c) => /still running when the stop window closed/.test(c[1]))).toBe(true);
  });

  test("a second signal does not start a second stop", async () => {
    const workers = freshWorkers();
    await Promise.all([workers.shutdown("SIGTERM", { waitMs: 1000 }), workers.shutdown("SIGINT", { waitMs: 1000 })]);
    for (const w of mockWorkers) expect(w.close).toHaveBeenCalledTimes(1);
    expect(exitSpy).toHaveBeenCalledTimes(1);
  });
});

describe("the mail-sync job hears the stop", () => {
  const job = { data: { tenantMeta: { db_name: "tenant_smartls", slug: "smartls" }, env: "live" } };
  const conn = (id) => ({ email_connection_id: id, status: "CONNECTED", consecutive_failures: 0 });

  test("tells the sync in hand, and starts no more mailboxes once stopping", async () => {
    mockConns.push(conn("c1"), conn("c2"));
    mockSync.mockImplementation(async (_c, id, ctx) => {
      // The deploy arrives while the first mailbox is being read.
      stopping.begin();
      expect(ctx.stopRequested()).toBe(true);
      return { connection: id, paused: true };
    });

    const res = await mailSync(job);

    expect(mockSync).toHaveBeenCalledTimes(1);
    expect(res.results).toEqual([
      { connection: "c1", paused: true },
      { connection: "c2", paused: true },
    ]);
  });

  test("not stopping, every mailbox is synced", async () => {
    mockConns.push(conn("c1"), conn("c2"));
    mockSync.mockImplementation(async (_c, id, ctx) => {
      expect(ctx.stopRequested()).toBe(false);
      return { connection: id };
    });
    await mailSync(job);
    expect(mockSync).toHaveBeenCalledTimes(2);
  });
});
