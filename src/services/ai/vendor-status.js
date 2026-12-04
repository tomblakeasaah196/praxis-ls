/**
 * What each AI vendor last did on a REAL call: when it last answered, and the
 * last time it failed, with the vendor's own words for why.
 *
 * WHY THIS EXISTS. On 4 Dec 2026 the Claude key was saved and its Test said
 * "Connected", yet every question fell through to Gemini. The Test only lists
 * models, which a key can do while the API refuses every real request, and the
 * refusal was written to the server log and nowhere a person could read it.
 * The admin console's AI providers card now shows both lines, so "Claude is
 * connected but not answering" is visible, with Anthropic's reason, from the
 * same card that holds the key (owner's rule: errors say what happened).
 *
 * Kept in Redis, not in memory: production runs two API containers side by
 * side, and a note held by one of them would be missing half the time. Not in
 * the platform database either: this is a rolling observation that expires,
 * not a record anyone needs in a year.
 *
 * Every write is best effort and never awaited by a chat turn: a Redis hiccup
 * must not cost anyone their answer.
 */
"use strict";

const { logger } = require("../../config/logger");

const PREFIX = "praxis:ai:vendor";
const TTL_S = 14 * 24 * 3600;
/** One success write per vendor per minute is plenty for "last answered at". */
const OK_EVERY_MS = 60 * 1000;
const MESSAGE_MAX = 400;

const lastOkWrite = new Map();

function redis() {
  try {
    return require("../../config/redis").getClient();
  } catch (err) {
    // Not initialised (a script, a test, the boot window): nothing to note.
    logger.debug({ err }, "vendor status: redis unavailable");
    return null;
  }
}

/** Fire and forget, with the reason kept at debug level if Redis says no. */
function write(fn) {
  const r = redis();
  if (!r) return;
  Promise.resolve()
    .then(() => fn(r))
    .catch((err) => logger.debug({ err }, "vendor status: write failed"));
}

/** The vendor answered a real call. */
function noteSuccess(vendor, { now = Date.now() } = {}) {
  if (!vendor) return;
  const prev = lastOkWrite.get(vendor) || 0;
  if (now - prev < OK_EVERY_MS) return;
  lastOkWrite.set(vendor, now);
  write((r) => r.set(`${PREFIX}:ok:${vendor}`, new Date(now).toISOString(), "EX", TTL_S));
}

/**
 * The vendor failed a real call. `message` is the vendor's own words (already
 * one line); `streaming` says which path the person was on.
 */
function noteFailure(vendor, { status = null, message = "", streaming = false, now = Date.now() } = {}) {
  if (!vendor) return;
  const entry = {
    at: new Date(now).toISOString(),
    status: typeof status === "number" ? status : null,
    message: String(message || "").replace(/\s+/g, " ").trim().slice(0, MESSAGE_MAX),
    streaming: Boolean(streaming),
  };
  write((r) => r.set(`${PREFIX}:fail:${vendor}`, JSON.stringify(entry), "EX", TTL_S));
}

/**
 * `{ [vendor]: { last_ok_at, last_failure } }` for the console. A vendor with
 * nothing noted is absent; an unreadable entry reads as nothing, never throws.
 */
async function read(vendors) {
  const out = {};
  const r = redis();
  if (!r || !Array.isArray(vendors) || !vendors.length) return out;
  try {
    const keys = vendors.flatMap((v) => [`${PREFIX}:ok:${v}`, `${PREFIX}:fail:${v}`]);
    const values = await r.mget(keys);
    vendors.forEach((v, i) => {
      const ok = values[i * 2] || null;
      const failRaw = values[i * 2 + 1];
      let failure = null;
      if (failRaw) {
        try {
          failure = JSON.parse(failRaw);
        } catch {
          /* @silent:parse — a malformed entry reads as no failure noted; the next failure overwrites it. */
          failure = null;
        }
      }
      if (ok || failure) out[v] = { last_ok_at: ok, last_failure: failure };
    });
  } catch (err) {
    logger.warn({ err }, "vendor status: read failed; the console shows no recent activity");
  }
  return out;
}

/** Test seam: forget the success throttle. */
function _reset() {
  lastOkWrite.clear();
}

module.exports = { noteSuccess, noteFailure, read, _reset, PREFIX };
