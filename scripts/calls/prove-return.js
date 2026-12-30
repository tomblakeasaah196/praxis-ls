#!/usr/bin/env node
/**
 * PROOF: a call comes back by itself (owner, 29/12/2026, points 14, 15, 19).
 *
 * The whole app (API, database, live connection, the built client) and real
 * Chromium browsers, each in a network of its own:
 *
 *   - a network namespace per browser, so taking its network away takes away
 *     everything it has, the live connection included;
 *   - a firewall in it that drops UDP it did not ask for, as every home router
 *     and mobile network does: without that, a new address is reached by luck;
 *   - a change of network really REMOVES the old address and brings up another
 *     card with another one. Where the old address stays reachable, designs that
 *     fail in the field pass.
 *
 * The live connection is the one people have, a websocket over TLS, and the
 * script stops where it is not: on http the app's own headers ask for wss, and
 * everything here would be measured on the app's second way in.
 *
 * What counts as sound: audio packets arriving on the newest connection AND the
 * element that plays them playing, with the browser's strict autoplay rule on.
 *
 *   sudo -E node scripts/calls/prove-return.js            all, about two minutes
 *   sudo -E node scripts/calls/prove-return.js refresh    only these scenes
 *   … --keep                                              keep logs and pictures
 *
 * It needs Linux, root (for `ip netns`), redis-server, client/dist
 * (`npm run build` in client) and a THROWAWAY Postgres with a provisioned tenant,
 * named by the same variables as in CI (.github/workflows/ci.yaml, `migrations`).
 * It makes people and calls in that tenant (PROOF_TENANT, `citenant`), so it
 * refuses any database that is not on this machine. Not a CI job: no runner of
 * ours gives a job namespaces, and tests/integration/call-hold.test.js and
 * client/src/features/comms/call/call-return.test.ts hold the rules there.
 */
/* global window, document, localStorage, HTMLMediaElement, AudioBufferSourceNode -- in the page, not here */
"use strict";

const crypto = require("crypto");
const fs = require("fs");
const http = require("http");
const netSockets = require("net");
const os = require("os");
const path = require("path");
const tls = require("tls");
const { execFileSync, spawn } = require("child_process");

const ROOT = path.resolve(__dirname, "../..");
const CLIENT = path.join(ROOT, "client");
const SLUG = process.env.PROOF_TENANT || "citenant";
const BASE_DOMAIN = "praxisls.com";
const PORT = Number(process.env.PROOF_PORT || 8093);
const REDIS_PORT = PORT + 100;
const TLS_PORT = PORT + 200;
/** The server's own address, on this machine alone. */
const SERVER_IP = "10.76.0.1";
const ORIGIN = `https://${SLUG}.${BASE_DOMAIN}:${TLS_PORT}`;
const PASSWORD = "Proof-pass-1234";
/** Scenes at the same time: a browser is two or three busy processes. */
const AT_ONCE = Number(process.env.PROOF_AT_ONCE || Math.max(1, Math.floor(os.cpus().length * 0.75)));

const { chromium } = (() => {
  for (const name of ["playwright", "@playwright/test"]) {
    try {
      return require(require.resolve(name, { paths: [CLIENT, ROOT, ...module.paths] }));
    } catch { /* @silent:parse — the other name, then. */ }
  }
  throw new Error("Playwright is not installed: npm ci in client");
})();
const CHROMIUM = process.env.PROOF_CHROMIUM || (fs.existsSync("/opt/pw-browsers/chromium") ? "/opt/pw-browsers/chromium" : chromium.executablePath());

const work = fs.mkdtempSync(path.join(os.tmpdir(), "praxis-calls-"));
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const sh = (cmd, ...args) => execFileSync(cmd, args, { stdio: ["ignore", "pipe", "pipe"] }).toString();
/** Undo, last first. */
const undo = [];

/* ── The network ─────────────────────────────────────────────────────────── */

