"use strict";
/**
 * Audit of 08/12/2026, Infra 1, 3 and 5.
 *
 *   1  A stopping api closed its listener at once, so a POST that reached it
 *      during a deploy came back as 502. It now finishes what is running and
 *      answers new requests 503 RESTARTING (which nginx sends to the standby)
 *      before closing.
 *   3  A deploy that `set -e` ended told nobody and left no database record.
 *   5  The app's log lived only as long as its container.
 */
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");
const { execFileSync } = require("child_process");
const express = require("express");

const ROOT = path.resolve(__dirname, "../..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");

describe("Infra 1: a stopping api drains instead of dropping requests", () => {
  const drain = require("../../src/shared/http/drain");
  afterEach(() => drain.__reset());

  function listen() {
    const app = express();
    app.use(drain.drainGate);
    let release;
    const gate = new Promise((r) => {
      release = r;
    });
    app.post("/slow", async (_req, res) => {
      await gate;
      res.json({ done: true });
    });
    app.get("/fast", (_req, res) => res.json({ ok: true }));
    const server = http.createServer(app);
    return new Promise((r) => server.listen(0, "127.0.0.1", () => r({ server, release, port: server.address().port })));
  }

  const call = (port, method, p) =>
    new Promise((resolve, reject) => {
      const req = http.request({ host: "127.0.0.1", port, method, path: p, agent: false }, (res) => {
        let body = "";
        res.on("data", (c) => {
          body += c;
        });
        res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body: body ? JSON.parse(body) : null }));
      });
      req.on("error", reject);
      req.end();
    });

  test("the request already running finishes, a new one is told to go elsewhere, then it closes", async () => {
    const { server, release, port } = await listen();
    const running = call(port, "POST", "/slow");
    await new Promise((r) => setTimeout(r, 50));
    expect(drain.running()).toBe(1);

    const flush = jest.fn(() => Promise.resolve());
    const stopped = drain.drainAndClose({ server, flush, drainMaxMs: 5000, pollMs: 10 });

    const late = await call(port, "POST", "/fast");
    expect(late.status).toBe(503);
    expect(late.headers.connection).toBe("close");
    expect(late.body.error.code).toBe("RESTARTING");
    expect(server.listening).toBe(true);

    release();
    expect((await running).body).toEqual({ done: true });
    await stopped;
    expect(flush).toHaveBeenCalled();
    expect(server.listening).toBe(false);
  });

  test("nothing running: it closes at once", async () => {
    const { server } = await listen();
    const t = Date.now();
    await drain.drainAndClose({ server, drainMaxMs: 5000 });
    expect(Date.now() - t).toBeLessThan(1000);
    expect(server.listening).toBe(false);
  });

  test("the server mounts the gate first and drains on SIGTERM", () => {
    const server = read("src/server.js");
    expect(server.indexOf("drainGate")).toBeLessThan(server.indexOf("app.use(buildAccessLog"));
    expect(server).toMatch(/drainAndClose\(\{ server, io, flush: flushTelemetry \}\)/);
  });

  test("Docker waits long enough for the drain on api, api-standby and worker", () => {
    const compose = read("docker-compose.yml");
    for (const svc of ["api", "api-standby", "worker"]) {
      const block = compose.slice(compose.indexOf(`\n  ${svc}:\n`) + 1).split(/\n {2}[a-z][a-z0-9-]*:\n/)[0];
      const m = /stop_grace_period: (\d+)(s|m)/.exec(block);
      const seconds = m ? Number(m[1]) * (m[2] === "m" ? 60 : 1) : 0;
      expect([svc, seconds >= 20]).toEqual([svc, true]);
    }
    const sum = drain.DRAIN_MAX_MS + 3000 + 3000 + 500;
    expect(sum).toBeLessThan(17_000);
  });

  test("nginx retries a POST on the standby, but once, and never a slow one", () => {
    const conf = read("ops/nginx/praxis-proxy-retry.conf");
    expect(conf).toMatch(/^proxy_next_upstream error http_503 non_idempotent;$/m);
    // Never sent twice: a write that committed then timed out, or an app 502
    // that came after an attempted send (lead's question of 08/12).
    const list = conf.match(/^proxy_next_upstream (.*);$/m)[1].split(" ");
    expect(list).not.toContain("timeout");
    expect(list).not.toContain("http_502");
    expect(conf).toMatch(/^proxy_next_upstream_tries 2;$/m);
    expect(conf).toMatch(/^proxy_next_upstream_timeout 10s;$/m);
    const deploy = read("scripts/deploy.sh");
    expect(deploy.indexOf('echo "── nginx retry policy"')).toBeLessThan(deploy.indexOf('echo "── rolling api-standby"'));
    expect(deploy).toMatch(/nginx -t[^\n]*\n\s*nginx -s reload/);
  });
});

