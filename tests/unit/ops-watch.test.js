"use strict";

/**
 * PR 3 of the operations platform (doc/OPS_ADMIN_CONSOLE.md): the watch pass
 * both servers sign and check, and the ops server's watch service.
 */

const fs = require("fs");
const os = require("os");
const path = require("path");

const passes = require("../../src/services/platform/watch-pass");
const watch = require("../../ops-server/watch/watch");

// A well-formed key (the agent's own pattern), not a real one.
const KEY = "AGE-SECRET-KEY-1" + "QPZRY9X8GF2TVDW0S3JN54KHCE6MUA7L".repeat(2).slice(0, 58);
const OTHER = "AGE-SECRET-KEY-1" + "L7AUM6ECHK45NJ3S0WDVT2FG8X9YRZPQ".repeat(2).slice(0, 58);
const T0 = Date.parse("2026-12-03T10:00:00Z");

describe("watch pass", () => {
  test("a pass signed with the backup key verifies with it, and only with it", () => {
    const { pass, payload } = passes.sign(KEY, { sub: "u1", email: "a@example.test", name: "A", caps: ["ops.read"] }, T0);
    const ok = passes.verify(KEY, pass, T0 + 1000);
    expect(ok).toEqual({ ok: true, payload });
    expect(ok.payload).toMatchObject({ v: 1, kind: "pass", sub: "u1", caps: ["ops.read"] });
    expect(passes.verify(OTHER, pass, T0).reason).toBe("bad_signature");
  });

  test("lasts 30 days, then expires", () => {
    const { pass, expires_at } = passes.sign(KEY, { sub: "u1" }, T0);
    expect(Date.parse(expires_at) - T0).toBe(30 * 24 * 3_600_000);
    expect(passes.verify(KEY, pass, T0 + 29 * passes.DAY_MS).ok).toBe(true);
    expect(passes.verify(KEY, pass, T0 + 31 * passes.DAY_MS).reason).toBe("expired");
  });

  test("a changed payload or a junk string is refused", () => {
    const { pass } = passes.sign(KEY, { sub: "u1", caps: ["ops.read"] }, T0);
    const [body, mac] = pass.split(".");
    const forged = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(body, "base64url")), caps: ["ops.restore"] })).toString("base64url");
    expect(passes.verify(KEY, `${forged}.${mac}`, T0).reason).toBe("bad_signature");
    for (const junk of ["", "abc", "a.b.c", ".", null, undefined]) expect(passes.verify(KEY, junk, T0).ok).toBe(false);
    expect(passes.verify(null, pass, T0).reason).toBe("no_key");
  });

  test("uses the backup key's derived label, apart from the backup agent's token", () => {
    // Two derivations from one key: a pass must never double as the agent token.
    const crypto = require("crypto");
    const agent = crypto.createHmac("sha256", KEY).update("praxis-backup-agent:v1").digest("hex");
    const { pass } = passes.sign(KEY, { sub: "u1" }, T0);
    expect(pass).not.toContain(agent);
    expect(passes.LABEL).not.toBe("praxis-backup-agent:v1");
  });
});

