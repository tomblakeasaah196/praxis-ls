/**
 * The one place that opens a transaction on a tenant connection.
 *
 * Audit DATA 5.2 (Critical) and 5.1 (Critical). Neither the shared CRUD kit nor
 * the inventory balance path wrapped its statements, and no controller wrapped
 * them either (verified: zero `transaction(` calls in any *.controller.js). So
 * a business row could commit while its audit entry did not, and a stock
 * balance could move with no movement record.
 *
 * WHY A SHARED HELPER RATHER THAN BEGIN/COMMIT AT EACH SITE
 *
 * Postgres has no nested transactions. A second BEGIN inside an open
 * transaction is a warning and a no-op — and then the inner COMMIT commits the
 * OUTER transaction early, which is far worse than the bug being fixed: the
 * caller believes it still holds a transaction it can roll back, and it does
 * not.
 *
 * Detecting that reliably needs one owner of the boundary. Every path that
 * opens a transaction goes through here, so the depth counter is always
 * accurate. A nested call runs inline and lets the outermost caller decide the
 * outcome, which is the semantics callers actually expect.
 *
 * SAVEPOINTs would allow genuine partial rollback, and are the right upgrade if
 * a caller ever needs "this sub-step may fail without losing the rest". Nothing
 * needs that today, and a savepoint per nested call costs a round-trip each, so
 * this stays a depth counter until there is a reason.
 */

"use strict";

const { logger } = require("../../config/logger");

/** Symbol rather than a string key: pooled clients are long-lived and shared. */
const DEPTH = Symbol.for("praxis.tx.depth");
/** Work waiting for the open transaction to commit (`afterCommit`). */
const AFTER = Symbol.for("praxis.tx.after");
/** What is done again if the open transaction is taken back (`evenIfUndone`). */
const AGAIN = Symbol.for("praxis.tx.again");

/**
 * Run `fn` atomically on `client`.
 *
 * Nested calls join the outer transaction: no BEGIN, no COMMIT, and a throw
 * propagates so the outermost handler rolls everything back.
 *
 * @param {{query: Function}} client
 * @param {() => Promise<any>} fn
 */
/**
 * Is this connection already inside a transaction someone ELSE opened?
 *
 * The depth counter only knows about transactions opened through here. There
 * are 76 raw `client.query("BEGIN")` sites in src/, and if one of those calls a
 * function that uses this helper, a naive `BEGIN` would be a no-op warning and
 * the subsequent COMMIT would commit the OUTER transaction early — the caller
 * would then believe it still holds a transaction it can roll back, which is
 * worse than the bug being fixed.
 *
 * `SAVEPOINT` is only legal inside a transaction block: outside one Postgres
 * raises 25P01. So attempting one is a reliable, one-round-trip probe. The
 * savepoint is released immediately and changes nothing.
 *
 * Costs one round-trip on write paths that were already doing several. Worth it
 * to make the helper safe to call from anywhere, which is the property that
 * lets the raw-BEGIN sites be converted gradually rather than in one risky
 * sweep.
 */
async function inForeignTransaction(client) {
  try {
    await client.query("SAVEPOINT praxis_tx_probe");
    await client.query("RELEASE SAVEPOINT praxis_tx_probe");
    return true;
  } catch {
    // 25P01 "SAVEPOINT can only be used in transaction blocks" — not in one.
    return false;
  }
}

async function atomically(client, fn) {
  const depth = client[DEPTH] || 0;

  // Someone else's BEGIN is still a transaction we must not commit.
  if (depth === 0 && (await inForeignTransaction(client))) {
    client[DEPTH] = 1;
    try {
      return await fn();
    } finally {
      client[DEPTH] = 0;
    }
  }

  if (depth > 0) {
    client[DEPTH] = depth + 1;
    try {
      return await fn();
    } finally {
      client[DEPTH] = depth;
    }
  }

  await client.query("BEGIN");
  client[DEPTH] = 1;
  let out;
  try {
    out = await fn();
    await client.query("COMMIT");
  } catch (err) {
    // Nothing was saved, so nothing that was waiting for it may happen.
    client[AFTER] = null;
    // A failed ROLLBACK must never mask the error that caused it.
    try {
      await client.query("ROLLBACK");
    } catch {
      /* @silent:teardown connection already gone; the original error is the useful one */
    }
    await runUndone(client);
    throw err;
  } finally {
    // Always clear. A pooled client is reused by the next request, and a stale
    // depth would make that request silently skip its own BEGIN.
    client[DEPTH] = 0;
  }
  await runAfterCommit(client);
  return out;
}

