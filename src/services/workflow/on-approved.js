/**
 * Approval → action dispatcher (doc/BUILD_CONVENTIONS.md §2/§5).
 *
 * Connects a cleared approval chain back to the module that owns the record, so
 * "what should connect isn't scattered". A module registers a handler for its
 * entity_ref prefix (e.g. "invoice"); when the workflow executor completes a
 * chain as APPROVED, `dispatch` calls that handler on the same tenant client
 * (inside the acting transaction) to post/finalise the record.
 *
 * entity_ref convention: "<prefix>:<id>" (e.g. "invoice:<uuid>").
 */
"use strict";

const handlers = new Map();
const rejectHandlers = new Map();
/**
 * Prefixes whose handlers are transaction-safe (they use `atomically`, never a
 * raw BEGIN). For these, the decision and the handler commit together: a
 * handler that refuses (a change that can no longer apply) leaves the task
 * PENDING rather than APPROVED with nothing applied.
 */
const atomicPrefixes = new Set();
/** What the LAST approver gives before the chain clears, by prefix (registerLast). */
const lastHandlers = new Map();

/**
 * Register `fn(client, { id, entityRef, actor })` for an entity_ref prefix.
 * `opts.atomic` declares the handler transaction-safe (see atomicPrefixes).
 */
function register(prefix, fn, opts = {}) {
  handlers.set(prefix, fn);
  if (opts.atomic === true) atomicPrefixes.add(prefix);
}

/** May the decision on this entity_ref run in one transaction with its handler? */
function isAtomic(entityRef) {
  return atomicPrefixes.has(String(entityRef || "").split(":")[0]);
}

/**
 * Register `fn(client, { id, entityRef, actor, proof })` for a record whose
 * last approver SIGNS it by approving it (the transit order: the owner's
 * decision of 26/12/2026, "the last approver's signature is kept there").
 *
 * It runs once every rule of the engine has passed and before anybody is told,
 * so an approver who has not confirmed it is them is asked, and nothing has
 * happened yet. What it returns reaches the record's handler as `signing`.
 *
 * Only for a transaction-safe prefix: asking has to undo the decision it
 * interrupts.
 */
function registerLast(prefix, fn) {
  if (!atomicPrefixes.has(prefix)) throw new Error(`"${prefix}" must be registered atomic before its last approver can be asked to sign`);
  lastHandlers.set(prefix, fn);
}

/** Ask the last approver of this record for what it needs. Null when it needs nothing. */
async function confirmLast(client, entityRef, { actor = {}, proof = null } = {}) {
  const [prefix, id] = String(entityRef).split(":");
  const fn = lastHandlers.get(prefix);
  return fn ? fn(client, { id, entityRef, actor, proof }) : null;
}

/** Is the last approver of this record asked to sign it? The Review window says so before they answer. */
const asksLast = (entityRef) => lastHandlers.has(String(entityRef || "").split(":")[0]);

/** Register the REJECT counterpart — called when a chain completes as rejected,
 *  so the module can move its record to a terminal rejected state. Optional. */
function registerReject(prefix, fn) {
  rejectHandlers.set(prefix, fn);
}

function handlerFor(entityRef) {
  const prefix = String(entityRef).split(":")[0];
  return handlers.get(prefix) || null;
}

/** Invoke the owning module's post handler for an approved entity_ref. No-op if none. */
async function dispatch(client, entityRef, actor = {}, { signing = null } = {}) {
  const fn = handlerFor(entityRef);
  if (!fn) return { dispatched: false, reason: "no_handler" };
  const id = String(entityRef).split(":")[1];
  const result = await fn(client, signing ? { id, entityRef, actor, signing } : { id, entityRef, actor });
  return { dispatched: true, result };
}

/** Invoke the owning module's reject handler for a rejected entity_ref. No-op if none. */
async function dispatchReject(client, entityRef, actor = {}) {
  const fn = rejectHandlers.get(String(entityRef).split(":")[0]);
  if (!fn) return { dispatched: false, reason: "no_handler" };
  const id = String(entityRef).split(":")[1];
  const result = await fn(client, { id, entityRef, actor });
  return { dispatched: true, result };
}

module.exports = { register, registerReject, registerLast, asksLast, confirmLast, dispatch, dispatchReject, handlerFor, isAtomic, _handlers: handlers };