let nets = 0;
/** This run's own names: the kernel lets go of an old card a moment late. */
const RUN = process.pid.toString(36);
/** One person's network: two cards, Wi-Fi and mobile, one of them up. */
class Net {
  constructor() {
    this.n = ++nets;
    this.ns = `pxcall-${RUN}-${this.n}`;
    this.moves = 0;
    sh("ip", "netns", "add", this.ns);
    undo.push(() => sh("ip", "netns", "del", this.ns));
    // By name: the kernel keeps a network for minutes after its namespace was
    // deleted, and the next run would have two cards with one address.
    undo.push(() => this.down());
    this.in("ip", "link", "set", "lo", "up");
    this.in("iptables", "-A", "INPUT", "-p", "udp", "-m", "conntrack", "--ctstate", "ESTABLISHED,RELATED", "-j", "ACCEPT");
    this.in("iptables", "-A", "INPUT", "-p", "udp", "-j", "DROP");
    this.up();
  }
  in(...args) { return sh("ip", "netns", "exec", this.ns, ...args); }
  /** A card that was never there before, with an address nobody has seen. */
  up() {
    const card = `px${RUN}n${this.n}m${++this.moves}`;
    const net = `10.77.${this.n}.${this.moves * 4}`.split(".");
    const at = (host) => [...net.slice(0, 3), Number(net[3]) + host].join(".");
    sh("ip", "link", "add", card, "type", "veth", "peer", "name", "card0", "netns", this.ns);
    sh("ip", "addr", "add", `${at(1)}/30`, "dev", card);
    sh("ip", "link", "set", card, "up");
    this.in("ip", "addr", "add", `${at(2)}/30`, "dev", "card0");
    this.in("ip", "link", "set", "card0", "up");
    this.in("ip", "route", "add", "default", "via", at(1));
    this.card = card;
  }
  /** Gone, with its address. */
  down() { sh("ip", "link", "del", this.card); }
  kill() {
    for (const pid of sh("ip", "netns", "pids", this.ns).split("\n").filter(Boolean)) {
      try {
        process.kill(Number(pid), "SIGKILL");
      } catch { /* @silent:teardown — it had gone by itself. */ }
    }
  }
}

/* ── A person at a browser ───────────────────────────────────────────────── */

/** In the page: what is really heard. */
function watchSound() {
  const connections = [];
  const Real = window.RTCPeerConnection;
  window.RTCPeerConnection = class extends Real {
    constructor(...a) { super(...a); connections.push(this); }
  };
  const players = new Set();
  const { play } = HTMLMediaElement.prototype;
  HTMLMediaElement.prototype.play = function played() { players.add(this); return play.call(this); };
  /** The chords of a hold: the one sound here that is a loop. */
  const loops = new Set();
  const real = AudioBufferSourceNode.prototype;
  const begin = real.start;
  const halt = real.stop;
  real.start = function started(...a) { if (this.loop) loops.add(this); return begin.apply(this, a); };
  real.stop = function stopped(...a) { loops.delete(this); return halt.apply(this, a); };
  window.proofChords = () => [...loops].some((l) => l.context.state === "running");
  window.proofSound = async () => {
    const at = connections.findLastIndex((c) => c.connectionState !== "closed");
    let packets = 0;
    let energy = 0;
    if (at >= 0) {
      for (const s of (await connections[at].getStats()).values()) {
        if (s.type === "inbound-rtp" && s.kind === "audio") { packets += s.packetsReceived; energy += s.totalAudioEnergy || 0; }
      }
    }
    return { at, packets, energy, playing: [...players].some((p) => p.srcObject && !p.paused) };
  };
}

