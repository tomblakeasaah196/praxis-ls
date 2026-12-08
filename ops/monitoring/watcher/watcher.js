#!/usr/bin/env node
"use strict";
/**
 * The outside watcher (doc/OPS_PLATFORM_PLAN.md PR 2, "Outside watching").
 *
 * Runs on the OPS server and checks the MAIN server every minute. A monitor on the same box
 * cannot report that box down: the main server's own worker, uptime probe and
 * alerts all die with it. This one does not, and it needs nothing from the main
 * server to say so: no database, no API key, no queue. It emails by SMTP itself.
 *
 * What it checks (WATCH_TARGETS overrides, as JSON):
 *   App            https://praxisls.com/api/health/ready answers 200
 *   Monitoring     https://praxisls.com/api/health/monitor answers 200: the
 *                  worker inside is still sampling, so the urgent alerts and
 *                  the 8am summary can still be sent (a 404 is a failure:
 *                  it was accepted only until the route shipped, 03/12/2026)
 *   Organisation   https://praxisls.com/api/health/tenants answers 200: every
 *   Databases      organisation gets a connection from its own pool (7 Dec
 *                  2026: one could not for 20 minutes while ready said 200)
 *   Admin Console  https://admin.praxisls.com/ answers 200
 *   Main Server    its SSH port (WATCH_SERVER_HOST, praxisls.com by default)
 *                  accepts a connection and says SSH
 * so an email can say "the app is down but the server is up" (a crash, a bad
 * deploy) apart from "the server is down" (the machine or its network).
 *
 * The rules are the platform's own (decision 8):
 *   - a target is down after 2 failed checks in a row (one blip is not news);
 *   - URGENT email straight away, repeated at most ONCE A DAY while it lasts
 *     (owner, 8 Dec 2026: hourly reminders were flooding two inboxes);
 *   - ALL CLEAR when it answers again, with how long it was down.
 *
 * State lives in /state/watch-state.json, so a restart neither re-sends nor
 * forgets an outage. /state/status.json is the latest view, for the console's
 * stand-in screens (PR 3, PR 4). It has no dependencies: plain Node 20.
 *
 * Mail settings come from /opt/praxis-ops/alerts.env, the one root-only mail
 * file every ops-server component reads: SMTP_HOST, SMTP_PORT, SMTP_SECURE,
 * SMTP_USER, SMTP_PASS, SMTP_FROM, ALERT_TO (comma separated). With SMTP_PASS
 * empty, mail is not configured: it still watches and logs, says once an hour
 * that it cannot email, and the GitHub probe's issue is the alert. A refused
 * sign-in is never retried in a loop (see the brake below).
 *
 *   node watcher.js           watch forever
 *   node watcher.js --once    one round, print what it saw, exit
 *   node watcher.js --test    send a test email and exit
 */
const fs = require("node:fs/promises");
const net = require("node:net");
const tls = require("node:tls");
const os = require("node:os");
const path = require("node:path");

/**
 * The branded layout every Praxis LS platform email shares
 * (src/services/platform/alert-mail.js), copied beside this file by
 * ops-server/deploy/bundle.sh. Optional on purpose: without it the watcher
 * still watches and still emails, in plain text. A missing file must never
 * stop the one monitor that works when the main server does not.
 */
const layout = (() => {
  for (const p of ["./alert-mail.js", "../../../src/services/platform/alert-mail.js"]) {
    try {
      return require(p);
    } catch {
      /* try the next place */
    }
  }
  return null;
})();

/**
 * The disk, memory and processor levels and alert rules both servers share
 * (src/services/platform/host-perf.js), copied beside this file like the
 * layout. Optional for the same reason: without it the watcher still watches
 * the main server, and only the ops server's own alerts are missing.
 */
const hostPerf = (() => {
  for (const p of ["./host-perf.js", "../../../src/services/platform/host-perf.js"]) {
    try {
      return require(p);
    } catch {
      /* try the next place */
    }
  }
  return null;
})();

const STATE_DIR = process.env.WATCH_STATE_DIR || "/state";
/** This server's own figures, from the collector beside the watcher (host-collector.js). */
const HOST_DIR = process.env.WATCH_HOST_STATS_DIR || "/hoststats";
/** The collector silent this long: the ops server's disk, memory and processor are not watched. */
const BLIND_AFTER_MS = 10 * 60_000;
const EVERY_MS = Number(process.env.WATCH_EVERY_MS) || 60_000;
const TIMEOUT_MS = Number(process.env.WATCH_TIMEOUT_MS) || 10_000;
const FAILS_TO_DOWN = 2;
// One reminder a day at most (owner, 8 Dec 2026); five minutes short so a
// round that runs a few seconds early does not slip it a whole round.
const REPEAT_MS = 24 * 60 * 60_000 - 5 * 60_000;
// How often the log says mail is not set up: a log line, never an email.
const NO_MAIL_NOTICE_MS = 60 * 60_000;

