"use strict";
/**
 * Monitoring (doc/OPS_PLATFORM_PLAN.md PR 2): the parts that decide a number or
 * an alert, tested without a database.
 */
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const requestStats = require("../../src/shared/observability/request-stats");
const scheduleRun = require("../../src/shared/observability/schedule-run");
const collector = require("../../scripts/ops/host-collector");
const performance = require("../../src/services/platform/monitoring-performance.service");
const alerts = require("../../src/services/platform/monitoring-alerts.service");

describe("request-stats", () => {
  afterEach(() => requestStats.__reset());

  test("a duration falls in the first bucket it is at or under, slower ones past the last", () => {
    expect(requestStats.bucketOf(0)).toBe(0);
    expect(requestStats.bucketOf(25)).toBe(0);
    expect(requestStats.bucketOf(26)).toBe(1);
    expect(requestStats.bucketOf(800)).toBe(requestStats.BOUNDS_MS.indexOf(800));
    expect(requestStats.bucketOf(60_000)).toBe(requestStats.BOUNDS_MS.length);
  });

  test("a minute is written once with its counts and buckets, to the platform table", async () => {
    const calls = [];
    requestStats.__reset({ query: async (sql, params) => calls.push({ sql, params }) });
    requestStats.record(10, 200, { method: "GET", route: "/api/platform/x" });
    requestStats.record(1200, 500, { method: "GET", route: "/api/platform/x" });
    requestStats.record(30, 404);
    await requestStats.flush();
    const minute = calls.find((c) => /platform\.request_stat/.test(c.sql));
    expect(minute).toBeTruthy();
    const [, requests, errors, clientErrors, slow, , maxMs, buckets] = minute.params;
    expect([requests, errors, clientErrors, slow, maxMs]).toEqual([3, 1, 1, 1, 1200]);
    expect(buckets.reduce((a, b) => a + b, 0)).toBe(3);
    expect(buckets).toHaveLength(requestStats.BOUNDS_MS.length + 1);
    const route = calls.find((c) => /platform\.route_stat/.test(c.sql));
    expect(route.params[3]).toBe(2); // the unrouted 404 counts for the minute only
  });

  test("routes are capped between flushes, so made-up paths cannot grow the table", async () => {
    const calls = [];
    requestStats.__reset({ query: async (sql, params) => calls.push({ sql, params }) });
    for (let i = 0; i < requestStats.MAX_ROUTES + 50; i += 1) requestStats.record(5, 404, { method: "GET", route: `/scan/${i}` });
    await requestStats.flush();
    const routes = calls.filter((c) => /route_stat/.test(c.sql)).map((c) => c.params[2]);
    expect(routes).toHaveLength(requestStats.MAX_ROUTES + 1);
    expect(routes).toContain("(other)");
  });

  test("a failed write drops the minute and never throws", async () => {
    requestStats.__reset({ query: async () => { throw new Error("db down"); } });
    requestStats.record(10, 200);
    await expect(requestStats.flush()).resolves.toBe(0);
  });
});

describe("schedule-run", () => {
  test("only a job a repeat started is a scheduler run", () => {
    expect(scheduleRun.isScheduled({ repeatJobKey: "monitoring:sample:::60000" })).toBe(true);
    expect(scheduleRun.isScheduled({ opts: { repeat: { every: 1000 } } })).toBe(true);
    expect(scheduleRun.isScheduled({ opts: {} })).toBe(false);
  });
});

