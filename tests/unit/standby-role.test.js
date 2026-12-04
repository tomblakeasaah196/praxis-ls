"use strict";

/**
 * "Never two writers" (doc/STANDBY_RUNBOOK.md): the signed note of which
 * server is in charge, the main server's guard that reads it, the switch
 * requests the ops server's watch service accepts, and which Cloudflare
 * records a switch may move.
 */

const fs = require("fs");
const os = require("os");
const path = require("path");

// A writable copy of the config, so the guard can be pointed at a test URL.
jest.mock("../../src/config/env", () => {
  const real = jest.requireActual("../../src/config/env");
  return { ...real, config: { ...real.config } };
});

const role = require("../../src/services/platform/standby/role");
const passes = require("../../src/services/platform/watch-pass");
const watch = require("../../ops-server/watch/watch");
const cloudflare = require("../../ops-server/standby/agent/cloudflare");
const { config } = require("../../src/config/env");

const ENC = "11".repeat(32);
const OTHER = "22".repeat(32);
const KEY = "AGE-SECRET-KEY-1" + "QPZRY9X8GF2TVDW0S3JN54KHCE6MUA7L".repeat(2).slice(0, 58);

describe("the role note", () => {
  test("signed with a key from ENCRYPTION_KEY, verified only with it", () => {
    const n = role.sign(ENC, { active: "standby", epoch: 3, at: "2026-12-04T10:00:00Z" });
    expect(role.verify(ENC, n)).toEqual({ active: "standby", epoch: 3, at: "2026-12-04T10:00:00Z" });
    expect(role.verify(OTHER, n)).toBeNull();
  });

  test("a changed side, epoch or time is refused", () => {
    const n = role.sign(ENC, { active: "standby", epoch: 3, at: "2026-12-04T10:00:00Z" });
    expect(role.verify(ENC, { ...n, active: "main" })).toBeNull();
    expect(role.verify(ENC, { ...n, epoch: 4 })).toBeNull();
    expect(role.verify(ENC, { ...n, at: "2026-12-04T10:00:01Z" })).toBeNull();
    for (const junk of [null, {}, { active: "x" }, "x"]) expect(role.verify(ENC, junk)).toBeNull();
  });

  test("the higher epoch wins", () => {
    const a = { active: "main", epoch: 2 };
    const b = { active: "standby", epoch: 3 };
    expect(role.newer(a, b)).toBe(b);
    expect(role.newer(b, a)).toBe(b);
    expect(role.newer(null, a)).toBe(a);
  });

  test("refuses to sign without a proper key or side", () => {
    expect(() => role.sign("short", { active: "main", epoch: 1 })).toThrow(/ENCRYPTION_KEY/);
    expect(() => role.sign(ENC, { active: "both", epoch: 1 })).toThrow(/main or standby/);
  });
});

describe("the main server's guard", () => {
  const guard = require("../../src/services/platform/standby/role-guard");
  const saved = { url: config.STANDBY_ROLE_URL, cache: config.STANDBY_ROLE_CACHE, enc: config.ENCRYPTION_KEY };
  let dir;
  const realFetch = global.fetch;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "praxis-role-"));
    Object.assign(config, { STANDBY_ROLE_URL: "https://ops.example.test/watch/role", STANDBY_ROLE_CACHE: path.join(dir, "role.json"), ENCRYPTION_KEY: ENC });
  });
  afterEach(() => {
    Object.assign(config, { STANDBY_ROLE_URL: saved.url, STANDBY_ROLE_CACHE: saved.cache, ENCRYPTION_KEY: saved.enc });
    global.fetch = realFetch;
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const serve = (note) => {
    global.fetch = async () => ({ ok: true, status: 200, json: async () => note });
  };

  test("the ops server's note decides, and is kept on disk", async () => {
    serve(role.sign(ENC, { active: "standby", epoch: 5 }));
    expect(await guard.current()).toMatchObject({ active: "standby", epoch: 5, source: "ops server" });
    expect(JSON.parse(fs.readFileSync(config.STANDBY_ROLE_CACHE, "utf8")).epoch).toBe(5);
  });

  test("when the ops server cannot be reached, the note kept on disk still holds", async () => {
    fs.writeFileSync(config.STANDBY_ROLE_CACHE, JSON.stringify(role.sign(ENC, { active: "standby", epoch: 5 })));
    global.fetch = async () => {
      throw new Error("ETIMEDOUT");
    };
    expect(await guard.current()).toMatchObject({ active: "standby", epoch: 5 });
  });

  test("an older note fetched never undoes a newer one kept", async () => {
    fs.writeFileSync(config.STANDBY_ROLE_CACHE, JSON.stringify(role.sign(ENC, { active: "main", epoch: 7 })));
    serve(role.sign(ENC, { active: "standby", epoch: 6 }));
    expect(await guard.current()).toMatchObject({ active: "main", epoch: 7 });
  });

  test("a note that does not verify is ignored, and with nothing known this server is active", async () => {
    serve(role.sign(OTHER, { active: "standby", epoch: 9 }));
    expect(await guard.current()).toMatchObject({ active: "main", epoch: 0 });
  });

  test("off when no URL is set: this server always starts", async () => {
    config.STANDBY_ROLE_URL = "";
    await expect(guard.gate("api")).resolves.toMatchObject({ active: "main", source: "off" });
  });
});

