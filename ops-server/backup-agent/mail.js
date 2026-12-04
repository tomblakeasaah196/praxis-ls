/**
 * Email from the ops server (doc/OPS_PLATFORM_PLAN.md decisions 7 and 8).
 *
 * The ops server sends mail only for what the main server cannot say itself:
 * that the main server cannot be reached to collect backups, and a restore
 * test that failed while the main server could not be told. Everything else
 * goes through the main server's platform mail as before.
 *
 * ONE MAIL FILE FOR THE WHOLE OPS SERVER: /opt/praxis-ops/alerts.env (root,
 * 600), shared with the monitoring watcher, mounted read-only and read again
 * before every send so a password the owner types in later takes effect at
 * once. An empty SMTP_PASS means mail is not set up, and nothing is attempted.
 *
 * THE BRAKE. The mail host's firewall (CSF/LFD) bans an address after repeated
 * failed sign-ins, and on 9 Nov 2026 one refused password a minute took all
 * system email down for eight days. So this follows
 * src/modules/mail/mail/sync-brake.js: up to 3 failures in a row are a wobble;
 * after that a REFUSED SIGN-IN stops all sending until the password in the file
 * changes, and any other failure waits 5, 15, 60, 180, then 360 minutes.
 *
 * A small SMTP client over Node's tls/net, so the agent stays free of packages:
 * implicit TLS on 465 (SMTP_SECURE=true), otherwise STARTTLS, and it refuses to
 * send a password over a connection that is not encrypted.
 */
"use strict";

const fs = require("fs");
const net = require("net");
const tls = require("tls");
const os = require("os");
const crypto = require("crypto");

/**
 * The branded layout every Praxis LS platform email shares
 * (src/services/platform/alert-mail.js), copied beside this file like
 * backup-ladder.js. Optional: without it mail still goes, as plain text.
 */
const layout = (() => {
  for (const p of ["./alert-mail.js", "../../src/services/platform/alert-mail.js"]) {
    try {
      return require(p);
    } catch {
      /* try the next place */
    }
  }
  return null;
})();

const FAILURES_BEFORE_BRAKE = 3;
const BACKOFF_MINUTES = [5, 15, 60, 180, 360];
const MINUTE_MS = 60_000;