class Person {
  constructor(name, scene) {
    this.name = name;
    this.email = `${name.toLowerCase()}.${scene}@proof.test`;
    this.net = new Net();
    this.profile = path.join(work, `${scene}-${name}`);
    this.where = "/comms";
  }
  async open(where = this.where) {
    this.where = where;
    const launcher = path.join(work, `chromium-${this.net.ns}`);
    fs.writeFileSync(launcher, `#!/bin/sh\nexec ip netns exec ${this.net.ns} "${CHROMIUM}" "$@"\n`, { mode: 0o755 });
    this.context = await chromium.launchPersistentContext(this.profile, {
      executablePath: launcher,
      headless: true,
      locale: "en-GB",
      viewport: { width: 1280, height: 800 },
      args: [
        // Nor by way of the proxy of the machine this runs on: a websocket would
        // be asked of it.
        "--no-sandbox", "--no-proxy-server",
        "--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream",
        // A page may only start sound after a tap, or with an open microphone.
        "--autoplay-policy=document-user-activation-required",
        `--host-resolver-rules=MAP ${SLUG}.${BASE_DOMAIN} ${SERVER_IP}`,
        // This run's own certificate, and no other.
        `--ignore-certificate-errors-spki-list=${door.fingerprint}`,
      ],
    });
    await this.context.addInitScript(watchSound);
    this.page = this.context.pages()[0] || (await this.context.newPage());
    this.page.on("websocket", (line) => { this.line = line; });
    await this.page.goto(`${ORIGIN}${where}`, { waitUntil: "domcontentloaded" });
  }
  async signIn() {
    await this.open("/login");
    this.id = await this.page.evaluate(async ([email, password]) => {
      const res = await fetch("/api/tenant/auth/login", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email, password }),
      });
      const { data } = await res.json();
      localStorage.setItem("praxis.refresh", data.refresh_token);
      localStorage.setItem("praxis.user", JSON.stringify(data.user));
      localStorage.setItem("praxis.lang.here", "en");
      localStorage.setItem(`praxis.lang.${data.user.user_id}`, "en");
      return data.user.user_id;
    }, [this.email, PASSWORD]);
  }
  async go(where) {
    this.where = where;
    await this.page.goto(`${ORIGIN}${where}`, { waitUntil: "domcontentloaded" });
  }
  async post(url, body) {
    return this.page.evaluate(async ([u, b]) => {
      const { data } = await (await fetch("/api/tenant/auth/refresh", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ refresh_token: localStorage.getItem("praxis.refresh") }),
      })).json();
      if (data.refresh_token) localStorage.setItem("praxis.refresh", data.refresh_token);
      const res = await fetch(u, {
        method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${data.access_token}` }, body: JSON.stringify(b),
      });
      return (await res.json()).data;
    }, [url, body]);
  }
  /** With --keep, a picture of what this person sees now. */
  async picture(name) {
    if (process.argv.includes("--keep")) await this.page.screenshot({ path: path.join(work, `${name}-${this.name}.png`) });
  }
  press(name) { return this.page.getByRole("button", { name, exact: true }).first().click({ timeout: 15_000 }); }
  /** The words of the call on screen. */
  async screen() {
    return this.page.evaluate(() => [...document.querySelectorAll("[data-call-surface]")].map((el) => el.textContent).join(" | ")).catch(() => "");
  }
  /** Wait until sound comes in; resolves with the moment it did. */
  async hears(ms = 15_000) {
    const until = Date.now() + ms;
    let last = null;
    while (Date.now() < until) {
      const now = await this.page.evaluate(() => window.proofSound()).catch(() => null);
      if (now && last && now.at === last.at && now.packets > last.packets && now.playing) return Date.now();
      last = now;
      await pause(60);
    }
    throw new Error(`${this.name} hears nothing after ${ms / 1000} s: ${JSON.stringify(last)} "${await this.screen()}"`);
  }
  /** Not only packets: the other person's voice is in them. */
  async voice() {
    const level = () => this.page.evaluate(() => window.proofSound()).then((s) => s.energy);
    const before = await level();
    await within(`${this.name} hears a voice`, async () => (await level()) > before, 6_000);
  }
  chords(on) {
    return within(`${this.name} ${on ? "hears the chords" : "no longer hears the chords"}`,
      async () => (await this.page.evaluate(() => window.proofChords()).catch(() => null)) === on, 5_000);
  }
  until(what, words, ms) { return within(`${this.name}: ${what}`, async () => words.test(await this.screen()), ms); }
}

async function within(what, test, ms = 15_000) {
  const end = Date.now() + ms;
  for (;;) {
    if (await test()) return;
    if (Date.now() > end) throw new Error(`not within ${ms / 1000} s: ${what}`);
    await pause(80);
  }
}

/* ── The server ──────────────────────────────────────────────────────────── */

const DB = { host: process.env.TENANT_DB_HOST_DEFAULT || "localhost", port: Number(process.env.TENANT_DB_PORT_DEFAULT || 5432) };
let db;
const door = { fingerprint: "" };
const rowOf = async (id) => (await db.query("SELECT * FROM live.comms_call WHERE call_id = $1", [id])).rows[0];

function run(name, cmd, args, env) {
  const log = fs.openSync(path.join(work, `${name}.log`), "w");
  const child = spawn(cmd, args, { cwd: ROOT, env, stdio: ["ignore", log, log] });
  undo.push(() => child.kill("SIGKILL"));
}

async function server(people) {
  if (!["localhost", "127.0.0.1", "::1"].includes(DB.host) || process.env.NODE_ENV === "production") {
    throw new Error("only against a throwaway database on this machine");
  }
  const env = {
    ...process.env, NODE_ENV: "development", LOG_LEVEL: "warn", PORT: String(PORT), APP_BASE_DOMAIN: BASE_DOMAIN,
    REDIS_URL: `redis://127.0.0.1:${REDIS_PORT}`, REDIS_PASSWORD: "", STORAGE_LOCAL_PATH: path.join(work, "storage"),
  };
  delete env.DATABASE_URL;
  await Promise.all(people.map(({ name, email }) => new Promise((resolve, reject) => {
    spawn("node", ["scripts/tenant/create-admin.js", `--slug=${SLUG}`, `--email=${email}`, `--name=${name}`, `--password=${PASSWORD}`], { cwd: ROOT, env, stdio: "ignore" })
      .on("exit", (code) => (code ? reject(new Error(`no account for ${email}`)) : resolve()));
  })));
  const { Pool } = require("pg");
  db = new Pool({ ...DB, database: `tenant_${SLUG}`, user: process.env.TENANT_DB_SUPERUSER, password: process.env.TENANT_DB_SUPERUSER_PASSWORD });
  undo.push(() => db.end());
  // Its calls go when it is done, and before it begins: a run that was stopped
  // left some. The integration tests want none but their own.
  const forget = () => db.query("DELETE FROM live.comms_call WHERE caller_id IN (SELECT user_id FROM live.app_user WHERE email LIKE '%@proof.test')");
  await forget();
  undo.push(forget);

  sh("ip", "addr", "add", `${SERVER_IP}/32`, "dev", "lo");
  undo.push(() => sh("ip", "addr", "del", `${SERVER_IP}/32`, "dev", "lo"));
  const forward = "/proc/sys/net/ipv4/ip_forward";
  const before = fs.readFileSync(forward, "utf8");
  fs.writeFileSync(forward, "1");
  undo.push(() => fs.writeFileSync(forward, before));

  run("redis", "redis-server", ["--port", String(REDIS_PORT), "--save", "", "--dir", work], process.env);
  run("api", "node", ["src/server.js"], env);
  await within("the API answers", () => new Promise((resolve) => {
    http.get({ host: SERVER_IP, port: PORT, path: "/", headers: { Host: `${SLUG}.${BASE_DOMAIN}` } }, (res) => {
      res.resume();
      resolve(res.statusCode === 200);
    }).on("error", () => resolve(false));
  }), 60_000);
  await openDoor();
}

