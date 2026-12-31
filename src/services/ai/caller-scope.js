"use strict";

/**
 * The organisational scope a list read is confined to when the ASSISTANT runs
 * it: the same closure `requirePermission` gives the HTTP route, so the
 * assistant never sees a row the person's own screen would hide.
 *
 * A manifest read is called as `service(client, payload, caller)`. Lists whose
 * service takes `scopeIds` third were handed the caller object there and failed
 * with "malformed array literal" (Help Center audit, 09/12/2026:
 * list_purchase_requests, list_vacancies). Dropping the argument would have
 * made them run, unscoped: wider than the screen. This gives them what the
 * screen gets instead.
 *
 * null = unrestricted, as in rbac.js: a person with no scope rows sees
 * everything their grant allows; anyone with rows sees that closure.
 */
const identityCache = require("../../shared/cache/identity-cache");

async function scopeIdsFor(client, caller) {
  if (!caller || caller.is_ceo || !caller.user_id) return null;
  const ids = await identityCache.getUserScopeClosure(client, caller.user_id);
  return ids.length ? ids : null;
}

/** Wrap a `(client, query, scopeIds)` list as a manifest read. */
const scopedList = (list) => async (client, query, caller) => list(client, query, await scopeIdsFor(client, caller));

/**
 * Who is asking, for a read of THEIR OWN things (their notifications, their
 * mail). Always the caller the adapter passes, never a `user_id` in the
 * question: the model writes the question, and it cannot say who is asking.
 */
const callerId = (caller) => (caller && caller.user_id) || null;

module.exports = { scopeIdsFor, scopedList, callerId };