/** A fake host: /proc files, two containers' cgroups and their compose labels. */
function fakeHost({ busy, idle, rx, tx, apiUsec }) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "praxis-host-"));
  const w = (rel, text) => {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), text);
  };
  w("proc/stat", `cpu  ${busy} 0 0 ${idle} 0 0 0 0 0 0\ncpu0 1 0 0 1 0 0 0 0\ncpu1 1 0 0 1 0 0 0 0\n`);
  w("proc/meminfo", "MemTotal: 4096000 kB\nMemFree: 1024000 kB\nMemAvailable: 2048000 kB\nSwapTotal: 0 kB\nSwapFree: 0 kB\n");
  w(
    "proc/net/dev",
    "Inter-|   Receive\n face |bytes\n" +
      `  eth0: ${rx} 0 0 0 0 0 0 0 ${tx} 0 0 0 0 0 0 0\n` +
      "  docker0: 999999 0 0 0 0 0 0 0 999999 0 0 0 0 0 0 0\n" +
      "  vethabc: 999999 0 0 0 0 0 0 0 999999 0 0 0 0 0 0 0\n" +
      "    lo: 5 0 0 0 0 0 0 0 5 0 0 0 0 0 0 0\n",
  );
  w("proc/loadavg", "0.50 0.40 0.30 1/100 1\n");
  const api = "a".repeat(64);
  const db = "b".repeat(64);
  w(`cgroup/system.slice/docker-${api}.scope/cpu.stat`, `usage_usec ${apiUsec}\n`);
  w(`cgroup/system.slice/docker-${api}.scope/memory.current`, `${300 * 1048576}\n`);
  w(`cgroup/system.slice/docker-${api}.scope/memory.stat`, `inactive_file ${100 * 1048576}\n`);
  w(`cgroup/system.slice/docker-${db}.scope/cpu.stat`, "usage_usec 0\n");
  w(`cgroup/system.slice/docker-${db}.scope/memory.current`, `${50 * 1048576}\n`);
  w(`docker/containers/${api}/config.v2.json`, JSON.stringify({ Name: "/praxis-ls", Config: { Labels: { "com.docker.compose.service": "api" } } }));
  w(`docker/containers/${db}/config.v2.json`, JSON.stringify({ Name: "/praxis_postgres", Config: { Labels: { "com.docker.compose.service": "postgres" } } }));
  return { proc: path.join(root, "proc"), cgroup: path.join(root, "cgroup"), docker: path.join(root, "docker"), out: path.join(root, "out"), root };
}

describe("host collector", () => {
  test("reads the server and each compose service from the host side", async () => {
    const before = await collector.read(fakeHost({ busy: 100, idle: 900, rx: 1000, tx: 2000, apiUsec: 0 }));
    const p = fakeHost({ busy: 200, idle: 1800, rx: 1000 + 61440, tx: 2000 + 122880, apiUsec: 6_000_000 });
    const now = await collector.read(p);
    now.at = before.at + 60_000;
    const r = collector.rates(before, now);

    expect(now.cores).toBe(2);
    expect(r.host.cpu_busy_pct).toBe(10);
    expect(r.host.memory).toMatchObject({ total_mb: 4000, in_use_mb: 2000 });
    // Docker bridges, veth pairs and loopback are not traffic to the outside.
    expect(r.host.network_in_kb).toBe(60);
    expect(r.host.network_out_kb).toBe(120);
    // 6 CPU seconds over a minute on 2 cores is 5% of the machine.
    expect(r.services.api).toEqual({ cpu_pct: 5, memory_mb: 200, containers: 1 });
    expect(Object.keys(r.services).sort()).toEqual(["api", "database"]);
  });

  test("names groups the way a person reads them", () => {
    expect(collector.groupOf("api-standby")).toBe("api");
    expect(collector.groupOf("pgbouncer")).toBe("database");
    expect(collector.groupOf("something-new")).toBe("other");
  });

  test("writes its file atomically where the worker reads it", async () => {
    const p = fakeHost({ busy: 1, idle: 1, rx: 0, tx: 0, apiUsec: 0 });
    const file = await collector.write({ version: 1, taken_at: new Date().toISOString() }, p);
    expect(JSON.parse(fs.readFileSync(file, "utf8")).version).toBe(1);
    expect(fs.readdirSync(p.out)).toEqual(["host-stats.json"]);
  });
});

