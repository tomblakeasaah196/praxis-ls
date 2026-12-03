/**
 * The watch pass: how the console reaches the ops server's watch screens when
 * the main server cannot sign anyone in (doc/OPS_ADMIN_CONSOLE.md).
 *
 * The owner's choice (3 Dec 2026): every normal sign-in quietly gives the
 * device a pass, good for 30 days; without one, a one-time link can be printed
 * on the ops server. Both are this one format, signed by either server.
 *
 * The key is DERIVED from the backup key, like the backup agent's token
 * (backup-crypto.agentToken). Both servers already hold that key, so there is
 * nothing new to copy between them, and the pass grants less than the key
 * does: it reads what the ops server knows about the main server and the
 * backups, which the key could already open in full. Changing the backup key
 * ends every pass at once.
 *
 * Plain Node, no packages, no requires outside `crypto`: the deploy copies this
 * file beside ops-server/watch/watch.js, so both servers run the same code.
 *
 * Format: base64url(JSON payload) "." base64url(HMAC-SHA256(key, first part)).
 */
"use strict";

const crypto = require("crypto");

const LABEL = "praxis-ops-watch:v1";
const DAY_MS = 24 * 3_600_000;
const PASS_DAYS = 30;
/** Clocks on two servers on two continents are allowed to disagree this much. */
const SKEW_MS = 5 * 60_000;

/**
 * The signing key, from either the backup key itself (the main server, which
 * holds it anyway) or the key already derived from it (the ops server's watch
 * service, which is reachable from the internet and so is given ONLY the
 * derived key, never the backup key: install-all.sh derives it at deploy).
 */
function keyFrom(source) {
  if (!source) return null;
  if (Buffer.isBuffer(source)) return source.length === 32 ? source : null;
  return crypto.createHmac("sha256", String(source)).update(LABEL).digest();
}

/** The derived key as hex, for the file the watch service reads. */
function deriveKey(identity) {
  const k = keyFrom(String(identity || ""));
  return k ? k.toString("hex") : null;
}

const b64 = (buf) => Buffer.from(buf).toString("base64url");

/**
 * A pass for one person.
 * @param {string|Buffer} identity the backup key (AGE-SECRET-KEY-1…) or the key derived from it
 * @param {{ sub: string, email?: string, name?: string, caps?: string[], kind?: "pass"|"link", ms?: number }} who
 */
function sign(identity, who, now = Date.now()) {
  const key = keyFrom(identity);
  if (!key) throw new Error("no backup key to sign a watch pass with");
  if (!who || !who.sub) throw new Error("a watch pass names a person");
  const payload = {
    v: 1,
    kind: who.kind || "pass",
    sub: String(who.sub),
    email: who.email ? String(who.email) : null,
    name: who.name ? String(who.name) : null,
    caps: Array.isArray(who.caps) ? who.caps.filter((c) => typeof c === "string") : [],
    iat: Math.floor(now / 1000),
    exp: Math.floor((now + (who.ms || PASS_DAYS * DAY_MS)) / 1000),
  };
  const body = b64(JSON.stringify(payload));
  const mac = b64(crypto.createHmac("sha256", key).update(body).digest());
  return { pass: `${body}.${mac}`, expires_at: new Date(payload.exp * 1000).toISOString(), payload };
}

/**
 * The payload, or why not. Constant-time on the signature, and nothing is
 * read from the payload until the signature holds.
 * @returns {{ ok: true, payload: object } | { ok: false, reason: string }}
 */
function verify(identity, pass, now = Date.now()) {
  const key = keyFrom(identity);
  if (!key) return { ok: false, reason: "no_key" };
  const parts = String(pass || "").split(".");
  if (parts.length !== 2 || !parts[0] || !parts[1]) return { ok: false, reason: "malformed" };
  const want = crypto.createHmac("sha256", key).update(parts[0]).digest();
  let got;
  try {
    got = Buffer.from(parts[1], "base64url");
  } catch {
    return { ok: false, reason: "malformed" };
  }
  if (got.length !== want.length || !crypto.timingSafeEqual(got, want)) return { ok: false, reason: "bad_signature" };
  let payload;
  try {
    payload = JSON.parse(Buffer.from(parts[0], "base64url").toString("utf8"));
  } catch {
    return { ok: false, reason: "malformed" };
  }
  if (!payload || payload.v !== 1 || !payload.sub) return { ok: false, reason: "malformed" };
  if (typeof payload.exp !== "number" || payload.exp * 1000 + SKEW_MS < now) return { ok: false, reason: "expired" };
  if (typeof payload.iat === "number" && payload.iat * 1000 - SKEW_MS > now) return { ok: false, reason: "not_yet_valid" };
  return { ok: true, payload };
}

module.exports = { sign, verify, deriveKey, PASS_DAYS, DAY_MS, LABEL };