/** TLS in front of the API, as nginx is. */
async function openDoor() {
  const [key, cert] = ["key.pem", "cert.pem"].map((f) => path.join(work, f));
  sh("openssl", "req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-nodes", "-days", "2",
    "-keyout", key, "-out", cert, "-subj", `/CN=${SLUG}.${BASE_DOMAIN}`, "-addext", `subjectAltName=DNS:${SLUG}.${BASE_DOMAIN}`);
  const pem = fs.readFileSync(cert);
  const spki = new crypto.X509Certificate(pem).publicKey.export({ type: "spki", format: "der" });
  door.fingerprint = crypto.createHash("sha256").update(spki).digest("base64");
  const nginx = tls.createServer({ key: fs.readFileSync(key), cert: pem }, (outside) => {
    const inside = netSockets.connect(PORT, SERVER_IP);
    for (const [one, other] of [[outside, inside], [inside, outside]]) {
      one.on("error", () => other.destroy());
      one.on("close", () => other.destroy());
      one.pipe(other);
    }
  });
  await new Promise((resolve) => nginx.listen(TLS_PORT, SERVER_IP, resolve));
  undo.push(() => nginx.close());
}

/* ── The scenes ──────────────────────────────────────────────────────────── */

/** `a` rings `b`, who answers, and both hear the other. `settleMs`: how long
 *  both have had the app open before. */