/**
 * Do `fn` once what this connection is writing has committed: at once when no
 * transaction is open, else right after the outermost COMMIT.
 *
 * For what cannot sit inside the transaction: a chat message (it opens a
 * transaction of its own), a bell that reaches Redis and a phone. Such work
 * must read its facts back from the database by id, never act on what it was
 * handed: when the open transaction is somebody else's (a raw BEGIN), this
 * file cannot see it roll back. It is then run by whoever gives the connection
 * back (`runAfterCommit` in tenant-context and in the tenant registry).
 *
 * A failure in `fn` is logged and never thrown: the write it follows is saved.
 */
async function afterCommit(client, fn) {
  if ((client[DEPTH] || 0) > 0 || (await inForeignTransaction(client))) {
    (client[AFTER] ||= []).push(fn);
    return;
  }
  await runOne(fn);
}

async function runOne(fn) {
  try {
    await fn();
  } catch (err) {
    logger.error({ err }, "[tx] work after the commit failed; what was saved stays saved");
  }
}

/**
 * Do `fn` now, and once more if the transaction it is in is taken back.
 *
 * For a count that must stand when everything beside it does not: a wrong
 * signing code refuses the approval it came with, and the refusal took its own
 * count back with the rest, so five wrong codes were never five. Postgres is
 * asked what became of that transaction, so it is done once, never twice.
 *
 * `fn` must reach this connection only, and be right when done alone.
 */
async function evenIfUndone(client, fn) {
  const out = await fn();
  if (client && typeof client.query === "function" && ((client[DEPTH] || 0) > 0 || (await inForeignTransaction(client)))) {
    const { rows } = (await client.query("SELECT txid_current()::text AS id")) || {};
    if (rows && rows[0]) (client[AGAIN] ||= []).push({ id: rows[0].id, fn });
  }
  return out;
}

/**
 * Do again what a transaction took back. `atomically` calls it after its own
 * ROLLBACK, and whoever lent the connection after a refusal, for a transaction
 * opened by hand. Never throws: the refusal is what the caller must hear.
 */
async function runUndone(client) {
  if (!client || !client[AGAIN] || (await inForeignTransaction(client))) return;
  const waiting = client[AGAIN];
  client[AGAIN] = null;
  for (const { id, fn } of waiting) {
    await runOne(async () => {
      const { rows } = await client.query("SELECT txid_status($1::text::bigint) AS became", [id]);
      if (rows[0].became === "aborted") await fn();
    });
  }
}

/**
 * Do `fn` for its answer only, and keep nothing: what it wrote is taken back,
 * and what it left for after the commit is dropped. "What would this be if it
 * were saved?" is then asked of the code that saves, not of a second copy of
 * its arithmetic. Taken back to a savepoint, so it is true inside a transaction
 * somebody else opened as well.
 *
 * `fn` must reach nothing but this connection: a mail or a chat message is not
 * taken back.
 */
async function rehearse(client, fn) {
  return atomically(client, async () => {
    const waiting = client[AFTER] ? [...client[AFTER]] : null;
    await client.query("SAVEPOINT praxis_rehearsal");
    let out;
    try {
      out = await fn();
    } catch (err) {
      try {
        await client.query("ROLLBACK TO SAVEPOINT praxis_rehearsal");
      } catch {
        /* @silent:teardown connection already gone; the original error is the useful one */
      }
      client[AFTER] = waiting;
      throw err;
    }
    await client.query("ROLLBACK TO SAVEPOINT praxis_rehearsal");
    client[AFTER] = waiting;
    return out;
  });
}

/** Run what is waiting on this connection, unless a transaction is still open on it. */
async function runAfterCommit(client) {
  if (!client || !client[AFTER] || !client[AFTER].length || client[DEPTH] > 0) return;
  if (await inForeignTransaction(client)) return;
  const waiting = client[AFTER];
  client[AFTER] = null;
  for (const fn of waiting) await runOne(fn);
}

/** Drop what is waiting: the connection is going back to the pool. */
function dropAfterCommit(client) {
  if (client) client[AFTER] = client[AGAIN] = null;
}

/** True when `client` is inside a transaction opened through this helper. */
function inTransaction(client) {
  return (client && client[DEPTH] > 0) || false;
}

module.exports = { atomically, rehearse, inTransaction, afterCommit, runAfterCommit, evenIfUndone, runUndone, dropAfterCommit, DEPTH };
