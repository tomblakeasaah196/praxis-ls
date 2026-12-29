"use strict";
/**
 * Home warned "No faults captured in 24h" on every good day, because it could
 * not tell a quiet day from a broken capture. Each process now tests its own
 * capture, and only that test decides.
 */
const mockQuery = jest.fn();
jest.mock("../../src/services/platform/db", () => ({ query: (...a) => mockQuery(...a), opsQuery: (...a) => mockQuery(...a), getOpsPool: () => { throw new Error("not in this test"); } }));

const fs = require("fs");
const os = require("os");
const path = require("path");
const store = require("../../src/shared/observability/error-store");
const scheduleRun = require("../../src/shared/observability/schedule-run");
const selfTest = require("../../src/shared/observability/capture-self-test");
const health = require("../../src/services/platform/health.service");
const { runChecks } = require("../../src/services/platform/monitoring-checks.service");

const UPSERT = /INSERT INTO platform\.error_event/;
const minutesAgo = (n) => new Date(Date.now() - n * 60_000);

/** A database connection that keeps what it was asked, and can refuse the write. */
function connection({ refuse } = {}) {
  const c = { asked: [], released: 0 };
  let message;
  c.query = async (sql, params) => {
    c.asked.push(sql.trim().split("\n")[0]);
    if (UPSERT.test(sql)) {
      if (refuse) throw new Error(refuse);
      message = params[4];
      return { rows: [{ error_id: "e1" }] };
    }
    return { rows: [{ message }] };
  };
  c.release = () => (c.released += 1);
  return c;
}

let recorded;
let written;
beforeEach(() => {
  recorded = [];
  written = [];
  store.__reset();
  store.__setQuery(async (sql, params) => {
    written.push({ sql, params });
    return { rows: [{ error_id: "real", signature: params[1] }] };
  });
  scheduleRun.__reset({ query: async (_sql, p) => recorded.push({ name: p[0], ok: p[2], note: p[3] }) });
});
afterEach(() => {
  store.__reset();
  store.__setQuery(null);
  store.__setConnect(null);
  scheduleRun.__reset();
});

describe("a process tests its own capture", () => {
  test("the test fault is written, read back and undone, and nobody else hears of it", async () => {
    const c = connection();
    const heard = jest.fn();
    store.__setConnect(async () => c);
    store.setListener(heard);
    await selfTest.run("api", "api:box:1");
    expect(c.asked).toEqual(["BEGIN", "INSERT INTO platform.error_event", "SELECT message FROM platform.error_event WHERE error_id = $1", "ROLLBACK"]);
    expect(c.released).toBe(1);
    expect(written).toEqual([]);
    expect(heard).not.toHaveBeenCalled();
    expect(recorded).toEqual([{ name: "capture-test:api:box:1", ok: true, note: null }]);
  });

  test("a write the database refuses is recorded as failed, after asking twice", async () => {
    const tries = [];
    store.__setConnect(async () => {
      tries.push(connection({ refuse: "permission denied for table error_event" }));
      return tries[tries.length - 1];
    });
    await selfTest.run("worker", "worker:box:1", { againMs: 1 });
    expect(tries).toHaveLength(2);
    expect(recorded).toEqual([{ name: "capture-test:worker:box:1", ok: false, note: "permission denied for table error_event" }]);
  });

  test("one bad moment is not a broken capture", async () => {
    let n = 0;
    store.__setConnect(async () => connection((n += 1) === 1 ? { refuse: "terminating connection" } : {}));
    await selfTest.run("api", "api:box:1", { againMs: 1 });
    expect(recorded).toEqual([{ name: "capture-test:api:box:1", ok: true, note: null }]);
  });

  test("a store that never writes is recorded as failed", async () => {
    store.__setConnect(() => new Promise(() => {}));
    await selfTest.run("api", "api:box:1", { answerMs: 20, againMs: 1 });
    expect(recorded[0]).toMatchObject({ ok: false, note: "the test fault was not written in time" });
  });

  test("a failed test takes no real fault with it", async () => {
    store.__setConnect(async () => connection({ refuse: "no" }));
    const { report } = require("../../src/shared/observability/error-reporter");
    const testing = selfTest.run("api", "api:box:1", { againMs: 1 });
    void report(new Error("a real fault"), { severity: "notice" });
    await testing;
    await store.flush();
    expect(written.filter((w) => UPSERT.test(w.sql)).map((w) => w.params[4])).toEqual(["a real fault"]);
  });

  test("a process that ends mid test leaves no test fault for the next one, and records nothing", async () => {
    process.env.ERROR_SPILL_FILE = path.join(os.tmpdir(), `capture-test-${process.pid}.jsonl`);
    const testing = selfTest.run("api", "api:box:1");
    await store.drain(0);
    await testing;
    expect(fs.existsSync(process.env.ERROR_SPILL_FILE)).toBe(false);
    expect(recorded).toEqual([]);
    delete process.env.ERROR_SPILL_FILE;
  });
});