async function talk(a, b, settleMs = 0) {
  const { group_id: group } = await a.post("/api/tenant/smartcomm/channels", { name: `${a.name} and ${b.name}`, kind: "DIRECT", member_ids: [b.id] });
  await Promise.all([a.go(`/comms?channel=${group}`), b.go("/comms")]);
  await pause(settleMs);
  await a.press("Start a voice call");
  await b.press("Answer");
  await Promise.all([a.hears(25_000), b.hears(25_000)]);
  for (const p of [a, b]) if (!p.line || p.line.isClosed()) throw new Error(`${p.name}'s live connection is no websocket`);
  const { rows } = await db.query("SELECT call_id FROM live.comms_call WHERE group_id = $1 ORDER BY started_at DESC LIMIT 1", [group]);
  return rows[0].call_id;
}

const both = async (since, ...people) => {
  const back = await Promise.all(people.map((p) => p.hears(30_000)));
  await Promise.all(people.map((p) => p.voice()));
  await Promise.all(people.map((p) => p.until("no longer reconnecting", /^(?!.*Reconnecting)/, 5_000)));
  return people.map((p, i) => `${p.name} ${((back[i] - since) / 1000).toFixed(1)} s`).join(", ");
};
const still = async (id) => {
  const row = await rowOf(id);
  if (row.status !== "IN_CALL") throw new Error(`the call is ${row.status} (${row.end_reason})`);
};

/** `who` is without any network for `s` seconds, then has another one. */
async function without(s, who, all) {
  const calm = all.filter((p) => !who.includes(p));
  who.forEach((p) => p.net.down());
  const gone = Date.now();
  if (s >= 6) await Promise.all(calm.map((p) => p.until("reads Reconnecting", /Reconnecting/, 6_000)));
  await pause(Math.max(0, gone + s * 1000 - Date.now()));
  who.forEach((p) => p.net.up());
  const back = Date.now();
  // What was on its way when the network went is not sound that has come back.
  await pause(300);
  return `${who.map((p) => p.name).join(" and ")} ${s} s without a network, then another one: sound after ${await both(back, ...all)}`;
}