describe("watch service", () => {
  let dir;
  const saved = { ...watch.CFG };

  function fakeReq({ method = "GET", url, headers = {}, body } = {}) {
    const chunks = body === undefined ? [] : [Buffer.from(typeof body === "string" ? body : JSON.stringify(body))];
    return {
      method,
      url,
      headers,
      socket: { remoteAddress: "203.0.113.9" },
      async *[Symbol.asyncIterator]() {
        yield* chunks;
      },
    };
  }
  function fakeRes() {
    const res = { status: null, headers: null, body: "" };
    res.writeHead = (s, h) => {
      res.status = s;
      res.headers = h;
    };
    res.end = (b) => {
      res.body = b || "";
    };
    return res;
  }
  async function call(opts) {
    const res = fakeRes();
    await watch.handle(fakeReq(opts), res);
    return { status: res.status, json: res.body ? JSON.parse(res.body) : null, headers: res.headers };
  }

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "praxis-watch-"));
    Object.assign(watch.CFG, {
      watcherFile: path.join(dir, "watcher", "status.json"),
      agentState: path.join(dir, "state", "state.json"),
      dataDir: path.join(dir, "data"),
      keyFile: path.join(dir, "watch.key"),
      stateDir: path.join(dir, "watch-state"),
    });
    fs.mkdirSync(path.join(dir, "watcher"));
    fs.mkdirSync(path.join(dir, "state"));
    // The watch service holds only the key DERIVED from the backup key.
    fs.writeFileSync(watch.CFG.keyFile, passes.deriveKey(KEY));
    fs.writeFileSync(
      watch.CFG.watcherFile,
      JSON.stringify({ checked_at: new Date().toISOString(), targets: [{ key: "app", name: "App", ok: false, ms: 10000, detail: "ECONNREFUSED", down_since: "2026-12-03T09:58:00.000Z" }] }),
    );
    fs.writeFileSync(
      watch.CFG.agentState,
      JSON.stringify({ last_report_at: "2026-12-03T09:30:00.000Z", pull_failures: 2, last_test: { set_id: "20261129T0100Z", ok: true, finished_at: "2026-11-29T03:40:00.000Z", databases: 4, tables: 812, rows_checked: 99, mismatches: [], restore_errors: [], detail: { big: "x" } } }),
    );
    for (const [tier, id] of [["daily", "20261203T0100Z"], ["6h", "20261203T0700Z"], ["monthly", "20261201T0100Z"]]) {
      fs.mkdirSync(path.join(dir, "data", "sets", tier, id), { recursive: true });
      fs.writeFileSync(path.join(dir, "data", "sets", tier, id, ".complete"), JSON.stringify({ status: "OK" }));
    }
    fs.mkdirSync(path.join(dir, "data", "sets", "6h", "20261203T1300Z"), { recursive: true }); // still arriving
    fs.mkdirSync(path.join(dir, "data", "documents"));
    fs.writeFileSync(path.join(dir, "data", "documents", "docs-20261203T0100Z.tar.age"), "x");
  });

  afterEach(() => {
    Object.assign(watch.CFG, saved);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  test("health is 204 while the watcher writes, 503 when it has stopped, with no body", async () => {
    expect(await call({ url: "/watch/health" })).toMatchObject({ status: 204, json: null });
    const old = (Date.now() - 10 * 60_000) / 1000;
    fs.utimesSync(watch.CFG.watcherFile, old, old);
    expect((await call({ url: "/watch/health" })).status).toBe(503);
  });

  test("the overview needs a pass", async () => {
    expect((await call({ url: "/watch/overview" })).json.error.code).toBe("PASS_REQUIRED");
    const bad = await call({ url: "/watch/overview", headers: { authorization: "Bearer nope.nope" } });
    expect(bad).toMatchObject({ status: 401, json: { error: { code: "PASS_INVALID" } } });
  });

  test("with a pass: main server checks, the sets held here, the last test and no Restore yet", async () => {
    const { pass } = passes.sign(KEY, { sub: "u1", name: "Owner", caps: ["ops.read"] });
    const r = await call({ url: "/watch/overview", headers: { authorization: `Bearer ${pass}` } });
    expect(r.status).toBe(200);
    expect(r.headers["Cache-Control"]).toBe("no-store");
    const d = r.json.data;
    expect(d.main.fresh).toBe(true);
    expect(d.main.targets[0]).toMatchObject({ key: "app", ok: false, down_since: "2026-12-03T09:58:00.000Z" });
    // Newest first, and the set still arriving is not counted.
    expect(d.backups.sets.map((s) => s.id)).toEqual(["20261203T0700Z", "20261203T0100Z", "20261201T0100Z"]);
    expect(d.backups.latest).toMatchObject({ id: "20261203T0700Z", tier: "6h", at: "2026-12-03T07:00:00.000Z" });
    expect(d.backups.documents).toBe(1);
    expect(d.backups.agent).toMatchObject({ pull_failures: 2, fresh: true });
    expect(d.restore_test).toEqual({
      set_id: "20261129T0100Z",
      ok: true,
      started_at: null,
      finished_at: "2026-11-29T03:40:00.000Z",
      databases: 4,
      tables: 812,
      rows_checked: 99,
      mismatches: 0,
      restore_errors: 0,
      error: null,
    });
    expect(d.restore).toEqual({ available: false });
    expect(d.pass.name).toBe("Owner");
  });

  test("a one-time link is not a pass, redeems once, and the pass it gives works", async () => {
    const { url } = watch.makeLink(KEY, "Owner");
    const link = url.split("?link=")[1];
    expect(url.startsWith("https://admin.praxisls.com/#/ops/server?link=")).toBe(true);
    // A link cannot be used as a pass directly.
    expect((await call({ url: "/watch/overview", headers: { authorization: `Bearer ${link}` } })).status).toBe(401);

    const first = await call({ method: "POST", url: "/watch/redeem", body: { link } });
    expect(first.status).toBe(200);
    const again = await call({ method: "POST", url: "/watch/redeem", body: { link } });
    expect(again.json.error.code).toBe("LINK_USED");

    const r = await call({ url: "/watch/overview", headers: { authorization: `Bearer ${first.json.data.pass}` } });
    expect(r.status).toBe(200);
    // A pass from a normal sign-in is not a link either.
    const { pass } = passes.sign(KEY, { sub: "u1" });
    expect((await call({ method: "POST", url: "/watch/redeem", body: { link: pass } })).json.error.code).toBe("LINK_INVALID");
  });

  test("a pass the MAIN server signs with the backup key verifies with the derived key alone", async () => {
    const { pass } = passes.sign(KEY, { sub: "u9", caps: ["ops.read"] });
    const r = await call({ url: "/watch/overview", headers: { authorization: `Bearer ${pass}` } });
    expect(r.status).toBe(200);
    // And the derived key is not the backup key, nor does the file contain it.
    expect(fs.readFileSync(watch.CFG.keyFile, "utf8")).not.toContain("AGE-SECRET-KEY");
  });

  test("a withdrawn pass is refused, for that person or for everyone", async () => {
    const T = Date.now();
    const mine = passes.sign(KEY, { sub: "u1", email: "Owner@Example.test" }, T - 60_000).pass;
    const other = passes.sign(KEY, { sub: "u2" }, T - 60_000).pass;
    await watch.revoke("owner@example.test", T);
    expect((await call({ url: "/watch/overview", headers: { authorization: `Bearer ${mine}` } })).status).toBe(401);
    expect((await call({ url: "/watch/overview", headers: { authorization: `Bearer ${other}` } })).status).toBe(200);
    // A pass issued after the withdrawal works again.
    const fresh = passes.sign(KEY, { sub: "u1", email: "owner@example.test" }, T + 2000).pass;
    expect((await call({ url: "/watch/overview", headers: { authorization: `Bearer ${fresh}` } })).status).toBe(200);
    await watch.revoke("all", T + 5000);
    expect((await call({ url: "/watch/overview", headers: { authorization: `Bearer ${other}` } })).status).toBe(401);
  });

  test("two redeems of one link at the same moment: exactly one wins", async () => {
    const link = watch.makeLink(KEY, "Owner").url.split("?link=")[1];
    const results = await Promise.all([1, 2, 3].map(() => call({ method: "POST", url: "/watch/redeem", body: { link } })));
    expect(results.map((r) => r.status).sort()).toEqual([200, 401, 401]);
  });

  test("no key on the server: a clear 503, not a crash", async () => {
    fs.rmSync(watch.CFG.keyFile);
    const r = await call({ url: "/watch/overview", headers: { authorization: "Bearer x.y" } });
    expect(r).toMatchObject({ status: 503, json: { error: { code: "NO_KEY" } } });
  });

  test("repeated failures from one address are slowed down", () => {
    const ip = "198.51.100.7";
    for (let i = 0; i < 20; i += 1) watch.failed(ip, T0);
    expect(watch.limited(ip, T0 + 1000)).toBe(true);
    expect(watch.limited(ip, T0 + 16 * 60_000)).toBe(false);
  });

  test("the address is the one Caddy wrote, never one a visitor sent first", () => {
    expect(watch.clientIp({ headers: { "x-forwarded-for": "1.2.3.4, 203.0.113.5" }, socket: {} })).toBe("203.0.113.5");
    expect(watch.clientIp({ headers: {}, socket: { remoteAddress: "10.0.0.2" } })).toBe("10.0.0.2");
  });
});

