"use strict";
/**
 * Monitoring · Performance for BOTH servers (doc/OPS_MONITORING.md, "Two
 * servers, one design"): the ops server runs the main server's collector,
 * its figures are shaped by the same host-perf.js, and it alerts on its own
 * disk, memory and processor by the same rules and words.
 */
const fs = require("fs");
const os = require("os");
const path = require("path");

const hostPerf = require("../../src/services/platform/host-perf");
const collector = require("../../scripts/ops/host-collector");
const watcher = require("../../ops/monitoring/watcher/watcher");
const watch = require("../../ops-server/watch/watch");
const passes = require("../../src/services/platform/watch-pass");

const T0 = Date.parse("2026-12-04T10:00:30Z");
const DASHES = /[—–]|--/;

/** A history of `n` minutes ending at T0, each built by `f(i)` (i = 0 is the oldest). */
function history(n, f) {
  let h = null;
  for (let i = 0; i < n; i += 1) {
    const at = T0 - (n - 1 - i) * 60_000;
    h = collector.addToHistory(h, collector.minuteRow(at, f(i)));
  }
  return h;
}

const host = ({ cpu = 10, used = 20_000, free = 150_000, inUse = 2000, total = 24_000 } = {}) => ({
  cores: 4,
  cpu_busy_pct: cpu,
  memory: { total_mb: total, in_use_mb: inUse, cache_mb: 20_000, free_mb: 500, swap_total_mb: 0, swap_used_mb: 0 },
  disk: { total_mb: used + free, used_mb: used, free_mb: free, reserved_mb: 0 },
  network_in_kb: 600,
  network_out_kb: 1200,
  tcp: 40,
});

describe("one collector, two profiles", () => {
  test("the ops server's containers are grouped by compose project and service", () => {
    const g = collector.OPS_GROUPS;
    expect(collector.groupOf("postgres", "praxis-standby", g)).toBe("standby_db");
    expect(collector.groupOf("api", "praxis-standby", g)).toBe("standby_app");
    // Two projects there have an `agent`: the project decides.
    expect(collector.groupOf("agent", "praxis-standby", g)).toBe("standby_db");
    expect(collector.groupOf("agent", "praxis-backups", g)).toBe("backups");
    expect(collector.groupOf("watcher", "praxis-ops-monitoring", g)).toBe("watcher");
    expect(collector.groupOf("turn", "praxis-standby", g)).toBe("calls");
    expect(collector.groupOf("silly_tesla", null, g)).toBe("other");
    // The main server's grouping is unchanged.
    expect(collector.groupOf("api")).toBe("api");
    expect(collector.groupOf("postgres", "praxis-ls")).toBe("database");
    // Every ops group has a label a person reads.
    for (const { key } of g) expect(hostPerf.OPS_SERVICE_LABELS[key]).toBeTruthy();
  });

  test("the history keeps a day of minutes and five weeks of hours, in sums so an hour averages right", () => {
    const h = history(90, (i) => host({ cpu: i < 60 ? 20 : 80 }));
    expect(h.minutes).toHaveLength(90);
    const last = h.hours[h.hours.length - 1];
    expect(last.cpu_max).toBe(80);
    expect(last.cpu_sum / last.cpu_n).toBeGreaterThan(20);
    // Capped: a year of minutes keeps only the newest day.
    let big = null;
    for (let i = 0; i < collector.KEEP_MINUTES + 50; i += 1) big = collector.addToHistory(big, collector.minuteRow(T0 + i * 60_000, host()));
    expect(big.minutes).toHaveLength(collector.KEEP_MINUTES);
    expect(big.hours.length).toBeLessThanOrEqual(collector.KEEP_HOURS);
    // The same minute twice replaces, never doubles.
    const again = collector.addToHistory(collector.addToHistory(null, collector.minuteRow(T0, host())), collector.minuteRow(T0 + 1000, host({ cpu: 50 })));
    expect(again.minutes).toHaveLength(1);
    expect(again.minutes[0].cpu).toBe(50);
  });
});