const SCENES = {
  refresh: { people: ["Ann", "Bob"], async run([ann, bob], say) {
    const id = await talk(ann, bob);
    for (const p of [ann, bob]) {
      const other = p === ann ? bob : ann;
      await pause(3_000);
      await p.page.reload({ waitUntil: "domcontentloaded" });
      const at = Date.now();
      say(`${p.name} refreshed: sound after ${await both(at, p, other)}`);
      await still(id);
    }
    await ann.press("End Call");
    await within("it is over for both", async () => (await rowOf(id)).status === "ENDED");
  } },

  kill: { people: ["Ann", "Bob"], async run([ann, bob], say) {
    const id = await talk(ann, bob);
    for (const p of [bob, ann]) {
      const other = p === ann ? bob : ann;
      await pause(6_000);
      p.net.kill();
      await other.until("reads Reconnecting", /Reconnecting/, 8_000);
      await pause(2_000);
      await p.open();
      const at = Date.now();
      say(`${p.name}'s browser killed and opened again: sound after ${await both(at, p, other)}`);
      await still(id);
    }
    // What was recorded, by whom and from when: no number twice, nothing lost
    // but the last two seconds.
    await ann.press("End Call");
    let seen = "";
    await within("the recording is in", async () => {
      const { rows } = await db.query("SELECT side, part_index, started_ms, duration_seconds * 1000 AS duration_ms FROM live.comms_call_recording WHERE call_id = $1 ORDER BY side, started_ms", [id]);
      const of = (side) => rows.filter((r) => r.side === side);
      seen = JSON.stringify(rows.map((r) => `${r.side} ${r.part_index} ${r.started_ms}+${r.duration_ms}`));
      if (of("caller").length < 2 || of("callee").length < 2) return false;
      for (const side of ["caller", "callee"]) {
        const mine = of(side);
        if (mine.some((r, i) => i && (r.part_index <= mine[i - 1].part_index || r.started_ms < mine[i - 1].started_ms + mine[i - 1].duration_ms - 1_500))) {
          throw new Error(`the parts overlap: ${JSON.stringify(mine)}`);
        }
      }
      say(`the recording: ${["caller", "callee"].map((side) => `${side} ${of(side).map((r) => `${(r.started_ms / 1000).toFixed(1)} s +${(r.duration_ms / 1000).toFixed(1)}`).join(", ")}`).join("; ")}`);
      return true;
    }, 20_000).catch((err) => { throw new Error(`${err.message}; there is ${seen}`); });
  } },

  // Killed before the browser has written its localStorage down: the sign-in is
  // on the disk by then, and the call is not.
  early: { people: ["Ann", "Bob"], async run([ann, bob], say) {
    const id = await talk(ann, bob, 12_000);
    bob.net.kill();
    await ann.until("reads Reconnecting", /Reconnecting/, 8_000);
    await bob.open();
    const at = Date.now();
    say(`Bob's browser killed as soon as they talked, and opened again: sound after ${await both(at, bob, ann)}`);
    await still(id);
  } },

  network: { people: ["Ann", "Bob"], async run([ann, bob], say) {
    const id = await talk(ann, bob);
    say(await without(8, [bob], [ann, bob]));
    say(await without(8, [ann], [ann, bob]));
    say(await without(8, [ann, bob], [ann, bob]));
    await still(id);
  } },

  short: { people: ["Ann", "Bob"], async run([ann, bob], say) {
    const id = await talk(ann, bob);
    say(await without(2, [bob], [ann, bob]));
    say(await without(2, [ann], [ann, bob]));
    say(await without(2, [ann, bob], [ann, bob]));
    await still(id);
  } },

  long: { people: ["Ann", "Bob"], async run([ann, bob], say) {
    const id = await talk(ann, bob);
    say(await without(22, [bob], [ann, bob]));
    say(await without(22, [ann], [ann, bob]));
    await still(id);
  } },

  gone: { people: ["Ann", "Bob"], async run([ann, bob], say) {
    const id = await talk(ann, bob);
    await pause(4_000);
    bob.net.down();
    const at = Date.now();
    await ann.until("reads Reconnecting", /Reconnecting/, 8_000);
    await within("it ends", async () => (await rowOf(id)).status === "ENDED", 40_000);
    const row = await rowOf(id);
    const after = (Date.now() - at) / 1000;
    if (row.end_reason !== "disconnected" || after < 28 || after > 38) throw new Error(`${row.end_reason} after ${after} s`);
    const words = await ann.page.getByText("Call ended: the connection was lost").count();
    if (!words) throw new Error("Ann does not read why");
    await within("what Ann said is there", async () => (await db.query(
      "SELECT 1 FROM live.comms_call_recording WHERE call_id = $1 AND side = 'caller'", [id])).rows.length > 0, 10_000);
    say(`Bob's network gone for good: ended after ${after.toFixed(0)} s, "the connection was lost", ${row.duration_seconds} s long, and what was said is kept`);
  } },

  two: { people: ["Ann", "Bob", "Cat"], async run([ann, bob, cat], say) {
    const first = await talk(ann, bob);
    const { group_id: group } = await cat.post("/api/tenant/smartcomm/channels", { name: "Cat and Bob", kind: "DIRECT", member_ids: [bob.id] });
    await cat.go(`/comms?channel=${group}`);
    await cat.press("Start a voice call");
    await cat.until("reads that Bob is on another call", /On another call/, 10_000);
    await bob.until("reads who is calling", /Cat is calling/, 10_000);
    await Promise.all([bob, cat].map((p) => p.picture("waiting")));
    let at = Date.now();
    await bob.press("Hold and Answer");
    say(`Bob holds Ann and answers Cat: sound after ${await both(at, bob, cat)}`);
    await ann.until("reads that Bob is busy", /Bob is busy/, 5_000);
    await ann.chords(true);
    await pause(2_000);
    await Promise.all([ann, bob].map((p) => p.picture("held")));
    await ann.page.reload({ waitUntil: "domcontentloaded" });
    await ann.until("is back, and on hold", /Bob is busy/, 10_000);
    await ann.chords(true);
    say("Ann hears the chords, and again after a refresh, without a tap");
    at = Date.now();
    await bob.press("Switch to Ann");
    await pause(300);
    say(`Bob switches to Ann: sound after ${await both(at, bob, ann)}`);
    await cat.until("reads that Bob is busy", /Bob is busy/, 5_000);
    await cat.chords(true);
    await ann.chords(false);
    at = Date.now();
    await ann.press("End Call");
    await within("the first call is over", async () => (await rowOf(first)).status === "ENDED");
    await pause(300);
    say(`Ann hangs up and Bob is back with Cat: sound after ${await both(at, bob, cat)}`);
  } },
};