describe("the live copy's status on the watch service (doc/STANDBY.md)", () => {
  const now = Date.parse("2026-12-04T12:00:00Z");
  const doc = {
    at: "2026-12-04T11:59:55Z",
    role: "standby",
    main: { reachable: true },
    databases: [
      { db: "tenant_smartls", level: "ok", says: "up to the second", lagSeconds: 0.4, lagBytes: 120, tablesTotal: 839, tablesReady: 839, deferred: 0 },
      { db: "praxislsdata", level: "weird", says: "x", lagSeconds: "no" },
    ],
    app: { up: true, commit: "0123456789abcdef", standby: true },
    build: { built: "0123456789ab", building: null },
    settings: { capturedAt: "2026-12-04T10:00:00Z" },
    problems: [],
    history: [{ at: "2026-12-01T22:00:00Z", event: "promote", ms: 41000, reason: "drill", received: { secret: "x" } }],
  };

  test("is shaped to what the console needs, and fresh while recent", () => {
    const s = watch.standbyShape({ doc, mtimeMs: now - 10_000 }, now);
    expect(s.fresh).toBe(true);
    expect(s.role).toBe("standby");
    expect(s.databases[0]).toMatchObject({ db: "tenant_smartls", level: "ok", lag_seconds: 0.4, tables_ready: 839 });
    // An unknown level reads as broken, a non-number as none.
    expect(s.databases[1]).toMatchObject({ level: "broken", lag_seconds: null });
    expect(s.app).toEqual({ up: true, commit: "0123456789ab", standby: true });
    // History carries the event and its timing, nothing else of the record.
    expect(s.history).toEqual([{ at: "2026-12-01T22:00:00Z", event: "promote", ms: 41000, reason: "drill" }]);
    expect(JSON.stringify(s)).not.toMatch(/secret/);
  });

  test("goes stale after two minutes, and is null before the agent has written", () => {
    expect(watch.standbyShape({ doc, mtimeMs: now - 3 * 60_000 }, now).fresh).toBe(false);
    expect(watch.standbyShape(null, now)).toBeNull();
  });

  test("every image the live copy runs is pinned by digest", () => {
    const root = path.join(__dirname, "..", "..");
    const compose = fs.readFileSync(path.join(root, "ops-server/standby/docker-compose.yml"), "utf8");
    const images = compose.match(/image: [^\s]+/g).map((l) => l.slice(7)).filter((i) => !i.startsWith("praxis-standby"));
    expect(images.length).toBeGreaterThanOrEqual(3);
    for (const i of images) expect(i).toMatch(/@sha256:[0-9a-f]{64}$/);
    expect(fs.readFileSync(path.join(root, "ops-server/standby/link/Dockerfile"), "utf8")).toMatch(/^FROM alpine:[\d.]+@sha256:[0-9a-f]{64}$/m);
  });

  test("the watch service reads it read-only", () => {
    const edge = fs.readFileSync(path.join(__dirname, "..", "..", "ops-server/edge/docker-compose.yml"), "utf8");
    expect(edge).toMatch(/- \.\.\/standby\/state:\/standby:ro/);
  });
});