describe("switch requests on the ops server's watch service", () => {
  let dir;
  const saved = { ...watch.CFG };
  function req(body, headers = {}) {
    const chunks = [Buffer.from(JSON.stringify(body))];
    return { method: "POST", url: "/watch/switch", headers, socket: { remoteAddress: "203.0.113.7" }, async *[Symbol.asyncIterator]() { yield* chunks; } };
  }
  async function post(body, headers) {
    const res = { status: null, body: "" };
    res.writeHead = (s) => (res.status = s);
    res.end = (b) => (res.body = b || "");
    await watch.handle(req(body, headers), res);
    return { status: res.status, json: res.body ? JSON.parse(res.body) : null };
  }
  const requests = () => fs.readdirSync(watch.CFG.requestsDir).filter((n) => n.endsWith(".json")).map((n) => JSON.parse(fs.readFileSync(path.join(watch.CFG.requestsDir, n), "utf8")));

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "praxis-switch-"));
    Object.assign(watch.CFG, { keyFile: path.join(dir, "watch.key"), stateDir: path.join(dir, "state"), requestsDir: path.join(dir, "requests"), standbyRole: path.join(dir, "role.json") });
    fs.writeFileSync(watch.CFG.keyFile, passes.deriveKey(KEY));
  });
  afterEach(() => {
    Object.assign(watch.CFG, saved);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const token = (action, extra = {}) => passes.sign(KEY, { sub: `switch:abc:${Math.random()}`, email: "owner@example.test", kind: "switch", caps: ["ops.restore", `standby:${action}`], ms: 600_000, ...extra }).pass;

  test("a ten-minute permission for that action is accepted once, and left for the agent", async () => {
    const t = token("switch-now");
    const ok = await post({ action: "switch-now", token: t });
    expect(ok.status).toBe(202);
    expect(requests()).toEqual([expect.objectContaining({ action: "switch-now", by: "owner@example.test", via: "console" })]);
    expect((await post({ action: "switch-now", token: t })).json.error.code).toBe("ALREADY_USED");
  });

  test("a permission for the other action, without ops.restore, or a plain pass is refused", async () => {
    expect((await post({ action: "switch-now", token: token("switch-back-now") })).status).toBe(401);
    expect((await post({ action: "switch-now", token: token("switch-now", { caps: ["standby:switch-now"] }) })).status).toBe(401);
    const pass = passes.sign(KEY, { sub: "u1", caps: ["ops.read", "ops.restore"] }).pass;
    expect((await post({ action: "switch-now", token: pass })).status).toBe(401);
    expect(fs.existsSync(watch.CFG.requestsDir) ? requests() : []).toEqual([]);
  });

  test("the email link needs this device's pass too, and can only switch over", async () => {
    const link = passes.sign(KEY, { sub: "switch-link:j1:inc-20261204T1000", kind: "switch-link", caps: ["standby:switch-now"], ms: 900_000 }).pass;
    expect((await post({ action: "switch-now", link })).json.error.code).toBe("PASS_REQUIRED");
    expect((await post({ action: "switch-back-now", link })).status).toBe(400);
    const pass = passes.sign(KEY, { sub: "u1", email: "owner@example.test", caps: ["ops.read"] }).pass;
    const ok = await post({ action: "switch-now", link }, { authorization: `Bearer ${pass}` });
    expect(ok.status).toBe(202);
    expect(requests()[0]).toMatchObject({ action: "switch-now", via: "email link", incident: "inc-20261204T1000" });
  });

  test("the role note is served as written, without a pass", async () => {
    const note = role.sign(ENC, { active: "main", epoch: 1 });
    fs.writeFileSync(watch.CFG.standbyRole, JSON.stringify(note));
    const res = { status: null, body: "" };
    res.writeHead = (s) => (res.status = s);
    res.end = (b) => (res.body = b || "");
    await watch.handle({ method: "GET", url: "/watch/role", headers: {}, socket: {} }, res);
    expect(res.status).toBe(200);
    expect(JSON.parse(res.body)).toEqual(note);
  });
});

describe("which Cloudflare records a switch moves", () => {
  const list = [
    { id: "1", type: "A", name: "praxisls.com", proxied: true, content: "198.51.100.1" },
    { id: "2", type: "A", name: "*.praxisls.com", proxied: true, content: "198.51.100.1" },
    { id: "3", type: "A", name: "admin.praxisls.com", proxied: false, content: "203.0.113.2" },
    { id: "4", type: "A", name: "turn.praxisls.com", proxied: false, content: "198.51.100.1" },
    { id: "5", type: "A", name: "mail.praxisls.com", proxied: false, content: "192.0.2.9" },
    { id: "6", type: "CNAME", name: "www.praxisls.com", proxied: true, content: "praxisls.com" },
  ];

  test("only proxied A records pointing at the server being left", () => {
    expect(cloudflare.movable(list, "198.51.100.1").map((r) => r.name)).toEqual(["praxisls.com", "*.praxisls.com"]);
  });

  test("never the DNS-only ones: the relays, mail, the admin console", () => {
    const names = cloudflare.movable(list, "198.51.100.1").map((r) => r.name);
    for (const n of ["turn.praxisls.com", "mail.praxisls.com", "admin.praxisls.com"]) expect(names).not.toContain(n);
  });
});