/**
 * An update restarts the standby, then the primary. Until 29/12/2026 each stop
 * cut every page in the company for good: `io.disconnectSockets(true)` goes
 * through the adapter to the OTHER server too, and tells its pages "io server
 * disconnect", after which socket.io never tries again. No rings, no live chat,
 * no `call:ended`, until somebody reloaded. The check here was a mocked `io`,
 * which agreed with the code; these are real servers and a real client.
 */
describe("an update does not cut the live connections for good (29/12/2026)", () => {
  const { io: connect } = require("socket.io-client");
  const drain = require("../../src/shared/http/drain");
  const { memoryBus, startNode, startFront } = require("../helpers/socket-cluster");

  const until = async (ok, ms) => {
    const end = Date.now() + ms;
    while (!ok() && Date.now() < end) await new Promise((r) => setTimeout(r, 20));
    return ok();
  };
  const stop = (node) => drain.drainAndClose({ server: node.server, io: node.io, pollMs: 10 });

  test("one server stops, then the other: the page stays on, or is back in about a second", async () => {
    const adapter = memoryBus();
    const joinAll = (s) => s.join("person");
    const primary = await startNode(adapter, joinAll);
    let standby = await startNode(adapter, joinAll);
    const front = await startFront(() => [primary.port, standby.port]);
    // Exactly the page's own transport (client/src/lib/comms-socket.ts), with
    // nothing in it that reconnects: a tab still running yesterday's app.
    const page = connect(`http://127.0.0.1:${front.port}`, { transports: ["websocket"], forceNew: true });
    const drops = [];
    const heard = [];
    page.on("disconnect", (reason) => drops.push(reason));
    page.on("ring", (n) => heard.push(n));
    try {
      expect(await until(() => page.connected, 3000)).toBe(true);
      expect(primary.io.of("/").sockets.size).toBe(1);

      // The standby is restarted first. Nobody is on it: nothing happens here.
      await stop(standby);
      await new Promise((r) => setTimeout(r, 200));
      expect(drops).toEqual([]);
      expect(page.connected).toBe(true);

      drain.__reset();
      standby = await startNode(adapter, joinAll);

      // Then the primary, which the page is on.
      const t = Date.now();
      await stop(primary);
      expect(await until(() => drops.length > 0, 1000)).toBe(true);
      expect(drops).toEqual(["transport close"]);
      expect(await until(() => page.connected, 4000)).toBe(true);
      expect(Date.now() - t).toBeLessThan(4000);

      // And it hears again, whichever server speaks.
      standby.io.to("person").emit("ring", 1);
      expect(await until(() => heard.length === 1, 1000)).toBe(true);
    } finally {
      page.disconnect();
      await stop(standby);
      await front.close();
      drain.__reset();
    }
  });
});

