/**
 * The key to ONE call (owner, 29/12/2026).
 *
 * Locking Praxis ends the session on the server and wipes the page's tokens,
 * and the people on the call keep talking. The session is not kept alive for
 * that: dial and answer hand each side a signed key for this one call, and a
 * locked page uses it to end the call, to say its sound is up, to report a lost
 * connection and to send its recording. Nothing else in the product takes it:
 * its `typ` is not an access token's, so `authMiddleware` refuses it, and the
 * routes that do take it (`/held-call`) read the call from the key, never from
 * the address.
 *
 * It opens them while the call is on, and after it until this side's recording
 * is in, for at most ten minutes. A key for an account that has been switched
 * off opens nothing. The row and the account are read on every request, so
 * nothing has to be revoked.
 */
"use strict";

const jwt = require("jsonwebtoken");
const { config } = require("../../config/env");
const { AppError } = require("../../utils/errors");
const requestContext = require("../../config/request-context");
const identityCache = require("../../shared/cache/identity-cache");
const { commsDb } = require("./smartcomm.env");
const repo = require("./smartcomm.call.repo");
const { isGroup, isDirectOf, isLive } = require("./smartcomm.call.vocab");

const TYP = "call";
/** How long after the end the last of a recording may still come up. */
const AFTER_END_MS = 10 * 60_000;
/** The key's own end, whatever the row says: a full ring, a full call, the ten
 *  minutes, and some slack. A group can ring for ten minutes, not one. */
const TTL_S = 45 * 60;
const GROUP_TTL_S = 60 * 60;

function issue({ callId, userId, slug, group = false }) {
  return jwt.sign({ typ: TYP, call: callId, slug }, config.JWT_ACCESS_SECRET, {
    subject: String(userId), expiresIn: group ? GROUP_TTL_S : TTL_S,
  });
}

/** One refusal for every reason: the page's answer to all of them is the same
 *  (this call is over for this device). */
const refused = () => new AppError("CALL_KEY_REFUSED", "This call is over", 401);

/** The key's claims, or null for anything that is not one of ours. */
function read(key) {
  try {
    const claims = jwt.verify(String(key || ""), config.JWT_ACCESS_SECRET);
    return claims && claims.typ === TYP && claims.call && claims.sub && claims.slug ? claims : null;
  } catch {
    return null; // @silent:parse altered, expired or another secret's: no key.
  }
}

/** May this side still use its key on this call? */
async function stillOpen(client, call, userId, now = Date.now()) {
  if (isLive(call)) return true;
  // Only a call that connected has an end time; a ring's end is its window's.
  const endedAt = new Date(call.ended_at || call.started_at).getTime();
  if (!(now - endedAt < AFTER_END_MS)) return false;
  const side = call.caller_id === userId ? "caller" : "callee";
  const declared = call[`${side}_parts_declared`];
  if (declared === null || declared === undefined) return true;
  const received = (await repo.listRecordingParts(client, call.call_id)).filter((p) => p.side === side).length;
  return received < Number(declared);
}

/**
 * The same for a group call: somebody who came in, and whom nobody has taken out
 * since. After the end it still says that it ended, and nothing more.
 */
async function groupStillOpen(client, call, userId, now = Date.now()) {
  const me = await require("./smartcomm.group-call.repo").personOn(client, { callId: call.call_id, userId });
  if (!me || !me.joined_at || me.state === "REMOVED") return false;
  return isLive(call) || now - new Date(call.ended_at || call.started_at).getTime() < AFTER_END_MS;
}

/** This person's call, while their key opens it; or null. */
async function callFor(client, { callId, userId }) {
  const call = await repo.findCall(client, callId);
  if (isGroup(call)) return (await groupStillOpen(client, call, userId)) ? call : null;
  return isDirectOf(call, userId) && (await stillOpen(client, call, userId)) ? call : null;
}

/**
 * In place of `authMiddleware` on the call's own routes: puts the person on
 * `req.user` and the call's id on `req.params.id`, so the handlers are the ones
 * a signed-in page uses.
 */
async function callKeyAuth(req, _res, next) {
  const header = String(req.headers.authorization || "");
  const claims = header.startsWith("Bearer ") ? read(header.slice("Bearer ".length).trim()) : null;
  if (!claims || !req.tenant || claims.slug !== req.tenant.slug) throw refused();
  // From here on the database answers as this person, as after a sign-in (the
  // company wall, ACC-09): the id is the signed key's, never the page's.
  if (req.viewAs) req.viewAs(claims.sub);
  const user = await req.identityDb((c) => identityCache.getAuthUser(c, claims.sub));
  if (!user || user.status !== "ACTIVE") throw refused();
  const call = await commsDb(req, (c) => callFor(c, { callId: claims.call, userId: claims.sub }));
  if (!call) throw refused();
  req.user = { user_id: user.user_id, role_ids: user.role_ids || [], is_ceo: false };
  req.params.id = call.call_id;
  req.heldCall = call;
  const ctx = requestContext.get();
  if (ctx) ctx.userId = user.user_id;
  next();
}

module.exports = { issue, read, callFor, callKeyAuth, AFTER_END_MS };