describe("the ops server's Performance page", () => {
  const reading = (over = {}) => ({
    doc: {
      version: 1,
      taken_at: new Date(T0 - 20_000).toISOString(),
      seconds: 60,
      host: host(over),
      services: { standby_db: { cpu_pct: 3, memory_mb: 900, containers: 3 }, backups: { cpu_pct: 1, memory_mb: 200, containers: 2 }, other: { cpu_pct: 0.5, memory_mb: 50, containers: 1 } },
      uses: { backups_held: 30e9, standby_databases: 5e9, images: 8e9, container_logs: 1e8, system_logs: 2e8, other_volumes: 1e9 },
      uses_at: new Date(T0 - 30 * 60_000).toISOString(),
      facts: { os: "Ubuntu 24.04.1 LTS", kernel: "6.8.0", cpu_model: "Neoverse-N1", up_since: "2026-11-30T08:00:00.000Z" },
    },
    mtimeMs: T0,
  });

  test("the same cards as the main server, with the ops server's own parts and labels", () => {
    const v = hostPerf.fileServerView({ stats: reading(), history: history(60, () => host()), targets: null, window: "hour", now: T0 });
    expect(v.source).toBe("ops");
    expect(v.kpis).toBeNull();
    expect(v.collector.fresh).toBe(true);
    expect(v.processor).toMatchObject({ state: "up", busy_pct: 10, cores: 4, model: "Neoverse-N1" });
    expect(v.processor.services.map((s) => s.label)).toEqual(["Standby Database Copy", "Backup Agent", "Other Containers"]);
    // Memory exactly as the main server's card has it (owner, 4 Dec 2026).
    expect(v.memory).toMatchObject({ total_mb: 24_000, in_use_mb: 2000, in_use_pct: 8.3, cache_mb: 20_000, free_mb: 500, state: "up" });
    expect(v.disk).toMatchObject({ used_mb: 20_000, free_mb: 150_000, state: "up" });
    expect(v.disk.parts.backups_held).toBe(30e9);
    expect(v.network).toMatchObject({ in_kb_s: 10, out_kb_s: 20, tcp_connections: 40 });
    expect(v.server).toMatchObject({ os: "Ubuntu 24.04.1 LTS", containers: 6, processes: [] });
    expect(v.series).toHaveLength(60);
    expect(v.series[0]).toMatchObject({ cpu_pct: 10, memory_pct: 8.3, requests_per_min: null });
    expect(v.targets).toMatchObject({ ...hostPerf.DEFAULT_TARGETS, is_default: true });
  });

  test("judged by the main server's targets once the watcher has read them", () => {
    const v = hostPerf.fileServerView({ stats: reading({ used: 80_000, free: 20_000 }), history: null, targets: { disk_warn_pct: 70, disk_down_pct: 90 }, now: T0 });
    expect(v.disk.used_pct).toBe(80);
    expect(v.disk.state).toBe("degraded");
    expect(v.targets.is_default).toBe(false);
  });

  test("a stopped collector is Not Measured, never its old figures drawn as now", () => {
    const old = reading();
    old.doc.taken_at = new Date(T0 - 20 * 60_000).toISOString();
    const v = hostPerf.fileServerView({ stats: old, history: null, targets: null, now: T0 });
    expect(v.collector).toMatchObject({ fresh: false, age_s: 1200 });
    expect(v.processor).toBeNull();
    expect(v.memory).toBeNull();
    expect(hostPerf.fileServerView({ stats: null, history: null, targets: null, now: T0 }).collector).toEqual({ fresh: false, age_s: null, measured_at: null });
  });

  test("the window's chart, peaks and Full In come from the history", () => {
    const h = history(48 * 60, (i) => host({ cpu: i === 47 * 60 ? 99 : 10, used: 20_000 + i }));
    const day = hostPerf.historyView(h, "day", T0);
    expect(day.series.length).toBeGreaterThanOrEqual(96);
    expect(day.peak.cpu.pct).toBe(99);
    expect(day.peak.net.in_kb).toBe(600);
    const week = hostPerf.historyView(h, "week", T0);
    expect(week.peak.cpu.pct).toBe(99);
    // A minute a minute is 1440 MB a day.
    expect(hostPerf.fullIn(week.trend, 150_000).growth_mb_per_day).toBeCloseTo(1440, -1);
  });
});