describe("performance", () => {
  test("a stale collector reading is not drawn as now", () => {
    const row = performance.rowOf(new Date("2026-12-03T10:00:00Z"), { fresh: false, age_s: 900, doc: { host: { cpu_busy_pct: 12 } } }, true);
    expect(row.cpu_busy_pct).toBeNull();
    expect(row.collector_age_s).toBe(900);
    expect(row.api_up).toBe(true);
  });

  test("availability counts a missing minute as down, measured from the first sample", () => {
    const now = Date.parse("2026-12-03T12:00:00Z");
    expect(performance.availabilityOf({ up: 60, first: "2026-12-01T00:00:00Z", windowMinutes: 60, now })).toBe(100);
    expect(performance.availabilityOf({ up: 54, first: "2026-12-01T00:00:00Z", windowMinutes: 60, now })).toBe(90);
    // Installed half an hour ago: judged on the half hour, not the whole day.
    expect(performance.availabilityOf({ up: 30, first: "2026-12-03T11:30:00Z", windowMinutes: 1440, now })).toBe(100);
    expect(performance.availabilityOf({ up: 0, first: null, windowMinutes: 60, now })).toBeNull();
  });

  test("Full In comes from a week's growth and says nothing on too little history", () => {
    const start = Date.parse("2026-12-01T00:00:00Z");
    const points = Array.from({ length: 48 }, (_, i) => ({ at: new Date(start + i * 3_600_000).toISOString(), used_mb: 10_000 + i * 50 }));
    const r = performance.fullIn(points, 12_000);
    expect(r.growth_mb_per_day).toBeCloseTo(1200, 0);
    expect(r.days).toBe(10);
    expect(performance.fullIn(points.slice(0, 5), 12_000).days).toBeNull();
    const flat = points.map((p) => ({ ...p, used_mb: 10_000 }));
    expect(performance.fullIn(flat, 12_000).days).toBeNull();
  });

  test("the app is up while either the primary or the standby answers ready", async () => {
    const http = require("node:http");
    const server = http.createServer((req, res) => {
      res.statusCode = req.url === "/api/health/ready" ? 200 : 404;
      res.end("{}");
    });
    await new Promise((r) => server.listen(0, "127.0.0.1", r));
    const up = `http://127.0.0.1:${server.address().port}`;
    try {
      // The primary restarting during a deploy, the standby serving.
      await expect(performance.apiReady(`http://127.0.0.1:9,${up}`)).resolves.toBe(true);
      await expect(performance.apiReady("http://127.0.0.1:9")).resolves.toBe(false);
    } finally {
      server.close();
    }
  });

  test("the disk is as full as df says: used over used plus available", () => {
    // 100 GB disk, 5 GB reserved for root: 95 used, 0 available is FULL, not 95%.
    expect(performance.diskUsedPct({ used_mb: 95_000, free_mb: 0 })).toBe(100);
    expect(performance.diskUsedPct({ used_mb: 80_000, free_mb: 15_000 })).toBeCloseTo(84.2, 1);
    expect(performance.diskUsedPct(null)).toBeNull();
  });

  test("a share is Up, Degraded or Down against its targets", () => {
    expect(performance.levelOf(50, 85, 95)).toBe("up");
    expect(performance.levelOf(85, 85, 95)).toBe("degraded");
    expect(performance.levelOf(96, 85, 95)).toBe("down");
    expect(performance.levelOf(null, 85, 95)).toBe("unknown");
  });
});

