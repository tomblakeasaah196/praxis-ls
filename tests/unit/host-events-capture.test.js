"use strict";
/**
 * Audit of 08/12/2026, Infra 1 and 2: what only the host sees.
 *
 *   1  nginx answering 502/503/504 because the app did not never reached the
 *      app: 176 on 03/12, 348 and 59 on 04/12, counted nowhere.
 *   2  A container killed for memory, restarted by Docker, or failing its
 *      healthcheck left no fault; the worker had no healthcheck at all.
 *
 * Planned work (a deploy's roll, a restart we started) stays in Monitoring;
 * anything else is a fault.
 */
const fs = require("fs");
const os = require("os");
const path = require("path");

const ROOT = path.resolve(__dirname, "../..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");
const tmp = (prefix) => fs.mkdtempSync(path.join(os.tmpdir(), prefix));

const line = (status, p = "/api/x") =>
  `1.2.3.4 - - [08/Dec/2026:10:54:34 +0000] "POST ${p} HTTP/1.1" ${status} 157 "-" "Mozilla/5.0"\n`;

describe("nginx's answers, counted from its log", () => {
  const { countStatuses, readNew } = require("../../scripts/ops/edge-log");

  test("counts by class, ignoring what is not a request line", () => {
    const c = countStatuses(line(200) + line(502) + line(502) + line(503) + line(504) + line(500) + line(429) + "garbage\n");
    expect(c).toEqual({ total: 7, s5xx: 5, s500: 1, s502: 2, s503: 1, s504: 1, s429: 1, gateway: ["4 × POST /api/x"] });
    // A minute with none keeps no list.
    expect(countStatuses(line(200) + line(500))).not.toHaveProperty("gateway");
  });

  test("names what was asked for, without a token, an id or a typed word (fault f90abf42)", () => {
    // 88 of 138 requests in one minute, and nothing said which.
    const secret = "aB3dE5fG7hI9jK1lM3nO5";
    const c = countStatuses(
      line(502, `/api/map-tiles/15/17256/15990.png?t=${secret}`).repeat(3) +
        line(502, "/api/map-tiles/15/17257/15991.png?t=x") +
        line(503, `/public/q/${secret}?name=Ngono`) +
        `1.2.3.4 - - [08/Dec/2026:10:54:34 +0000] "\\x16\\x03\\x01" 502 157 "-" "-"\n`,
    );
    expect(c.gateway).toEqual(["4 × POST /api/map-tiles/:id/:id/:id", "1 × POST /public/q/:id", "1 × (not a readable request)"]);
    expect(JSON.stringify(c)).not.toMatch(new RegExp(`${secret}|Ngono`));
    const many = countStatuses(Array.from({ length: 40 }, (_, i) => line(502, `/page-${i}`)).join(""));
    expect(many.gateway).toHaveLength(5);
  });

  test("reads only what is new, starts at the end, follows a rotation, waits for a whole line", async () => {
    const dir = tmp("edge-");
    const file = path.join(dir, "access.log");
    fs.writeFileSync(file, line(502).repeat(50)); // yesterday's: never counted

    let r = await readNew(file, null);
    expect(r.counts).toBeNull();

    fs.appendFileSync(file, line(200) + line(502) + '1.2.3.4 - - [x] "GET / HTTP/1.1" 50');
    r = await readNew(file, r.state);
    expect(r.counts).toMatchObject({ total: 2, s502: 1 });

    fs.appendFileSync(file, '2 0 "-" "-"\n');
    r = await readNew(file, r.state);
    expect(r.counts).toMatchObject({ total: 1, s502: 1 });

    // logrotate: a new, shorter file
    fs.renameSync(file, `${file}.1`);
    fs.writeFileSync(file, line(504));
    r = await readNew(file, r.state);
    expect(r.counts).toMatchObject({ total: 1, s504: 1 });
  });

  test("no nginx log: nothing counted, nothing thrown", async () => {
    expect(await readNew(path.join(tmp("edge-"), "none.log"), null)).toEqual({ counts: null, state: null });
  });
});