/** Sending one email may take this long in all; then it is abandoned. */
const MAIL_DEADLINE_MS = 60_000;

const DEFAULT_TARGETS = [
  { key: "app", name: "App", kind: "http", url: "https://praxisls.com/api/health/ready" },
  { key: "monitor", name: "Monitoring", kind: "http", url: "https://praxisls.com/api/health/monitor" },
  // Every organisation can reach its own database: /health/ready asks Postgres,
  // which was fine on 7 Dec 2026 while SmartLS's connections were all held.
  { key: "tenants", name: "Organisation Databases", kind: "http", url: "https://praxisls.com/api/health/tenants" },
  { key: "admin", name: "Admin Console", kind: "http", url: "https://admin.praxisls.com/" },
  // The main server's own address (WATCH_SERVER_HOST): once praxisls.com goes
  // through Cloudflare's proxy, the name no longer reaches the server itself.
  { key: "server", name: "Main Server", kind: "tcp", host: process.env.WATCH_SERVER_HOST || "praxisls.com", port: 22, expect: "SSH-" },
  // The app, asked at the main server's own address with its own name and
  // certificate (doc/STANDBY_RUNBOOK.md): the standby's first observer, which
  // must not depend on Cloudflare, the second one.
  ...(process.env.WATCH_ORIGIN_IP
    ? [{ key: "origin", name: "Main Server App (direct)", kind: "origin", ip: process.env.WATCH_ORIGIN_IP, host: process.env.WATCH_ORIGIN_HOST || "praxisls.com", path: "/api/health" }]
    : []),
];

function targets() {
  try {
    if (process.env.WATCH_TARGETS) return JSON.parse(process.env.WATCH_TARGETS);
  } catch (err) {
    log(`WATCH_TARGETS is not valid JSON, using the defaults: ${err.message}`);
  }
  return DEFAULT_TARGETS;
}

function log(line) {
  process.stdout.write(`${new Date().toISOString()} ${line}\n`);
}

/* ── Checking ────────────────────────────────────────────────────────────── */

async function checkHttp(t) {
  const started = Date.now();
  try {
    const res = await fetch(t.url, { redirect: "follow", signal: AbortSignal.timeout(TIMEOUT_MS), headers: { "User-Agent": "praxis-ops-watcher" } });
    const body = await res.text().catch(() => "");
    const ok = res.status === (t.status || 200) || (Array.isArray(t.alsoOk) && t.alsoOk.includes(res.status));
    // /api/health/monitor also says the disk, memory and processor levels set
    // in Edit Targets, so this server is judged by the same levels as the main.
    let serverTargets = null;
    try {
      const j = body && body.length < 20_000 ? JSON.parse(body) : null;
      if (j && j.server_targets && typeof j.server_targets === "object") serverTargets = j.server_targets;
    } catch {
      serverTargets = null; /* not JSON: a page, not the monitor */
    }
    return { ok, ms: Date.now() - started, detail: `answered ${res.status}`, serverTargets };
  } catch (err) {
    return { ok: false, ms: Date.now() - started, detail: (err && err.cause && err.cause.code) || err.name || err.message };
  }
}

function checkTcp(t) {
  const started = Date.now();
  return new Promise((resolve) => {
    let banner = "";
    const sock = net.connect({ host: t.host, port: t.port });
    const done = (ok, detail) => {
      sock.destroy();
      resolve({ ok, ms: Date.now() - started, detail });
    };
    sock.setTimeout(TIMEOUT_MS, () => done(false, "no answer"));
    sock.on("error", (err) => done(false, err.code || err.message));
    sock.on("data", (d) => {
      banner += d.toString("latin1");
      if (!t.expect || banner.includes(t.expect)) done(true, "accepting connections");
    });
    sock.on("connect", () => {
      if (!t.expect) done(true, "accepting connections");
    });
  });
}

/** HTTPS to an address, with the name for TLS and Host (the certificate is still checked). */
function checkOrigin(t) {
  const started = Date.now();
  return new Promise((resolve) => {
    const req = require("https").get(
      { host: t.ip, servername: t.host, headers: { Host: t.host, "User-Agent": "praxis-ops-watcher" }, path: t.path || "/", timeout: TIMEOUT_MS },
      (res) => {
        res.resume();
        res.on("end", () => resolve({ ok: res.statusCode === (t.status || 200), ms: Date.now() - started, detail: `answered ${res.statusCode}` }));
      },
    );
    req.on("timeout", () => req.destroy(new Error("no answer")));
    req.on("error", (err) => resolve({ ok: false, ms: Date.now() - started, detail: err.code || err.message }));
  });
}