describe("alerts", () => {
  const now = Date.parse("2026-12-03T10:00:00Z");

  test("a condition alerts once, reminds once a day, then sends an All Clear (owner, 8 Dec 2026)", () => {
    const ago = (min) => new Date(now - min * 60_000).toISOString();
    expect(alerts.decide(null, true, now)).toBe("urgent");
    const open = { cleared_at: null, first_at: ago(10), last_sent_at: ago(10), sends: 1 };
    expect(alerts.decide(open, true, now)).toBeNull();
    // An hour, twelve hours, a day less ten minutes: still quiet.
    for (const min of [61, 12 * 60, 24 * 60 - 10]) {
      expect(alerts.decide({ ...open, last_sent_at: ago(min) }, true, now)).toBeNull();
    }
    expect(alerts.decide({ ...open, last_sent_at: ago(24 * 60) }, true, now)).toBe("still");
    expect(alerts.decide(open, false, now)).toBe("clear");
    expect(alerts.decide({ cleared_at: new Date(now).toISOString() }, false, now)).toBeNull();
    // Cleared and back again is a new urgent alert, not silence.
    expect(alerts.decide({ cleared_at: new Date(now).toISOString() }, true, now)).toBe("urgent");
    expect(alerts.REPEAT_MS).toBe(24 * 60 * 60_000 - 5 * 60_000);
  });

  test("a problem that may fix itself is noted, told only once its hold is up, and settles quietly", () => {
    const HOLD = 4 * 60 * 60_000;
    const ago = (min) => new Date(now - min * 60_000).toISOString();
    expect(alerts.decide(null, true, now, alerts.REPEAT_MS, HOLD)).toBe("noted");
    const noted = { cleared_at: null, first_at: ago(60), last_sent_at: null, sends: 0 };
    expect(alerts.decide(noted, true, now, alerts.REPEAT_MS, HOLD)).toBeNull();
    // Gone before anyone was told: settled, for the morning summary only.
    expect(alerts.decide(noted, false, now, alerts.REPEAT_MS, HOLD)).toBe("settled");
    // Still there after its hold: told, counted from when it began.
    expect(alerts.decide({ ...noted, first_at: ago(4 * 60) }, true, now, alerts.REPEAT_MS, HOLD)).toBe("urgent");
    // A send that never landed leaves sends = 0: tried again, never an All Clear for silence.
    expect(alerts.decide({ ...noted, first_at: ago(1) }, true, now)).toBe("urgent");
    expect(alerts.decide({ ...noted, first_at: ago(1) }, false, now)).toBe("settled");
  });

  test("the bell line says how long it has been going on, in whole days once it is a day", () => {
    const at = (h) => new Date(now - h * 3_600_000).toISOString();
    expect(alerts.bellTitle("urgent", "Backups failed", at(0), now)).toBe("Urgent: Backups failed");
    expect(alerts.bellTitle("still", "Backups failed", at(26), now)).toBe("Still happening, 1 day: Backups failed");
    expect(alerts.bellTitle("still", "Backups failed", at(50), now)).toBe("Still happening, 2 days: Backups failed");
    expect(alerts.bellTitle("clear", "Backups are working again", at(50), now)).toBe("All clear: Backups are working again");
  });

  test("the morning summary's day is Lagos time", () => {
    expect(alerts.lagosDay(new Date("2026-12-03T23:30:00Z"))).toBe("2026-12-04");
    expect(alerts.lagosDay(new Date("2026-12-03T22:30:00Z"))).toBe("2026-12-03");
  });

  test("the summary names what is not up and carries no dash punctuation", () => {
    const text = alerts.render(
      {
        status: {
          release: "abc123",
          checks_down: 1,
          checks: [
            { name: "Database", state: "up", detail: "answered in 3 ms" },
            { name: "Disk", state: "down", detail: "96% used" },
          ],
          faults: { open: 2, new_today: 1, came_back: 1, spiking: 0 },
        },
        perf: {
          kpis: { availability_pct: 99.95, response_p95_ms: 120, failed_pct: 0.1, requests: 1000, requests_per_min: 0.7, peak_per_min: 40 },
          targets: performance.DEFAULT_TARGETS,
          disk: { used_pct: 96, free_mb: 2048, full_in_days: 3, growth_mb_per_day: 700 },
          memory: { in_use_pct: 50 },
          processor: { busy_pct: 4, peak: { pct: 40 } },
        },
        lastDay: { new: [{ level: "fatal", message: "boom", tenant_slug: "smartls", last_day: 3 }], came_back: [], spiking: [] },
        alerts: [],
      },
      { heading: "Praxis LS morning summary" },
    );
    expect(text).toMatch(/Overall: 1 down/);
    expect(text).toMatch(/DOWN {2}Disk: 96% used/);
    expect(text).not.toMatch(/Database/);
    expect(text).toMatch(/full in about 3 days/);
    expect(text).toMatch(/boom \[smartls\]/);
    expect(text).not.toMatch(/[—–]|--/);
  });
});