describe("containers: restarts, OOM kills, health", () => {
  const { readOne, tracker } = require("../../scripts/ops/container-state");

  function fakeContainer(root, id, { service, restarts = 0, running = true, oomKilled = false, health = null, oomKills = 0 }) {
    const conf = path.join(root, "docker", "containers", id);
    fs.mkdirSync(conf, { recursive: true });
    fs.writeFileSync(path.join(conf, "config.v2.json"), JSON.stringify({
      Name: `/${service}`,
      RestartCount: restarts,
      Config: { Labels: { "com.docker.compose.service": service } },
      State: { Running: running, OOMKilled: oomKilled, ExitCode: running ? 0 : 137, Health: health ? { Status: health } : undefined },
    }));
    const cg = path.join(root, "cgroup", id);
    fs.mkdirSync(cg, { recursive: true });
    fs.writeFileSync(path.join(cg, "memory.events"), `low 0\nhigh 0\nmax 3\noom 1\noom_kill ${oomKills}\n`);
    return { id, dir: cg };
  }

  test("reads the restart count, state, health and OOM kills", async () => {
    const root = tmp("ctr-");
    const d = fakeContainer(root, "a".repeat(64), { service: "worker", restarts: 2, health: "unhealthy", oomKills: 1 });
    expect(await readOne(d, path.join(root, "docker"))).toMatchObject({
      service: "worker", restart_count: 2, running: true, health: "unhealthy", oom_kills: 1,
    });
  });

  test("a restart is reported once, a loop is counted over 15 minutes, a deploy's new container is not a restart", () => {
    const t = tracker();
    const c = (id, restart_count, extra = {}) => ({ id, service: "api", restart_count, running: true, oom_killed: false, oom_kills: 0, health: "healthy", ...extra });
    let out = t.add(0, [c("x", 0)]);
    expect(out.api).toMatchObject({ restarts_new: 0, restarts_15m: 0 });
    out = t.add(60_000, [c("x", 1)]);
    expect(out.api).toMatchObject({ restarts_new: 1, restarts_15m: 1 });
    out = t.add(120_000, [c("x", 1)]);
    expect(out.api).toMatchObject({ restarts_new: 0, restarts_15m: 1 });
    out = t.add(180_000, [c("x", 3, { oom_kills: 2 })]);
    expect(out.api).toMatchObject({ restarts_new: 2, restarts_15m: 3, oom_new: 2 });
    // A deploy recreates the container: a new id at 0 restarts.
    out = t.add(240_000, [c("y", 0)]);
    expect(out.api).toMatchObject({ restarts_new: 0, restarts_15m: 0 });
    // Fifteen minutes later the old restarts have left the window.
    out = t.add(240_000 + 16 * 60_000, [c("y", 0)]);
    expect(out.api.restarts_15m).toBe(0);
  });
});

describe("what becomes a fault", () => {
  const { judge, isPlanned } = require("../../src/services/platform/edge-watch.service");
  const reading = (doc) => ({ fresh: true, doc: { taken_at: "2026-12-08T10:54:00Z", ...doc } });
  const unplanned = { planned: false, what: null };
  const planned = { planned: true, what: "deploy abcd1234" };

  test("three gateway errors in an unplanned minute are a fault; during a deploy they are Monitoring's", async () => {
    const report = jest.fn(async () => ({}));
    const doc = reading({ edge: { total: 40, s502: 2, s503: 1, s504: 0 } });
    expect(await judge(doc, { report, planned: unplanned })).toEqual(["edge"]);
    expect(report).toHaveBeenCalledWith(expect.objectContaining({ name: "EdgeGatewayErrors" }), expect.objectContaining({ route: "edge/gateway", severity: "error" }));
    report.mockClear();
    await judge(reading({ edge: { total: 138, s502: 88, gateway: ["88 × GET /x"] } }), { report, planned: unplanned });
    expect(report.mock.calls[0][1].extra).toMatchObject({ s502: 88, asked_for: ["88 × GET /x"] });
    report.mockClear();
    expect(await judge(doc, { report, planned })).toEqual([]);
    expect(await judge(reading({ edge: { total: 40, s502: 2 } }), { report, planned: unplanned })).toEqual([]);
    expect(report).not.toHaveBeenCalled();
  });

  test("the message carries no count, so every minute adds to the same fault", async () => {
    const report = jest.fn(async () => ({}));
    await judge(reading({ edge: { s502: 9 } }), { report, planned: unplanned });
    await judge(reading({ edge: { s502: 40 } }), { report, planned: unplanned });
    expect(report.mock.calls[0][0].message).toBe(report.mock.calls[1][0].message);
  });

  test("a crash, a restart loop, an OOM kill and an unhealthy container", async () => {
    const report = jest.fn(async () => ({}));
    const out = await judge(
      reading({
        containers: {
          api: { restarts_new: 1, restarts_15m: 1, oom_new: 0, health: "healthy" },
          worker: { restarts_new: 1, restarts_15m: 3, oom_new: 1, health: "unhealthy" },
        },
      }),
      { report, planned: unplanned },
    );
    expect(out).toEqual(["api:restart", "worker:loop", "worker:oom", "worker:unhealthy"]);
    const names = report.mock.calls.map(([e, m]) => `${e.name}@${m.route}/${m.severity}`);
    expect(names).toEqual([
      "ContainerRestarted@container/api/error",
      "ContainerRestartLoop@container/worker/fatal",
      "ContainerOutOfMemory@container/worker/error",
      "ContainerUnhealthy@container/worker/error",
    ]);
  });

  test("planned work hides restarts and health, never an OOM kill", async () => {
    const report = jest.fn(async () => ({}));
    const out = await judge(reading({ containers: { api: { restarts_new: 1, restarts_15m: 1, oom_new: 1, health: "unhealthy" } } }), { report, planned });
    expect(out).toEqual(["api:oom"]);
  });

  test("a stale reading judges nothing", async () => {
    const report = jest.fn();
    expect(await judge({ fresh: false, doc: { edge: { s502: 50 } } }, { report, planned: unplanned })).toEqual([]);
  });

  test("planned work: a window, an open one capped at 20 minutes, and a console maintenance window", async () => {
    const dir = tmp("planned-");
    const file = path.join(dir, "planned-work.json");
    const now = Date.parse("2026-12-08T10:00:00Z");
    fs.writeFileSync(file, JSON.stringify({ from: "2026-12-08T09:55:00Z", what: "deploy x" }));
    expect(await isPlanned(now, { file })).toEqual({ planned: true, what: "deploy x" });
    expect((await isPlanned(now + 30 * 60_000, { file })).planned).toBe(false);
    fs.writeFileSync(file, JSON.stringify({ from: "2026-12-08T09:50:00Z", to: "2026-12-08T09:52:00Z" }));
    expect((await isPlanned(now, { file })).planned).toBe(false);
    const query = jest.fn(async () => ({ rows: [{ title: "Database upgrade" }] }));
    expect(await isPlanned(now, { file: path.join(dir, "none.json"), query })).toEqual({ planned: true, what: "Database upgrade" });
  });
});