const check = (t) => (t.kind === "tcp" ? checkTcp(t) : t.kind === "origin" ? checkOrigin(t) : checkHttp(t));

/* ── Deciding (pure, for the tests) ─────────────────────────────────────── */

/**
 * The next state of one target and what to send, from its last state and this
 * round's result. It never records a send: `sent()` does, and only after the
 * email really went. So the first email anyone gets is always the Urgent one,
 * and an All Clear only follows an outage that was announced.
 * @returns {{ state: object, send: null | "urgent" | "still" | "clear" }}
 */
function step(prev, result, now = Date.now(), failsToDown = FAILS_TO_DOWN) {
  const s = { fails: 0, down_since: null, last_sent_at: null, announced: false, last_ok_at: null, ...(prev || {}) };
  if (result.ok) {
    const next = { ...s, fails: 0, last_ok_at: new Date(now).toISOString(), last_detail: result.detail };
    if (s.down_since) {
      return {
        state: { ...next, down_since: null, last_sent_at: null, announced: false, was_down_since: s.down_since },
        send: s.announced ? "clear" : null,
      };
    }
    return { state: next, send: null };
  }
  const fails = s.fails + 1;
  const next = { ...s, fails, last_detail: result.detail };
  if (fails < failsToDown) return { state: next, send: null };
  // Down since the first failure of the run, not the second.
  if (!next.down_since) next.down_since = new Date(now - (failsToDown - 1) * EVERY_MS).toISOString();
  if (!s.announced) return { state: next, send: "urgent" };
  if (now - new Date(s.last_sent_at).getTime() >= REPEAT_MS) return { state: next, send: "still" };
  return { state: next, send: null };
}

/** Record that an Urgent or Still email really went. */
function sent(state, now = Date.now()) {
  return { ...state, announced: true, last_sent_at: new Date(now).toISOString() };
}

function minutesBetween(a, b) {
  const m = Math.max(1, Math.round((new Date(b).getTime() - new Date(a).getTime()) / 60_000));
  return m < 120 ? `${m} minutes` : `${Math.round(m / 6) / 10} hours`;
}

function lagos(at) {
  return new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Lagos", dateStyle: "short", timeStyle: "short" }).format(new Date(at));
}

/** The console page that still works when the main server does not. */
const OPS_PAGE = "/#/ops/server";
const opsPage = () => `${(layout && layout.DEFAULT_CONSOLE) || "https://admin.praxisls.com"}${OPS_PAGE}`;

/**
 * A message as branded HTML with its matching text, or as plain text alone
 * when the layout is not beside this file.
 */
function compose(subject, model, plainText) {
  if (!layout) return { subject, text: plainText };
  const { html, text } = layout.render({ sender: "ops", ...model });
  return { subject, text, html };
}

/** The email for one change. Plain words, no dashes as punctuation. */
function message(t, send, state, now = Date.now()) {
  const where = t.url || `${t.host}:${t.port}`;
  const from = `the ops server (${os.hostname()}), every minute`;
  const action = { label: "Open Ops Server", url: opsPage() };
  if (send === "clear") {
    const lead = [
      `${t.name} is answering again.`,
      `It was down for about ${minutesBetween(state.was_down_since, now)}, from ${lagos(state.was_down_since)} Lagos time.`,
    ];
    return compose(
      `All clear: ${t.name} is back`,
      { tone: "clear", title: `${t.name} is back`, lead, facts: [["Checked", where], ["From", from]], action, event: `watch.${t.key}` },
      `${lead.join("\n\n")}\n\nChecked: ${where}\nFrom: ${from}.`,
    );
  }
  const what =
    t.key === "server"
      ? "The main server is not reachable"
      : t.key === "monitor"
        ? "Monitoring inside the main server has stopped"
        : `${t.name} is not answering`;
  const since = `Not answering since ${lagos(state.down_since)} Lagos time, about ${minutesBetween(state.down_since, now)} so far.`;
  const repeat = "You will get one reminder a day while it lasts, and an All clear when it is back.";
  return compose(
    `${send === "urgent" ? "Urgent" : "Still down"}: ${what}`,
    {
      tone: send === "urgent" ? "urgent" : "still",
      label: send === "urgent" ? "Urgent" : "Still Down",
      title: what,
      lead: since,
      facts: [["Last Answer", state.last_detail || "none"], ["Checked", where], ["From", from]],
      sections: [{ title: "What Happens Next", lead: repeat }],
      action,
      event: `watch.${t.key}`,
    },
    `${since}\n\nLast answer: ${state.last_detail}\nChecked: ${where}\nFrom: ${from}.\n\n${repeat}`,
  );
}