/** KEY=VALUE lines; comments and blanks ignored; surrounding quotes removed. */
function parseEnv(text) {
  const out = {};
  for (const line of String(text || "").split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (!m || line.trim().startsWith("#")) continue;
    out[m[1]] = m[2].replace(/^(['"])(.*)\1$/, "$2");
  }
  return out;
}

/** `Name <a@b>` or `a@b` into the envelope address and the From header. */
function splitFrom(value) {
  const header = String(value || "").replace(/[\r\n]+/g, " ").trim();
  const from = ((/<([^<>]+)>/.exec(header) || [])[1] || header).trim();
  return { from, fromHeader: header.includes("<") ? header : `Praxis LS <${from}>` };
}

function readSettings(file) {
  let env;
  try {
    env = parseEnv(fs.readFileSync(file, "utf8"));
  } catch {
    return { configured: false, reason: `no mail settings at ${file}` };
  }
  const to = String(env.ALERT_TO || "").split(/[\s,;]+/).filter((a) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(a));
  if (!env.SMTP_HOST || !env.SMTP_USER || !env.SMTP_PASS || !to.length) {
    return { configured: false, reason: "mail is not set up (SMTP_PASS or another value is empty)" };
  }
  return {
    configured: true,
    host: env.SMTP_HOST,
    port: Number(env.SMTP_PORT || 465),
    secure: String(env.SMTP_SECURE || "true").toLowerCase() !== "false",
    user: env.SMTP_USER,
    pass: env.SMTP_PASS,
    // SMTP_FROM may carry a display name ("Praxis LS Ops <a@b>", as the
    // watcher reads it): the envelope takes the address alone, or the mail
    // host refuses the message (501, seen on the first drill, 4 Dec 2026).
    ...splitFrom(env.SMTP_FROM || env.SMTP_USER),
    to,
    // Identifies WHICH password was refused, so a new one releases the brake.
    // A hash, never the password, is what goes into the agent's state file.
    passId: crypto.createHash("sha256").update(env.SMTP_PASS).digest("hex").slice(0, 16),
  };
}

/** A refused password, as SMTP says it: 535, or 534/530 with "auth" in it. */
function isSignInRefusal(reason) {
  return /\b535\b|\b5\.7\.8\b|authentication (failed|unsuccessful)|invalid (login|credentials)/i.test(String(reason || ""));
}

/**
 * May we try now? `brake` is the agent's saved record:
 * { failures, last_failure_at, last_reason, pass_id }.
 */
function verdict(brake = {}, settings, now = Date.now()) {
  const failures = Number(brake.failures || 0);
  if (failures < FAILURES_BEFORE_BRAKE) return { due: true };
  if (isSignInRefusal(brake.last_reason)) {
    // Stopped until the owner puts a different password in the file.
    if (settings && settings.passId && brake.pass_id && settings.passId !== brake.pass_id) return { due: true, reset: true };
    return { due: false, kind: "signin" };
  }
  const last = new Date(brake.last_failure_at || 0).getTime();
  if (!Number.isFinite(last) || last <= 0) return { due: true };
  const step = Math.min(failures - FAILURES_BEFORE_BRAKE, BACKOFF_MINUTES.length - 1);
  const retryAt = last + BACKOFF_MINUTES[step] * MINUTE_MS;
  return now >= retryAt ? { due: true } : { due: false, kind: "backoff", retryAt: new Date(retryAt) };
}

/* ── a minimal SMTP conversation ─────────────────────────────────────────── */

function conversation(socket) {
  let buf = "";
  const waiters = [];
  const onData = (d) => {
    buf += d.toString("utf8");
    // A reply ends at a line "NNN text" (a space, not a dash, after the code).
    for (;;) {
      const m = /(^|\r\n)(\d{3}) [^\r\n]*\r\n/.exec(buf);
      if (!m) break;
      const end = m.index + m[0].length;
      const reply = buf.slice(0, end);
      buf = buf.slice(end);
      const w = waiters.shift();
      if (w) w.resolve({ code: Number(m[2]), text: reply.trim() });
    }
  };
  socket.on("data", onData);
  const fail = (err) => {
    while (waiters.length) waiters.shift().reject(err);
  };
  const onClose = () => fail(new Error("connection closed by the mail server"));
  socket.on("error", fail);
  socket.on("close", onClose);
  return {
    socket,
    // Before STARTTLS hands the socket to TLS: the plain-text reader must stop.
    detach() {
      socket.off("data", onData);
      socket.off("error", fail);
      socket.off("close", onClose);
    },
    next: () => new Promise((resolve, reject) => waiters.push({ resolve, reject })),
    async cmd(line, expect, shown = line) {
      const p = new Promise((resolve, reject) => waiters.push({ resolve, reject }));
      socket.write(line + "\r\n");
      const r = await p;
      if (!expect.includes(r.code)) throw new Error(`${shown}: ${r.text.split("\r\n").pop()}`);
      return r;
    },
  };
}

function dotStuff(body) {
  return body.replace(/\r?\n/g, "\r\n").replace(/^\./gm, "..");
}

/**
 * The headers and body after the envelope ones: text and HTML as one
 * multipart/alternative body, or plain text when there is no HTML or no
 * layout beside this file.
 */
function content({ subject, text, html }) {
  if (!layout) {
    return {
      headers: [`Subject: ${String(subject).replace(/[\r\n]+/g, " ")}`, "MIME-Version: 1.0", "Content-Type: text/plain; charset=utf-8", "Content-Transfer-Encoding: 8bit"],
      body: text,
    };
  }
  const m = layout.mime({ text, html });
  return { headers: [`Subject: ${layout.encodeHeader(subject)}`, "MIME-Version: 1.0", ...m.headers], body: m.body };
}

/** One sign-in, then one message per recipient. Throws with the server's words. */
async function deliver(s, { subject, text, html }, { timeoutMs = 30_000 } = {}) {
  const connect = () =>
    new Promise((resolve, reject) => {
      const opts = { host: s.host, port: s.port, servername: s.host };
      const sock = s.secure ? tls.connect(opts) : net.connect(opts);
      sock.setTimeout(timeoutMs, () => sock.destroy(new Error("the mail server did not answer in time")));
      sock.once(s.secure ? "secureConnect" : "connect", () => resolve(sock));
      sock.once("error", reject);
    });
  let c = conversation(await connect());
  try {
    const greet = await c.next();
    if (greet.code !== 220) throw new Error(`greeting: ${greet.text}`);
    const me = os.hostname() || "praxis-ops";
    let ehlo = await c.cmd(`EHLO ${me}`, [250]);
    if (!s.secure) {
      if (!/STARTTLS/i.test(ehlo.text)) throw new Error("the mail server offers no encryption; not sending a password in the clear");
      await c.cmd("STARTTLS", [220]);
      c.detach();
      const secured = tls.connect({ socket: c.socket, servername: s.host });
      await new Promise((resolve, reject) => {
        secured.once("secureConnect", resolve);
        secured.once("error", reject);
      });
      c = conversation(secured);
      ehlo = await c.cmd(`EHLO ${me}`, [250]);
    }
    const plain = Buffer.from(`\u0000${s.user}\u0000${s.pass}`).toString("base64");
    await c.cmd(`AUTH PLAIN ${plain}`, [235], "AUTH PLAIN");
    const part = content({ subject, text, html });
    for (const to of s.to) {
      await c.cmd(`MAIL FROM:<${s.from}>`, [250]);
      await c.cmd(`RCPT TO:<${to}>`, [250, 251]);
      await c.cmd("DATA", [354]);
      const msg = [
        `From: ${s.fromHeader}`,
        `To: <${to}>`,
        `Date: ${new Date().toUTCString()}`,
        `Message-ID: <${crypto.randomUUID()}@${s.host}>`,
        ...part.headers,
        "",
        part.body,
      ].join("\r\n");
      await c.cmd(`${dotStuff(msg)}\r\n.`, [250], "message");
    }
    await c.cmd("QUIT", [221]).catch(() => {});
  } finally {
    c.socket.destroy();
  }
}

/**
 * Send, honouring the brake. Returns the new brake record and what happened;
 * the caller saves the record in its state file. Never throws.
 */
async function send(file, brake, message, now = Date.now(), transport = deliver) {
  const s = readSettings(file);
  if (!s.configured) return { sent: false, reason: s.reason, brake };
  const v = verdict(brake, s, now);
  if (!v.due) {
    return {
      sent: false,
      reason: v.kind === "signin"
        ? "held: the mail server refused the password; put the right one in alerts.env"
        : `held after repeated failures until ${v.retryAt.toISOString()}`,
      brake,
    };
  }
  try {
    await transport(s, message);
    return { sent: true, brake: { failures: 0 } };
  } catch (err) {
    const reason = String(err.message || err).slice(0, 300);
    const base = v.reset ? 0 : Number(brake.failures || 0);
    return {
      sent: false,
      reason,
      brake: { failures: base + 1, last_failure_at: new Date(now).toISOString(), last_reason: reason, pass_id: s.passId },
    };
  }
}

module.exports = { send, deliver, content, layout, verdict, readSettings, splitFrom, parseEnv, isSignInRefusal, FAILURES_BEFORE_BRAKE, BACKOFF_MINUTES };