describe("one very long address cannot take both servers out (faults of 21 and 22/12/2026)", () => {
  const kb = (conf, name) => {
    const m = conf.match(new RegExp(`^${name} (?:(\\d+) )?(\\d+)k;$`, "m"));
    return m && { count: Number(m[1] || 1), size: Number(m[2]) };
  };

  test("nginx keeps room for a redirect that repeats the longest address it accepts", () => {
    const conf = read("ops/nginx/praxis-proxy-retry.conf");
    // 8 KB is the longest request line nginx takes; percent-encoding makes it at
    // most three times longer; the app's own headers are about 2 KB.
    expect(kb(conf, "proxy_buffer_size").size).toBeGreaterThanOrEqual(8 * 3 + 2);
    // What `nginx -t` insists on; a file it refuses would be put back on deploy.
    const one = kb(conf, "proxy_buffer_size").size;
    const { count, size } = kb(conf, "proxy_buffers");
    const busy = kb(conf, "proxy_busy_buffers_size").size;
    expect(busy).toBeGreaterThanOrEqual(Math.max(one, size));
    expect(busy).toBeLessThanOrEqual((count - 1) * size);
  });
});

describe("Infra 3: a failed deploy is announced with its step and recorded", () => {
  const { parse, record } = require("../../scripts/ops/deploy-event");

  test("the record keeps the last lines, scrubbed", () => {
    const row = parse(
      ["--sha=abcdef1234", "--previous=0011223344", "--outcome=failed", "--step=running migrations (platform + all tenants)", "--rc=1"],
      "error: relation already exists\npostgres://praxis:__pw__@db:5432/praxis",
    );
    expect(row).toMatchObject({ build_sha: "abcdef1234", outcome: "failed", exit_code: 1 });
    expect(row.detail).toContain("relation already exists");
    expect(row.detail).not.toContain("__pw__");
    expect(row.detail).toContain("<credentials>");
    expect(() => parse(["--outcome=maybe"], "")).toThrow(/unknown outcome/);
  });

  test("a failed migration is also a fault, at notice; a good deploy is not", async () => {
    const query = jest.fn(async () => ({ rows: [{ deploy_event_id: 7 }] }));
    const report = jest.fn(async () => ({}));
    const failed = parse(["--sha=abcdef1234", "--outcome=failed", "--step=running migrations (platform + all tenants)", "--rc=1"], "boom");
    expect(await record(failed, { query, report })).toBe(7);
    expect(report).toHaveBeenCalledWith(expect.objectContaining({ name: "MigrationFailed" }), expect.objectContaining({ severity: "notice", route: "deploy/migrate" }));

    report.mockClear();
    await record(parse(["--sha=abcdef1234", "--outcome=succeeded", "--rc=0"], ""), { query, report });
    expect(report).not.toHaveBeenCalled();
    expect(query.mock.calls[1][0]).toMatch(/INSERT INTO platform\.deploy_event/);
  });

  test("the migration creates the table the script writes", () => {
    const sql = read("migrations/platform/0139_deploy_event.sql");
    expect(sql).toMatch(/CREATE TABLE IF NOT EXISTS platform\.deploy_event/);
    for (const col of ["build_sha", "previous_sha", "deployer", "ref", "host", "outcome", "step", "exit_code", "detail"]) {
      expect(sql).toContain(col);
    }
  });

  // The trap itself, run by bash with the deploy's own function definitions.
  function runTrap({ output, announced = false, exitWith = 3 }) {
    const deploy = read("scripts/deploy.sh");
    const fn = (name) => {
      const start = deploy.indexOf(`${name}() {`);
      const end = deploy.indexOf("\n}\n", start);
      return deploy.slice(start, end + 3);
    };
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "deploy-trap-"));
    const out = path.join(dir, "out.log");
    fs.writeFileSync(out, output);
    const calls = path.join(dir, "calls.log");
    const script = [
      "set -euo pipefail",
      `DEPLOY_OUT='${out.replace(/\\/g, "/")}'`,
      `CALLS='${calls.replace(/\\/g, "/")}'`,
      "HOSTNAME_S=box BUILD_SHA=bbbbbbbbbb PREVIOUS_SHA=aaaaaaaaaa",
      announced ? "FAILURE_ANNOUNCED=1" : "",
      'announce() { printf "announce|%s\\n" "$1" >> "$CALLS"; }',
      'record_deploy() { printf "record|%s\\n" "$1" >> "$CALLS"; }',
      'record_deploy_event() { printf "event|%s|%s|%s\\n" "$1" "$2" "$3" >> "$CALLS"; }',
      fn("current_step"),
      fn("on_deploy_exit"),
      "trap on_deploy_exit EXIT",
      `false || exit ${exitWith}`,
    ].join("\n");
    const file = path.join(dir, "t.sh");
    fs.writeFileSync(file, script);
    try {
      execFileSync("bash", [file.replace(/\\/g, "/")], { stdio: "pipe" });
    } catch {
      // expected: the script exits non-zero
    }
    return fs.readFileSync(calls, "utf8");
  }

  test("a step that set -e ended is announced, naming the step, with its last lines", () => {
    const calls = runTrap({ output: "── disk\n── running migrations (platform + all tenants)\nERROR: column \"x\" does not exist\n" });
    expect(calls).toMatch(/record\|failed\(rc=3\)/);
    expect(calls).toMatch(/announce\|DEPLOY FAILED on box at: running migrations \(platform \+ all tenants\) \(exit 3\)/);
    expect(calls).toContain('column "x" does not exist');
    expect(calls).toMatch(/event\|failed\|running migrations \(platform \+ all tenants\)\|3/);
  });

  test("a failure already announced is not announced twice, and is still recorded", () => {
    const calls = runTrap({ output: "── tenant smoke test\n", announced: true });
    expect(calls).not.toMatch(/announce\|/);
    expect(calls).toMatch(/event\|failed\|tenant smoke test\|3/);
  });

  test("the deploy writes its output to the file the trap reads, and records a success", () => {
    const deploy = read("scripts/deploy.sh");
    expect(deploy).toMatch(/exec > >\(tee -a "\$DEPLOY_OUT"\) 2>&1/);
    expect(deploy).toMatch(/trap on_deploy_exit EXIT/);
    expect(deploy).toMatch(/trap - EXIT\nrecord_deploy_event succeeded "" 0/);
    expect(deploy).toMatch(/DEPLOY_OUTCOME="rolled_back"/);
  });
});