describe("wiring", () => {
  test("the collector writes edge and containers, and the sample keeps them with the planned flag", () => {
    const collector = read("scripts/ops/host-collector.js");
    expect(collector).toMatch(/edge: events\.edge,\s*\n\s*containers: events\.containers,/);
    const perf = read("src/services/platform/monitoring-performance.service.js");
    expect(perf).toMatch(/"edge", "containers", "planned"/);
    const sql = read("migrations/platform/0140_host_events.sql");
    for (const col of ["edge jsonb", "containers jsonb", "planned boolean"]) expect(sql).toContain(col);
    const job = read("src/jobs/handlers/monitoring.js");
    expect(job).toMatch(/edgeWatch\.check\(stats, planned\)/);
    const { rowOf } = require("../../src/services/platform/host-perf");
    const row = rowOf(new Date("2026-12-08T10:00:00Z"), { fresh: true, age_s: 5, doc: { host: {}, edge: { s502: 1 }, containers: { api: {} } } }, true);
    expect(row).toMatchObject({ edge: { s502: 1 }, containers: { api: {} } });
  });

  test("a deploy's roll, a rollback and the watch's restart are announced as planned work", () => {
    const deploy = read("scripts/deploy.sh");
    expect(deploy.indexOf("planned_work start")).toBeLessThan(deploy.indexOf('echo "── rolling api (nginx'));
    expect(deploy.indexOf("planned_work end")).toBeLessThan(deploy.indexOf('announce "Deploy ✓'));
    expect(read("scripts/rollback.sh")).toMatch(/planned_work start[\s\S]*rolling api[\s\S]*planned_work end/);
    expect(read("scripts/ops/post-deploy-watch.sh")).toMatch(/restart_api\(\) \{[\s\S]*planned_work start[\s\S]*restart api[\s\S]*planned_work end/);
  });

  test("the worker has a healthcheck, fed from before the standby gate", () => {
    const compose = read("docker-compose.yml");
    const worker = compose.slice(compose.indexOf("\n  worker:\n")).split(/\n[a-z]/)[0];
    expect(worker).toMatch(/healthcheck:\s*\n\s*test: \["CMD", "node", "-e", ".*praxis-alive/);
    const workers = read("src/jobs/workers.js");
    expect(workers.indexOf("alive-file\").start()")).toBeLessThan(workers.indexOf('role-guard").gate("worker")'));
  });

  test("the alive file is touched", () => {
    const { touch } = require("../../src/shared/observability/alive-file");
    const f = path.join(tmp("alive-"), "alive");
    touch(f);
    expect(Date.now() - fs.statSync(f).mtimeMs).toBeLessThan(5000);
  });
});
