/**
 * Which server is in charge (doc/STANDBY_RUNBOOK.md, "Never two writers").
 *
 * The standby agent on the ops server is the one authority. It writes a small
 * signed note, { active: "main" | "standby", epoch, at, sig }, and the watch
 * service serves it at https://admin.praxisls.com/watch/role (the ops server,
 * reachable whether or not the main server is). The main server's app reads it
 * at start and every few seconds (role-guard.js): while the standby is active,
 * the main server's API, worker, uptime probe and migrations stay dormant, so
 * a main server that comes back after a switch never takes writes or runs jobs.
 *
 * Signed with a key derived from ENCRYPTION_KEY, which both servers hold (the
 * standby runs with the main server's settings) and the watch service does not
 * need: it only passes the note on. A note that does not verify is ignored. The
 * epoch only grows, so an old note replayed cannot undo a newer one.
 *
 * Shared by the main server (role-guard.js) and the standby agent (copied
 * beside it by ops-server/deploy/bundle.sh), so both sides sign and check the
 * same way.
 */
"use strict";

const crypto = require("crypto");

const LABEL = "praxis-standby-role:v1";

function roleKey(encryptionKeyHex) {
  if (!/^[0-9a-fA-F]{64}$/.test(String(encryptionKeyHex || ""))) return null;
  return crypto.createHmac("sha256", Buffer.from(encryptionKeyHex, "hex")).update(LABEL).digest();
}

function body(n) {
  return `${n.active}|${n.epoch}|${n.at}`;
}

/** A signed note. */
function sign(encryptionKeyHex, { active, epoch, at = new Date().toISOString() }) {
  const key = roleKey(encryptionKeyHex);
  if (!key) throw new Error("ENCRYPTION_KEY is not 32 bytes of hex; the role note cannot be signed");
  if (active !== "main" && active !== "standby") throw new Error("active must be main or standby");
  const note = { active, epoch: Number(epoch), at };
  return { ...note, sig: crypto.createHmac("sha256", key).update(body(note)).digest("hex") };
}

/** The note if it is well formed and its signature checks, else null. */
function verify(encryptionKeyHex, note) {
  const key = roleKey(encryptionKeyHex);
  if (!key || !note || typeof note !== "object") return null;
  if (note.active !== "main" && note.active !== "standby") return null;
  if (!Number.isInteger(note.epoch) || note.epoch < 0 || typeof note.at !== "string") return null;
  if (typeof note.sig !== "string" || !/^[0-9a-f]{64}$/.test(note.sig)) return null;
  const want = crypto.createHmac("sha256", key).update(body(note)).digest();
  const got = Buffer.from(note.sig, "hex");
  return got.length === want.length && crypto.timingSafeEqual(got, want) ? { active: note.active, epoch: note.epoch, at: note.at } : null;
}

/** The newer of two verified notes (a higher epoch wins; null loses). */
function newer(a, b) {
  if (!a) return b || null;
  if (!b) return a;
  return b.epoch > a.epoch ? b : a;
}

module.exports = { sign, verify, newer, LABEL };