describe("when it runs", () => {
  test("a minute after the process starts, then every ten minutes", () => {
    jest.useFakeTimers();
    const beat = require("../../src/shared/observability/process-beat");
    const run = jest.spyOn(selfTest, "run").mockResolvedValue(null);
    beat.__reset({ query: async () => ({ rows: [] }) });
    try {
      beat.start("worker");
      jest.advanceTimersByTime(59_000);
      expect(run).not.toHaveBeenCalled();
      jest.advanceTimersByTime(1_000);
      expect(run).toHaveBeenCalledTimes(1);
      expect(run).toHaveBeenCalledWith("worker", beat.instanceOf("worker"));
      jest.advanceTimersByTime(20 * 60_000);
      expect(run).toHaveBeenCalledTimes(3);
    } finally {
      beat.__reset();
      run.mockRestore();
      jest.useRealTimers();
    }
  });
});

describe("what Home and Status say", () => {
  const process_ = (role, over = {}) => ({ role, started_at: minutesAgo(600), last_beat_at: minutesAgo(0), last_run_at: minutesAgo(5), ok: true, note: null, ...over });
  /** A day without a single fault, and these processes. */
  const quietDay = (...processes) =>
    mockQuery.mockImplementation(async (sql) =>
      /process_beat/.test(sql)
        ? { rows: processes }
        : { rows: [{ last_error_at: minutesAgo(3000), errors_in_window: 0, last_sample_at: minutesAgo(0), samples_in_window: 1440 }] },
    );
  const captureCheck = async () => (await runChecks({ only: ["capture"] }))[0];

  test("a quiet day with a passed test is good news", async () => {
    const at = minutesAgo(12);
    quietDay(process_("api"), process_("worker", { last_run_at: at }));
    expect(await health.captureHealth()).toMatchObject({ stale: false, reason: "working", errors_in_window: 0, tested_at: at, problems: [] });
    expect(await captureCheck()).toMatchObject({ state: "up", detail: "tested 12 minutes ago, works" });
  });

  test("a failed test in one process says capture has stopped there", async () => {
    quietDay(process_("api"), process_("worker", { ok: false, note: "disk full" }));
    expect(await health.captureHealth()).toMatchObject({ stale: true, reason: "test_failed", problems: [{ role: "worker", reason: "test_failed", note: "disk full" }] });
    expect(await captureCheck()).toMatchObject({ state: "down", detail: "fault capture has stopped: in the worker the test failed 5 minutes ago (disk full)" });
  });

  test("a test that has not run for too long says so, even in a process that is gone", async () => {
    quietDay(process_("api", { last_run_at: minutesAgo(31) }), process_("worker"));
    expect(await health.captureHealth()).toMatchObject({ stale: true, reason: "test_late", problems: [{ role: "api" }] });
    quietDay(process_("api"), process_("worker", { last_beat_at: minutesAgo(45), last_run_at: minutesAgo(50) }));
    expect(await health.captureHealth()).toMatchObject({ stale: true, reason: "test_late", problems: [{ role: "worker" }] });
  });

  test("a restart is quiet: the old process no longer counts, the new one has time", async () => {
    quietDay(
      process_("api", { last_beat_at: minutesAgo(5), ok: false }),
      process_("api", { started_at: minutesAgo(0), last_run_at: null, ok: null }),
      process_("worker", { started_at: minutesAgo(0), last_run_at: null, ok: null }),
    );
    expect(await health.captureHealth()).toMatchObject({ stale: false, reason: "not_tested_yet", tested_at: null });
    expect(await captureCheck()).toMatchObject({ state: "unknown" });
  });
});