/** The console page for the ops server's own figures. */
const PERFORMANCE_PAGE = "/#/ops/performance?server=ops";

/**
 * The email for one of this server's own conditions (disk, memory,
 * processor, or the collector gone quiet). The words come from host-perf.js,
 * the same as the main server's alerts.
 */
function hostMessage(c, send, state, now = Date.now()) {
  const action = { label: "Open Performance", url: `${(layout && layout.DEFAULT_CONSOLE) || "https://admin.praxisls.com"}${PERFORMANCE_PAGE}` };
  const from = `the ops server (${os.hostname()}), every minute`;
  if (send === "clear") {
    const lead = [`This has stopped.`, `It started at ${lagos(state.was_down_since)} Lagos time, about ${minutesBetween(state.was_down_since, now)} ago.`];
    return compose(
      `All clear: ${c.cleared}`,
      { tone: "clear", title: c.cleared, lead, facts: [["From", from]], action, event: `watch.host.${c.key}` },
      `${lead.join("\n\n")}\n\nFrom: ${from}.`,
    );
  }
  const since = send === "still" ? ` It started at ${lagos(state.down_since)} Lagos time.` : "";
  const repeat = "You will get one reminder a day while it lasts, and an All clear when it is over.";
  return compose(
    `${send === "urgent" ? "Urgent" : "Still happening"}: ${c.title}`,
    {
      tone: send === "urgent" ? "urgent" : "still",
      label: send === "urgent" ? "Urgent" : "Still Happening",
      title: c.title,
      lead: `${c.detail}${since}`,
      facts: [["From", from]],
      sections: [{ title: "What Happens Next", lead: repeat }],
      action,
      event: `watch.host.${c.key}`,
    },
    `${c.detail}${since}\n\nFrom: ${from}.\n\n${repeat}`,
  );
}

/**
 * This server's own conditions now, from the collector's files: the disk,
 * memory and processor (hostConditions, the main server's rules) and the
 * collector itself gone quiet. `open` names the keys announced and not yet
 * cleared. Pure, for the tests.
 */
function hostChecks({ stats, history, levels, open = {}, now = Date.now(), watchingSince = now }) {
  if (!hostPerf) return [];
  const out = [];
  const age = stats && stats.taken_at ? now - Date.parse(stats.taken_at) : null;
  const silentFor = age === null ? now - watchingSince : age;
  out.push({
    key: "blind",
    active: silentFor > BLIND_AFTER_MS,
    title: "Monitoring cannot see the ops server",
    cleared: "Monitoring can see the ops server again",
    detail:
      age === null
        ? "The ops server's collector has not reported since the watcher started, so its disk, memory and processor are not being checked."
        : `The ops server's collector last reported ${Math.round(age / 60_000)} minutes ago, so its disk, memory and processor are not being checked.`,
  });
  const fresh = age !== null && age >= 0 && age < hostPerf.STALE_MS;
  if (!fresh) return out;
  const host = stats.host || {};
  const hold = Math.max(...Object.values(hostPerf.ALERT_HOLD).map((h) => Math.max(h.need, h.clearAfter)));
  const readings = hostPerf.recentReadings(history, hold, now, host.memory || null);
  for (const c of hostPerf.hostConditions({ who: "ops", disk: host.disk || null, readings, open, targets: levels })) out.push(c);
  return out;
}

async function readHostFile(name) {
  try {
    return JSON.parse(await fs.readFile(path.join(HOST_DIR, name), "utf8"));
  } catch {
    return null; /* not there yet, or caught mid-write: the next minute reads it */
  }
}

/** The --test email. */
function testMessage(list = targets()) {
  const lead = "This is a test from the ops server. Nothing is wrong. If you can read it, the outside watcher can email you.";
  return compose(
    "Test: the Praxis LS outside watcher can email you",
    {
      tone: "test",
      title: "The outside watcher can email you",
      lead,
      sections: [{ title: "Watching Every Minute", items: list.map((t) => t.name) }],
      action: { label: "Open Ops Server", url: opsPage() },
      event: "watch.test",
    },
    `${lead}\n\nWatching:\n${list.map((t) => `  ${t.name}`).join("\n")}`,
  );
}

