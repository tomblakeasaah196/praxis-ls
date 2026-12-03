/**
 * Large downloads on the ops server (ops-server/backup-agent/agent.js).
 *
 * 3 Dec 2026: the first live 2 GB documents chunk was cut off at 96% when a
 * deploy restarted the main server's API mid-stream, and the server ignored
 * Range, so every retry would have started from zero. These tests run the
 * agent's real download code against a small local server that cuts the
 * connection part-way, and check the file still arrives whole.
 */
"use strict";

const http = require("http");
const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "praxis-agent-dl-"));
process.env.DATA_DIR = dataDir;
process.env.STATE_DIR = path.join(dataDir, "state");
process.env.DOWNLOAD_RETRY_WAITS_MS = "10,10,10";
process.env.AGENT_LOCK_BEAT_MS = "50";

const BODY = crypto.randomBytes(3 * 1024 * 1024);
const SHA = crypto.createHash("sha256").update(BODY).digest("hex");

let server;
let behaviour;
const seen = [];

beforeAll(async () => {
  server = http.createServer((req, res) => {
    const range = req.headers.range || null;
    seen.push(range);
    behaviour(req, res, range);
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  process.env.MAIN_URL = `http://127.0.0.1:${server.address().port}`;
});

afterAll(async () => {
  await new Promise((r) => server.close(r));
  fs.rmSync(dataDir, { recursive: true, force: true });
});

beforeEach(() => {
  seen.length = 0;
  jest.resetModules();
});

/** Serve BODY from `start`, honouring Range when `ranges` is true; cut after `cutAt` bytes once. */
function serve({ ranges = true, cutOnce = null } = {}) {
  let cut = cutOnce;
  return (req, res, range) => {
    let start = 0;
    const m = /^bytes=(\d+)-$/.exec(range || "");
    if (ranges && m) start = Number(m[1]);
    const part = BODY.subarray(start);
    const headers = { "Content-Length": String(part.length), "Content-Type": "application/octet-stream" };
    if (ranges && m) {
      res.writeHead(206, { ...headers, "Content-Range": `bytes ${start}-${BODY.length - 1}/${BODY.length}` });
    } else {
      res.writeHead(200, headers);
    }
    if (cut !== null) {
      const n = cut;
      cut = null;
      res.write(part.subarray(0, n), () => setTimeout(() => res.socket.destroy(), 20));
      return;
    }
    res.end(part);
  };
}

test("a download cut off part-way resumes with Range and arrives whole", async () => {
  behaviour = serve({ cutOnce: 1024 * 1024 });
  const agent = require("../../ops-server/backup-agent/agent.js");
  const r = await agent.fetchFile("t", "documents/docs-20261203T1602Z.tar.age", SHA);
  expect(r.fetched).toBe(true);
  const got = fs.readFileSync(path.join(dataDir, "documents", "docs-20261203T1602Z.tar.age"));
  expect(got.equals(BODY)).toBe(true);
  // The second request asked only for what was missing.
  expect(seen[0]).toBeNull();
  expect(seen[1]).toMatch(/^bytes=\d+-$/);
  expect(Number(/\d+/.exec(seen[1])[0])).toBeGreaterThan(0);
});

test("a full answer to a Range request starts the file again instead of appending", async () => {
  behaviour = serve({ ranges: false, cutOnce: 1024 * 1024 });
  const agent = require("../../ops-server/backup-agent/agent.js");
  const r = await agent.fetchFile("t", "documents/docs-20261203T1900Z.tar.age", SHA);
  expect(r.fetched).toBe(true);
  const got = fs.readFileSync(path.join(dataDir, "documents", "docs-20261203T1900Z.tar.age"));
  expect(got.length).toBe(BODY.length);
  expect(got.equals(BODY)).toBe(true);
});

test("a cut that keeps happening ends in plain words, keeping what arrived", async () => {
  behaviour = (req, res) => {
    res.writeHead(200, { "Content-Length": String(BODY.length) });
    res.write(BODY.subarray(0, 1000), () => setTimeout(() => res.socket.destroy(), 20));
  };
  const agent = require("../../ops-server/backup-agent/agent.js");
  await expect(agent.fetchFile("t", "documents/docs-20261204T0100Z.tar.age", SHA)).rejects.toThrow(
    /the connection was cut part-way \(4 tries\)/,
  );
});

test("a file the main server no longer offers is not retried", async () => {
  behaviour = (req, res) => {
    res.writeHead(404);
    res.end();
  };
  const agent = require("../../ops-server/backup-agent/agent.js");
  await expect(agent.fetchFile("t", "documents/docs-20261204T0700Z.tar.age", SHA)).rejects.toThrow(
    /^no longer offered by the main server$/,
  );
  expect(seen).toHaveLength(1);
});

test("a partial file as long as the whole file is kept, not fetched again", async () => {
  // A run stopped after the last byte and before the checksum: the server
  // answers 416 with the file's size, which equals what we already have.
  const rel = "documents/docs-20261204T1300Z.tar.age";
  const dest = path.join(dataDir, ...rel.split("/"));
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(`${dest}.partial`, BODY);
  behaviour = (req, res) => {
    res.writeHead(416, { "Content-Range": `bytes */${BODY.length}` });
    res.end();
  };
  const agent = require("../../ops-server/backup-agent/agent.js");
  const r = await agent.fetchFile("t", rel, SHA);
  expect(r.fetched).toBe(true);
  expect(seen).toEqual([`bytes=${BODY.length}-`]);
  expect(fs.readFileSync(dest).equals(BODY)).toBe(true);
});

describe("one run of the agent at a time", () => {
  const lockFile = () => path.join(process.env.STATE_DIR, "agent.lock");
  const ageLock = (minutes) => {
    const t = new Date(Date.now() - minutes * 60_000);
    fs.utimesSync(lockFile(), t, t);
  };
  afterEach(() => fs.rmSync(lockFile(), { force: true }));

  test("a second run is refused while the first is working", async () => {
    const first = require("../../ops-server/backup-agent/agent.js");
    expect(await first.acquireLock()).toBe(true);
    jest.resetModules();
    const second = require("../../ops-server/backup-agent/agent.js");
    expect(await second.acquireLock()).toBe(false);
    await first.releaseLock();
    expect(await second.acquireLock()).toBe(true);
    await second.releaseLock();
  });

  test("a lock left by a killed run is taken over, even when its process id looks alive", async () => {
    // 3 Dec 2026: every run is process 1 of its own container, so a lock left
    // by a run that a deploy killed read as alive and blocked every run for 12
    // hours. What counts now is whether the holder still touches the file.
    fs.mkdirSync(process.env.STATE_DIR, { recursive: true });
    fs.writeFileSync(lockFile(), JSON.stringify({ token: "gone", host: "old-container", pid: 1, at: new Date().toISOString() }));
    ageLock(6);
    const agent = require("../../ops-server/backup-agent/agent.js");
    expect(await agent.acquireLock()).toBe(true);
    expect(JSON.parse(fs.readFileSync(lockFile(), "utf8")).token).not.toBe("gone");
    await agent.releaseLock();
    expect(fs.existsSync(lockFile())).toBe(false);
  });

  test("a lock written by the previous version, with no token, is taken over once stale", async () => {
    fs.mkdirSync(process.env.STATE_DIR, { recursive: true });
    fs.writeFileSync(lockFile(), JSON.stringify({ pid: 1, at: new Date().toISOString() }));
    const agent = require("../../ops-server/backup-agent/agent.js");
    expect(await agent.acquireLock()).toBe(false); // just written: its run may be working
    ageLock(6);
    expect(await agent.acquireLock()).toBe(true);
    await agent.releaseLock();
  });

  test("a run gives back only its own lock", async () => {
    const agent = require("../../ops-server/backup-agent/agent.js");
    expect(await agent.acquireLock()).toBe(true);
    // Another run took over (this one had stopped touching it).
    fs.writeFileSync(lockFile(), JSON.stringify({ token: "someone-else", pid: 1 }));
    await agent.releaseLock();
    expect(JSON.parse(fs.readFileSync(lockFile(), "utf8")).token).toBe("someone-else");
  });

  test("the holder keeps its lock fresh while it works", async () => {
    const agent = require("../../ops-server/backup-agent/agent.js");
    expect(await agent.acquireLock()).toBe(true);
    ageLock(4);
    const before = fs.statSync(lockFile()).mtimeMs;
    await new Promise((r) => setTimeout(r, 200)); // AGENT_LOCK_BEAT_MS is 50 here
    expect(fs.statSync(lockFile()).mtimeMs).toBeGreaterThan(before + 60_000);
    await agent.releaseLock();
  });
});