describe("the same alerts for both servers", () => {
  const readings = (list) => list.map((cpu) => (cpu === null ? null : { cpu_pct: cpu, memory_pct: cpu, memory: { in_use_mb: 20_000, total_mb: 24_000 } }));
  const find = (list, key) => list.find((c) => c.key === key);

  test("disk on the first reading over target; memory after 5 minutes; the processor after 15", () => {
    const busy = (n) => readings(Array.from({ length: 15 }, (_, i) => (i < n ? 97 : 10)));
    const disk = { used_mb: 90_000, free_mb: 10_000 };
    let c = hostPerf.hostConditions({ who: "ops", disk, readings: busy(4) });
    expect(find(c, "disk.high").active).toBe(true);
    expect(find(c, "memory.high").active).toBe(false);
    c = hostPerf.hostConditions({ who: "ops", disk, readings: busy(5) });
    expect(find(c, "memory.high").active).toBe(true);
    expect(find(c, "cpu.high").active).toBe(false);
    c = hostPerf.hostConditions({ who: "ops", disk, readings: busy(15) });
    expect(find(c, "cpu.high").active).toBe(true);
  });

  test("an open alert clears only after five quiet minutes, and a gap is not evidence", () => {
    const five = [10, 10, 10, 10, 10, 97, 97];
    expect(hostPerf.sustained({ values: [10, 10, 10, 97], threshold: 85, open: true, need: 15, clearAfter: 5 })).toBe(true);
    expect(hostPerf.sustained({ values: five, threshold: 85, open: true, need: 15, clearAfter: 5 })).toBe(false);
    // A missing minute breaks a busy run: silence is not "busy".
    expect(hostPerf.sustained({ values: [97, 97, null, 97, 97, 97], threshold: 85, open: false, need: 5, clearAfter: 5 })).toBe(false);
    const h = history(10, () => host({ cpu: 97 }));
    h.minutes.splice(4, 1);
    const r = hostPerf.recentReadings(h, 10, T0);
    expect(r.filter((x) => x === null)).toHaveLength(1);
  });

  test("each server names itself, in plain words with no dashes", () => {
    for (const who of ["main", "ops"]) {
      const list = hostPerf.hostConditions({ who, disk: { used_mb: 90_000, free_mb: 10_000 }, readings: readings(Array(15).fill(97)) });
      expect(list.map((c) => c.key)).toEqual(["disk.high", "memory.high", "cpu.high"]);
      for (const c of list) {
        expect(c.title).toMatch(who === "ops" ? /^The ops server's / : /^The main server's /);
        for (const t of [c.title, c.cleared, c.detail]) expect(t).not.toMatch(DASHES);
      }
    }
    // The main server's disk alert reads exactly as it always has.
    const [d] = hostPerf.hostConditions({ who: "main", disk: { used_mb: 87_000, free_mb: 13_000 } });
    expect(d).toMatchObject({ key: "disk.high", title: "The main server's disk is 87% full", cleared: "The main server's disk is back under 85%" });
  });

  test("the watcher sends the ops server's alerts through its own mail and brake: Urgent, then All Clear", async () => {
    const settings = watcher.mailSettings({ SMTP_HOST: "mail.example.test", SMTP_USER: "u", SMTP_PASS: "p", ALERT_TO: "ops@example.test" });
    const sent = [];
    const send = async (_s, mail) => sent.push(mail);
    const state = {};
    const full = { taken_at: new Date(T0 - 10_000).toISOString(), host: host({ used: 95_000, free: 5_000 }) };
    const status = {};
    await watcher.hostRound(state, status, { settings, send, now: T0, files: [full, history(15, () => host())] });
    expect(sent.map((m) => m.subject)).toEqual(["Urgent: The ops server's disk is 95% full"]);
    expect(status.host.find((h) => h.key === "disk.high")).toMatchObject({ active: true });
    // Ten minutes on: no repeat inside the hour.
    await watcher.hostRound(state, {}, { settings, send, now: T0 + 10 * 60_000, files: [{ ...full, taken_at: new Date(T0 + 10 * 60_000).toISOString() }, null] });
    expect(sent).toHaveLength(1);
    // Space freed: All Clear.
    const ok = { taken_at: new Date(T0 + 20 * 60_000).toISOString(), host: host() };
    await watcher.hostRound(state, {}, { settings, send, now: T0 + 20 * 60_000, files: [ok, null] });
    expect(sent[1].subject).toBe("All clear: The ops server's disk is back under 85%");
    for (const m of sent) expect(m.text).not.toMatch(DASHES);
    expect(sent[0].text).toMatch(/ops\/performance\?server=ops|Open Performance/);
  });

  test("a silent collector is its own alert, and mail that is off sends nothing", async () => {
    const c = watcher.hostChecks({ stats: null, history: null, now: T0, watchingSince: T0 - 11 * 60_000 });
    expect(c.find((x) => x.key === "blind")).toMatchObject({ active: true, title: "Monitoring cannot see the ops server" });
    expect(watcher.hostChecks({ stats: null, history: null, now: T0, watchingSince: T0 - 60_000 })[0].active).toBe(false);
    const sent = [];
    const state = {};
    await watcher.hostRound(state, {}, { settings: null, send: async (_s, m) => sent.push(m), now: T0, files: [{ taken_at: new Date(T0).toISOString(), host: host({ used: 99_000, free: 1_000 }) }, null] });
    expect(sent).toHaveLength(0);
    expect(state["host.disk.high"].announced).toBe(false);
  });
});