/* ── Sending: a small SMTP client, so the watcher needs no packages ───────── */

/**
 * The mail settings, from /opt/praxis-ops/alerts.env: the ONE mail file every
 * ops-server component reads (agreed 3 Dec 2026). An empty SMTP_PASS means mail
 * is not configured: nothing is attempted, and the GitHub probe's issue is the
 * only alert. SMTP_FROM may carry a display name ("Praxis LS Ops <a@b>").
 */
function mailSettings(env = process.env) {
  const to = String(env.ALERT_TO || "").split(/[,;]/).map((x) => x.trim()).filter(Boolean);
  if (!env.SMTP_HOST || !env.SMTP_USER || !env.SMTP_PASS || !to.length) return null;
  const fromHeader = String(env.SMTP_FROM || env.ALERT_FROM || env.SMTP_USER).trim();
  const fromAddress = (/<([^>]+)>/.exec(fromHeader) || [])[1] || fromHeader;
  const port = Number(env.SMTP_PORT) || 465;
  const flag = String(env.SMTP_SECURE || "").toLowerCase();
  return {
    host: env.SMTP_HOST,
    port,
    user: env.SMTP_USER,
    pass: env.SMTP_PASS,
    from: fromAddress,
    fromHeader: fromHeader.includes("<") ? fromHeader : `Praxis LS Ops <${fromAddress}>`,
    to,
    // TLS from the first byte on 465 (SMTP_SECURE=true), STARTTLS on 587
    // (SMTP_SECURE=false). "plain" exists for the tests only.
    secure: flag === "plain" ? "plain" : flag === "true" || flag === "tls" ? "tls" : flag === "false" || flag === "starttls" || port === 587 ? "starttls" : "tls",
  };
}

/* ── The brake on mail (the rule of src/modules/mail/mail/sync-brake.js) ──────
 *
 * The mail host's firewall blocks an ADDRESS after repeated failed sign-ins;
 * on 9 Nov 2026 it blocked the main server for eight days. So:
 *   - one attempt per alert, never a retry loop;
 *   - a REFUSED sign-in stops all mail until the password changes (a password
 *     refused once is refused again, and every try is nearer the block);
 *   - any other failure waits longer after each one: 5, 15, 60, 180, 360 min.
 * The GitHub probe still opens its issue whatever happens here.
 */
const BRAKE_STEPS_MIN = [5, 15, 60, 180, 360];

const passMark = (pass) => require("node:crypto").createHash("sha256").update(String(pass)).digest("hex").slice(0, 16);

/** May an alert be emailed now? Pure, for the tests. */
function mayMail(brake, settings, now = Date.now()) {
  if (!settings) return { ok: false, why: "mail is not configured (no SMTP_PASS)" };
  const b = brake || {};
  if (b.pass_mark && b.pass_mark !== passMark(settings.pass)) return { ok: true }; // a new password: try again
  if (b.refused) return { ok: false, why: "the mail server refused the sign-in; paused until the password is changed" };
  if (b.next_try_at && now < new Date(b.next_try_at).getTime()) return { ok: false, why: `mail paused after a failure until ${b.next_try_at}` };
  return { ok: true };
}

/** The brake after one attempt. Pure, for the tests. */
function afterAttempt(brake, settings, err, now = Date.now()) {
  const mark = passMark(settings.pass);
  if (!err) return { pass_mark: mark, failures: 0, refused: false, next_try_at: null };
  const sameKey = brake && brake.pass_mark === mark;
  const failures = (sameKey ? brake.failures || 0 : 0) + 1;
  if (err.auth) return { pass_mark: mark, failures, refused: true, next_try_at: null, last_error: "sign-in refused" };
  const wait = BRAKE_STEPS_MIN[Math.min(failures, BRAKE_STEPS_MIN.length) - 1];
  return { pass_mark: mark, failures, refused: false, next_try_at: new Date(now + wait * 60_000).toISOString(), last_error: String(err.message).slice(0, 120) };
}