/* ── Run ─────────────────────────────────────────────────────────────────── */

async function main() {
  const wanted = process.argv.slice(2).filter((a) => !a.startsWith("-"));
  const unknown = wanted.filter((n) => !SCENES[n]);
  if (unknown.length) throw new Error(`no scene ${unknown.join(", ")}; there are ${Object.keys(SCENES).join(", ")}`);
  // The longest first, so that nothing long is left for the end.
  const names = ["long", "gone", "network", "kill", "two", "short", "refresh", "early"].filter((n) => !wanted.length || wanted.includes(n));
  const cast = Object.fromEntries(names.map((n) => [n, SCENES[n].people.map((who) => new Person(who, n))]));
  await server(Object.values(cast).flat());

  let failed = 0;
  const queue = [...names];
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, names.length) }, async () => {
    for (let n = queue.shift(); n; n = queue.shift()) {
      const people = cast[n];
      try {
        await Promise.all(people.map((p) => p.signIn()));
        await SCENES[n].run(people, (line) => console.warn(`  ok   ${n}: ${line}`));
      } catch (err) {
        failed += 1;
        console.error(`  FAIL ${n}: ${err.message}`);
        for (const p of people) {
          const shot = path.join(work, `${n}-${p.name}.png`);
          await p.page?.screenshot({ path: shot, timeout: 5_000 }).then(() => console.error(`       ${shot}`), () => {});
        }
      }
      people.forEach((p) => p.net.kill());
    }
  }));
  return failed;
}

const from = Date.now();
main().then((failed) => failed, (err) => {
  console.error(err.message);
  return 1;
}).then(async (failed) => {
  for (const step of undo.reverse()) {
    try {
      await step();
    } catch { /* @silent:teardown — gone already. */ }
  }
  if (!failed && !process.argv.includes("--keep")) fs.rmSync(work, { recursive: true, force: true });
  else console.error(`logs and pictures: ${work}`);
  console.warn(`${failed ? `${failed} FAILED` : "every scene passed"}, ${Math.round((Date.now() - from) / 1000)} s`);
  process.exit(failed ? 1 : 0);
});