describe("the watch service serves it, for a pass", () => {
  const KEY = "AGE-SECRET-KEY-1" + "QPZRY9X8GF2TVDW0S3JN54KHCE6MUA7L".repeat(2).slice(0, 58);
  let dir;
  const saved = { ...watch.CFG };

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "praxis-perf-"));
    Object.assign(watch.CFG, {
      watcherFile: path.join(dir, "status.json"),
      hostStats: path.join(dir, "host-stats.json"),
      hostHistory: path.join(dir, "host-history.json"),
      keyFile: path.join(dir, "watch.key"),
      stateDir: path.join(dir, "state"),
    });
    fs.writeFileSync(watch.CFG.keyFile, passes.deriveKey(KEY));
    fs.writeFileSync(watch.CFG.watcherFile, JSON.stringify({ checked_at: new Date().toISOString(), targets: [], server_targets: { ...hostPerf.DEFAULT_TARGETS, disk_warn_pct: 10 } }));
    fs.writeFileSync(watch.CFG.hostStats, JSON.stringify({ version: 1, taken_at: new Date().toISOString(), host: host(), services: {}, uses: null, facts: {} }));
  });
  afterEach(() => {
    Object.assign(watch.CFG, saved);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  async function call(url, headers = {}) {
    const res = { status: null, body: "" };
    res.writeHead = (s) => {
      res.status = s;
    };
    res.end = (b) => {
      res.body = b || "";
    };
    await watch.handle({ method: "GET", url, headers, socket: { remoteAddress: "203.0.113.7" }, async *[Symbol.asyncIterator]() {} }, res);
    return { status: res.status, json: res.body ? JSON.parse(res.body) : null };
  }

  test("no pass, no figures", async () => {
    expect((await call("/watch/performance")).json.error.code).toBe("PASS_REQUIRED");
  });

  test("with a pass: this server's cards, by the levels the watcher last read", async () => {
    const { pass } = passes.sign(KEY, { sub: "u1", name: "Owner", caps: ["ops.read"] });
    const r = await call("/watch/performance?window=week", { authorization: `Bearer ${pass}` });
    expect(r.status).toBe(200);
    expect(r.json.data).toMatchObject({ source: "ops", window: "week", kpis: null });
    expect(r.json.data.targets.disk_warn_pct).toBe(10);
    // 20 GB of 170 GB is over a 10% alert level.
    expect(r.json.data.disk.state).toBe("degraded");
  });
});

describe("deployed together", () => {
  const root = path.join(__dirname, "..", "..");
  const read = (p) => fs.readFileSync(path.join(root, p), "utf8");

  test("the bundle carries the collector and the shared rules beside the watcher and the watch service", () => {
    const b = read("ops-server/deploy/bundle.sh");
    expect(b).toMatch(/"\$ROOT\/scripts\/ops\/host-collector\.js" "\$ROOT\/src\/services\/platform\/host-perf\.js"[^\n]* "\$STAGE\/watcher\/"/);
    expect(b).toMatch(/"\$ROOT\/src\/services\/platform\/host-perf\.js" "\$STAGE\/watch\/"/);
    // Plain Node and no packages: the shared file requires nothing.
    expect(read("src/services/platform/host-perf.js")).not.toMatch(/require\(/);
  });

  test("the ops collector reads the host read-only and writes only its own folder", () => {
    const compose = read("ops/monitoring/watcher/docker-compose.yml");
    const part = compose.slice(compose.indexOf("  host-stats:"));
    expect(part).toMatch(/HOST_PROFILE: ops/);
    expect(part).toMatch(/read_only: true/);
    expect(part).not.toMatch(/env_file|docker\.sock|\n {4}ports:/);
    const mounts = part.match(/^ {6}- [^\n]+/gm);
    for (const m of mounts) expect(m.endsWith(":ro") || m.includes(":/out")).toBe(true);
    expect(read("ops-server/edge/docker-compose.yml")).toMatch(/- \.\.\/monitoring\/hoststats:\/hoststats:ro/);
  });

  test("both collectors see Docker's containerd image store, read-only, so images are not System and Other", () => {
    for (const file of ["docker-compose.yml", "ops/monitoring/watcher/docker-compose.yml"]) {
      const compose = read(file);
      const part = compose.slice(compose.indexOf("  host-stats:"));
      // Up to the next service: the first line indented two spaces after it.
      const next = part.slice(2).search(/\n {2}[a-z][\w-]*:\n/);
      expect(next === -1 ? part : part.slice(0, next + 2)).toMatch(/- \/var\/lib\/containerd:\/host\/containerd:ro/);
    }
    // The main server's own backups folder, beside data/, is measured too.
    const main = read("docker-compose.yml");
    expect(main.slice(main.indexOf("  host-stats:"))).toMatch(/- \.\/backups:\/host\/app\/backups:ro/);
  });
});

describe("the hourly disk record", () => {
  const performance = require("../../src/services/platform/monitoring-performance.service");

  test("waits while a running collector has yet to measure its folders, instead of recording the databases alone", async () => {
    // A fresh reading with no folder sizes: the collector just restarted (a deploy).
    await expect(performance.recordDiskUse({ fresh: true, age_s: 30, doc: { version: 1, uses: null } })).resolves.toBe(false);
  });
});