function smtpSession(socket) {
  let buf = "";
  let waiting = null;
  const lines = [];
  const pump = () => {
    if (!waiting) return;
    // A reply is complete at a line "NNN text" (a space, not a dash, after the code).
    const idx = lines.findIndex((l) => /^\d{3} /.test(l));
    if (idx === -1) return;
    const reply = lines.splice(0, idx + 1);
    const w = waiting;
    waiting = null;
    w.resolve({ code: Number(reply[reply.length - 1].slice(0, 3)), text: reply.join("\n") });
  };
  const onData = (d) => {
    buf += d.toString("utf8");
    let i;
    while ((i = buf.indexOf("\r\n")) !== -1) {
      lines.push(buf.slice(0, i));
      buf = buf.slice(i + 2);
    }
    pump();
  };
  // ONE listener each for the life of the session (not one per command, which
  // leaked listeners), and a server that hangs up without replying fails the
  // command in flight instead of leaving it waiting for ever.
  let gone = null;
  const fail = (err) => {
    gone = gone || err;
    if (waiting) {
      const w = waiting;
      waiting = null;
      w.reject(gone);
    }
  };
  const onError = (err) => fail(err);
  const onClose = () => fail(new Error("the mail server closed the connection"));
  socket.on("data", onData);
  socket.on("error", onError);
  socket.on("close", onClose);
  socket.on("end", onClose);
  const read = () =>
    new Promise((resolve, reject) => {
      if (gone) return reject(gone);
      waiting = { resolve, reject };
      pump();
    });
  const cmd = async (line, want) => {
    if (line !== null) socket.write(`${line}\r\n`);
    const r = await read();
    if (want && !want.includes(r.code)) throw new Error(`SMTP said ${r.code} to ${line ? line.split(" ")[0] : "hello"}: ${r.text.slice(0, 200)}`);
    return r;
  };
  const detach = () => {
    socket.removeListener("data", onData);
    socket.removeListener("error", onError);
    socket.removeListener("close", onClose);
    socket.removeListener("end", onClose);
  };
  return { cmd, detach };
}

async function sendMail(settings, { subject, text, html }) {
  const connect = () =>
    new Promise((resolve, reject) => {
      const opts = { host: settings.host, port: settings.port, servername: settings.host };
      const sock = settings.secure === "tls" ? tls.connect(opts) : net.connect(opts);
      sock.setTimeout(30_000, () => sock.destroy(new Error("SMTP timed out")));
      sock.once(settings.secure === "tls" ? "secureConnect" : "connect", () => resolve(sock));
      sock.once("error", reject);
    });
  // An overall deadline: whatever the server does, one email never holds the
  // minute loop for more than MAIL_DEADLINE_MS.
  let sock = null;
  let expired = false;
  const deadline = setTimeout(() => {
    expired = true;
    if (sock) sock.destroy(new Error("the mail server took too long"));
  }, settings.deadlineMs || MAIL_DEADLINE_MS);
  try {
    sock = await connect();
  } catch (err) {
    clearTimeout(deadline);
    throw err;
  }
  if (expired) {
    sock.destroy();
    clearTimeout(deadline);
    throw new Error("the mail server took too long");
  }
  let s = smtpSession(sock);
  const me = os.hostname();
  try {
    await s.cmd(null, [220]);
    await s.cmd(`EHLO ${me}`, [250]);
    if (settings.secure === "starttls") {
      await s.cmd("STARTTLS", [220]);
      s.detach();
      sock = await new Promise((resolve, reject) => {
        const t = tls.connect({ socket: sock, servername: settings.host }, () => resolve(t));
        t.once("error", reject);
      });
      s = smtpSession(sock);
      await s.cmd(`EHLO ${me}`, [250]);
    }
    try {
      await s.cmd("AUTH LOGIN", [334]);
      await s.cmd(Buffer.from(settings.user).toString("base64"), [334]);
      await s.cmd(Buffer.from(settings.pass).toString("base64"), [235]);
    } catch (err) {
      // A refused sign-in is the one failure the brake must never retry.
      err.auth = /SMTP said 5\d\d/.test(err.message);
      throw err;
    }
    await s.cmd(`MAIL FROM:<${settings.from}>`, [250]);
    for (const to of settings.to) await s.cmd(`RCPT TO:<${to}>`, [250, 251]);
    await s.cmd("DATA", [354]);
    const headers = [
      `From: ${settings.fromHeader || `Praxis LS Ops <${settings.from}>`}`,
      `To: ${settings.to.join(", ")}`,
      `Subject: =?UTF-8?B?${Buffer.from(subject).toString("base64")}?=`,
      `Date: ${new Date().toUTCString()}`,
      `Message-ID: <${Date.now()}.${process.pid}@${me}>`,
      "MIME-Version: 1.0",
    ];
    // Text and HTML in one multipart/alternative body (alert-mail.js), or
    // plain text as before when the layout is not here.
    let content = text;
    if (layout) {
      const m = layout.mime({ text, html });
      headers.push(...m.headers);
      content = m.body;
    } else {
      headers.push("Content-Type: text/plain; charset=utf-8", "Content-Transfer-Encoding: 8bit");
    }
    // Dot-stuffing: a line that starts with "." gets a second one.
    const body = content.replace(/\r?\n/g, "\r\n").replace(/^\./gm, "..");
    await s.cmd(`${headers.join("\r\n")}\r\n\r\n${body}\r\n.`, [250]);
    await s.cmd("QUIT", [221]).catch(() => null);
    return true;
  } finally {
    clearTimeout(deadline);
    s.detach();
    sock.destroy();
  }
}