describe("Infra 5: the log outlives the container", () => {
  const { fileNameFor, rotatingStream } = require("../../src/shared/observability/log-file");

  test("the api, its standby and the worker each write their own file; scripts and tests none", () => {
    expect(fileNameFor({ env: { NODE_ENV: "production" }, main: "/app/src/server.js" })).toBe("api.log");
    expect(fileNameFor({ env: { NODE_ENV: "production", LOG_FILE_NAME: "api-standby" }, main: "/app/src/server.js" })).toBe("api-standby.log");
    expect(fileNameFor({ env: { NODE_ENV: "production" }, main: "/app/src/jobs/workers.js" })).toBe("worker.log");
    expect(fileNameFor({ env: { NODE_ENV: "production" }, main: "/app/scripts/ops/announce.js" })).toBeNull();
    expect(fileNameFor({ env: { NODE_ENV: "test" }, main: "/app/src/server.js" })).toBeNull();
    expect(fileNameFor({ env: { NODE_ENV: "production", LOG_FILE: "off" }, main: "/app/src/server.js" })).toBeNull();
  });

  test("it rotates past the size and keeps only the newest files", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "log-file-"));
    const file = path.join(dir, "api.log");
    const pino = require("pino");
    const stream = rotatingStream({ file, maxBytes: 100, keep: 2, destination: (o) => pino.destination({ ...o, sync: true }) });
    for (let i = 0; i < 12; i += 1) stream.write(`${JSON.stringify({ i, msg: "x".repeat(30) })}\n`);
    stream.flushSync();
    const names = fs.readdirSync(dir).sort();
    expect(names).toEqual(["api.log", "api.log.1", "api.log.2"]);
    expect(fs.readFileSync(`${file}.1`, "utf8")).toMatch(/"i":/);
  });
});