describe("ops server bundle", () => {
  const root = path.join(__dirname, "..", "..");
  const read = (p) => fs.readFileSync(path.join(root, p), "utf8");

  test("the console on the ops server calls the main server, and the CSP names exactly that origin", () => {
    const caddy = read("ops-server/edge/conf/Caddyfile");
    expect(caddy).toMatch(/connect-src 'self' \{\$API_ORIGIN:https:\/\/praxisls\.com\} \{\$API_WS_ORIGIN:wss:\/\/praxisls\.com\}/);
    expect(read("ops-server/deploy/bundle.sh")).toMatch(/VITE_PLATFORM_API_BASE:-https:\/\/praxisls\.com\/api\/platform/);
    expect(read(".github/workflows/deploy-ops.yaml")).toMatch(/VITE_PLATFORM_API_BASE: https:\/\/praxisls\.com\/api\/platform/);
    // A console installed before the move calls /api here: it gets a reason, not index.html.
    expect(caddy).toMatch(/@old_api path \/api\/\* \/socket\.io\/\*/);
    expect(caddy).toMatch(/CONSOLE_OUTDATED[^\n]*410/);
  });

  test("the login page has no API box any more", () => {
    const login = read("platform-console/src/features/Login.tsx");
    expect(login).not.toMatch(/API Endpoint|setBase/);
    expect(read("platform-console/src/lib/api.ts")).not.toMatch(/localStorage\.getItem\([^)]*apibase/);
  });

  test("only Caddy publishes ports; the watch service is not root, mounts read-only, never the backup key", () => {
    const compose = read("ops-server/edge/docker-compose.yml");
    const watchPart = compose.slice(compose.indexOf("  watch:"));
    expect(watchPart).not.toMatch(/\n {4}ports:/);
    expect(watchPart).toMatch(/user: "2470:2470"/);
    expect(watchPart).not.toMatch(/backup\.key/);
    expect(watchPart).toMatch(/- \.\/secrets:\/secrets:ro/);
    for (const m of watchPart.match(/- \.\.\/backups\/[^\n]+/g)) expect(m).toMatch(/:ro$/);
  });

  test("images are pinned by digest, the same digest everywhere", () => {
    const files = ["ops-server/edge/docker-compose.yml", "ops-server/deploy/install-all.sh", "ops/monitoring/watcher/docker-compose.yml", "ops-server/backup-agent/Dockerfile", "ops-server/standby/agent/Dockerfile"];
    const refs = files.flatMap((f) => read(f).match(/\b(?:caddy|node):\d[\w.-]*(?:@sha256:[0-9a-f]{64})?/g) || []);
    expect(refs.length).toBeGreaterThan(0);
    for (const r of refs) expect(r).toMatch(/@sha256:[0-9a-f]{64}$/);
    expect(new Set(refs.filter((r) => r.startsWith("node:"))).size).toBe(1);
  });

  test("the job holding the deploy key runs no npm, no checkout and no repository script", () => {
    const wf = read(".github/workflows/deploy-ops.yaml");
    // Comment lines say what the job does not do; read only what it runs.
    const code = (t) => t.split("\n").filter((l) => !/^\s*#/.test(l)).join("\n");
    const deployJob = code(wf.slice(wf.indexOf("\n  deploy:")));
    const buildJob = wf.slice(wf.indexOf("\n  build:"), wf.indexOf("\n  deploy:"));
    expect(deployJob).toMatch(/environment: ops/);
    expect(deployJob).not.toMatch(/npm|actions\/checkout|bash ops-server|node /);
    expect(buildJob).not.toMatch(/OPS_DEPLOY_KEY|environment:/);
    // The console deployed is the commit the main server reports running.
    expect(buildJob).toMatch(/api\/health/);
    // ...and only if main already contains it, checked before any package is installed.
    const ancestor = buildJob.indexOf("git merge-base --is-ancestor");
    expect(ancestor).toBeGreaterThan(-1);
    expect(ancestor).toBeLessThan(buildJob.indexOf("npm ci"));
    expect(buildJob).toMatch(/fetch-depth: 0/);
  });

  test("nothing in the ops-server files names an address", () => {
    const files = [
      "ops-server/edge/conf/Caddyfile",
      "ops-server/edge/docker-compose.yml",
      "ops-server/deploy/bundle.sh",
      "ops-server/deploy/install-all.sh",
      "ops-server/deploy/receive.sh",
      "ops-server/deploy/bootstrap.sh",
      "ops-server/deploy/tls-mode.sh",
      "ops-server/watch/watch.js",
      "ops-server/standby/docker-compose.yml",
      "ops-server/standby/install.sh",
      "ops-server/standby/agent/agent.js",
      "ops-server/standby/agent/plan.js",
      "ops-server/standby/agent/controller.js",
      "ops-server/standby/agent/cloudflare.js",
      "ops-server/standby/agent/switch.js",
      "ops-server/standby/cloudflare-real-ip.sh",
      "ops-server/standby/link/link.sh",
      ".github/workflows/deploy-ops.yaml",
    ];
    // Loopback and "every interface" are not addresses anyone could find the server by.
    // Cloudflare's published ranges (a.b.c.d/nn) are Cloudflare's, not ours.
    const named = (f) => (read(f).match(/\b\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}\b(?!\/\d)/g) || []).filter((a) => !a.startsWith("127.") && a !== "0.0.0.0");
    for (const f of files) expect([f, named(f)]).toEqual([f, []]);
  });
});