/* ── The loop ────────────────────────────────────────────────────────────── */

async function readState() {
  try {
    return JSON.parse(await fs.readFile(path.join(STATE_DIR, "watch-state.json"), "utf8"));
  } catch {
    return {};
  }
}

async function writeJson(name, doc) {
  await fs.mkdir(STATE_DIR, { recursive: true });
  const tmp = path.join(STATE_DIR, `.${name}.tmp`);
  await fs.writeFile(tmp, JSON.stringify(doc, null, 1));
  await fs.rename(tmp, path.join(STATE_DIR, name));
}

/**
 * Every outage, however short (audit of 08/12/2026, Infra 6). The alert needs
 * two failed minutes, so a one-minute outage was forgotten entirely, and
 * status.json keeps only the latest minute. When a target recovers, the run
 * of failures it had is appended here, announced or not; the watch service
 * shows the last ones beside the watcher's status (ops-server/watch/watch.js).
 */
async function recordOutage(line) {
  try {
    await fs.mkdir(STATE_DIR, { recursive: true });
    await fs.appendFile(path.join(STATE_DIR, "outages.jsonl"), `${JSON.stringify(line)}
`);
  } catch (err) {
    log(`outage not recorded: ${err.message}`);
  }
}

/** The finished run of failures to record, if this result ends one. Pure, for the tests. */
function endedOutage(t, prev, result, now) {
  if (!result.ok || !prev || !prev.fails) return null;
  return {
    key: t.key,
    name: t.name,
    from: prev.first_fail_at || prev.down_since || null,
    to: new Date(now).toISOString(),
    fails: prev.fails,
    announced: !!prev.announced,
    detail: prev.last_detail || null,
  };
}

let lastNoMailNotice = 0;
const STARTED_AT = Date.now();

/**
 * Email one alert, through the brake. One attempt: a failure is NOT retried
 * next round; the next try is the daily reminder, and only if the brake allows
 * it. Records the send on `state[key]` only when it went.
 */
async function mailOne({ state, key, name, what, mail, settings, send, now }) {
  log(`${name}: ${mail.subject}`);
  const may = mayMail(state.__mail, settings, now);
  if (!may.ok) {
    if (now - lastNoMailNotice > NO_MAIL_NOTICE_MS) {
      log(`this alert was NOT emailed: ${may.why}`);
      lastNoMailNotice = now;
    }
    return;
  }
  try {
    await send(settings, mail);
    state.__mail = afterAttempt(state.__mail, settings, null, now);
    if (what !== "clear") state[key] = sent(state[key], now);
    log(`${name}: emailed ${settings.to.length} recipient(s)`);
  } catch (err) {
    state.__mail = afterAttempt(state.__mail, settings, err, now);
    log(`${name}: email FAILED (${err.auth ? "sign-in refused, mail paused until the password changes" : `next try after ${state.__mail.next_try_at}`})`);
    // Kept, not only logged (audit 08/12, Infra 6): status.json carries it, so
    // the console shows that the watcher could not tell anyone.
    state.__mail_error = { at: new Date(now).toISOString(), alert: name, error: err.auth ? "the mail server refused the sign-in" : String(err.message || err).slice(0, 300) };
  }
}

/**
 * This server's own disk, memory and processor, with the same Urgent, daily
 * Still Happening and All Clear as the main server's checks above, through
 * the same mail settings and brake.
 */
async function hostRound(state, status, { settings, send, now, files }) {
  if (!hostPerf) return;
  const [stats, history] = files || (await Promise.all([readHostFile("host-stats.json"), readHostFile("host-history.json")]));
  const open = {};
  for (const [k, v] of Object.entries(state)) if (k.startsWith("host.") && v && v.down_since) open[k.slice(5)] = true;
  const checks = hostChecks({ stats, history, levels: state.__levels || null, open, now, watchingSince: STARTED_AT });
  status.host = [];
  for (const c of checks) {
    const key = `host.${c.key}`;
    const { state: next, send: what } = step(state[key], { ok: !c.active, detail: c.detail }, now, 1);
    state[key] = next;
    status.host.push({ key: c.key, title: c.active ? c.title : c.cleared, active: !!c.active, since: next.down_since });
    if (!what) continue;
    await mailOne({ state, key, name: c.key, what, mail: hostMessage(c, what, next, now), settings, send, now });
  }
}

async function round(state, { settings = mailSettings(), send = sendMail, hostFiles = null } = {}) {
  const list = targets();
  const results = await Promise.all(list.map(check));
  const now = Date.now();
  const status = { checked_at: new Date(now).toISOString(), from: os.hostname(), targets: [] };
  // The levels from the main server's Edit Targets, kept while it is down.
  const levels = results.find((r) => r && r.serverTargets);
  if (levels) state.__levels = levels.serverTargets;
  status.server_targets = (hostPerf ? hostPerf.targetsOf(state.__levels || null) : state.__levels) || null;
  for (let i = 0; i < list.length; i += 1) {
    const t = list[i];
    const r = results[i];
    const prev = state[t.key];
    const { state: next, send: what } = step(prev, r, now);
    if (!r.ok && !(prev && prev.fails)) next.first_fail_at = new Date(now).toISOString();
    if (r.ok) delete next.first_fail_at;
    state[t.key] = next;
    const ended = endedOutage(t, prev, r, now);
    if (ended) await recordOutage(ended);
    status.targets.push({ key: t.key, name: t.name, ok: r.ok, ms: r.ms, detail: r.detail, down_since: next.down_since });
    if (!r.ok) log(`${t.name}: FAILED (${r.detail}) ${next.fails} in a row`);
    if (!what) continue;
    // The app down says it all: "monitoring stopped" on top would be noise.
    if (t.key === "monitor" && what !== "clear" && list.some((x, j) => x.key === "app" && !results[j].ok)) continue;
    await mailOne({ state, key: t.key, name: t.name, what, mail: message(t, what, next, now), settings, send, now });
  }
  try {
    await hostRound(state, status, { settings, send, now, files: hostFiles });
  } catch (err) {
    log(`the ops server's own figures were not checked: ${err.message}`);
  }
  status.mail_error = state.__mail_error || null;
  return status;
}

async function main() {
  const args = process.argv.slice(2);
  if (args.includes("--test")) {
    // One deliberate attempt by a person is not a loop, so the time brake does
    // not apply; a password already refused is still not tried again.
    const settings = mailSettings();
    if (!settings) throw new Error("mail is not configured: SMTP_PASS is empty in /opt/praxis-ops/alerts.env");
    const state = await readState();
    const may = mayMail(state.__mail, settings);
    if (!may.ok && state.__mail && state.__mail.refused) throw new Error(may.why);
    try {
      await sendMail(settings, testMessage());
      state.__mail = afterAttempt(state.__mail, settings, null);
      log(`test email sent to ${settings.to.length} recipient(s)`);
    } catch (err) {
      state.__mail = afterAttempt(state.__mail, settings, err);
      throw new Error(err.auth ? "the mail server refused the sign-in: check SMTP_USER and SMTP_PASS" : err.message);
    } finally {
      await writeJson("watch-state.json", state);
    }
    return;
  }
  const state = await readState();
  log(`watching ${targets().map((t) => t.name).join(", ")} every ${EVERY_MS / 1000}s; email ${mailSettings() ? "on" : "OFF (SMTP_PASS empty in /opt/praxis-ops/alerts.env)"}`);
  for (;;) {
    try {
      const status = await round(state);
      delete state.__round_error;
      await writeJson("watch-state.json", state);
      await writeJson("status.json", status);
      if (args.includes("--once")) {
        process.stdout.write(`${JSON.stringify(status, null, 1)}\n`);
        return;
      }
    } catch (err) {
      log(`round failed: ${err.stack || err.message}`);
      // status.json is then not rewritten, so it goes stale and /watch/health
      // answers 503, which the outside probe emails. Kept here for the reason.
      state.__round_error = { at: new Date().toISOString(), error: String(err.message || err).slice(0, 300) };
      await writeJson("watch-state.json", state).catch(() => {});
    }
    await new Promise((r) => setTimeout(r, EVERY_MS - (Date.now() % EVERY_MS)));
  }
}

if (require.main === module) {
  main().catch((err) => {
    log(`stopped: ${err.message}`);
    process.exit(1);
  });
}

module.exports = { endedOutage, recordOutage, step, sent, message, hostMessage, hostChecks, hostRound, testMessage, mailSettings, mayMail, afterAttempt, sendMail, checkHttp, checkTcp, round, DEFAULT_TARGETS, FAILS_TO_DOWN, REPEAT_MS };
