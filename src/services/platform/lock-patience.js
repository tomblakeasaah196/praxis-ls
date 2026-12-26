/**
 * How an update waits for a table somebody else is using: briefly, then it
 * lets go of everything and tries again.
 *
 * WHY (26/12/2026, 20:01 to 20:19)
 *
 *   A deploy stood still for 18 minutes. The backup's own session had read
 *   every table of a company (a shared lock, held until its dump ends). The
 *   update asked for one table alone and waited for that session. The backup's
 *   pg_dump then asked for the same table and waited behind the update. Three
 *   sessions in a circle, but one link of it, "the session waits for its
 *   pg_dump", is outside Postgres, so its deadlock detector saw nothing and
 *   nobody had a time limit.
 *
 *   While an update waits for a table alone, every reader who arrives after it
 *   queues behind it. So the wait itself must be short, whatever happens next.
 *
 * WHAT HAPPENS NOW
 *
 *   Each try is one transaction with a lock_timeout of a few seconds. A try
 *   that times out is rolled back whole, which releases every lock it took;
 *   people and the backup carry on during the pause; then the same work is
 *   tried again. `leftMs` is how long the whole run may spend like this. It is
 *   shared by every file and database of one run, so a deploy (30 minutes at
 *   most) is never spent waiting, and it must stay longer than one round of
 *   backups (6 minutes in December 2026).
 *
 * The backup has its own half of this in backup-set.service.js.
 */
"use strict";

const { logger } = require("../../config/logger");

/** Longest wait for one lock, and so the longest anyone queues behind it. */
const LOCK_MS = 3_000;
/** Between two tries nothing is held and nobody waits. */
const PAUSE_MS = 10_000;
/** What one run may spend on tries that failed, and on the pauses. */
const TOTAL_MS = 12 * 60_000;

/** lock_not_available (the time limit) and deadlock_detected. */
const BUSY = new Set(["55P03", "40P01"]);
const isBusy = (err) => Boolean(err && BUSY.has(err.code));

function lockPatience({ lockMs = LOCK_MS, pauseMs = PAUSE_MS, totalMs = TOTAL_MS } = {}) {
  return { lockMs, pauseMs, totalMs, leftMs: totalMs };
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * The sessions with a transaction open for more than a second, by name:
 * what somebody has to look at when an update cannot get through. Never the
 * query, which can carry a client's data.
 */
async function openTransactions(cli) {
  try {
    const { rows } = await cli.query(
      `SELECT coalesce(nullif(application_name, ''), usename::text, 'unnamed') AS name,
              to_char(xact_start AT TIME ZONE 'UTC', 'HH24:MI') AS since
         FROM pg_stat_activity
        WHERE datname = current_database() AND pid <> pg_backend_pid()
          AND xact_start < now() - interval '1 second'
        ORDER BY xact_start LIMIT 5`,
    );
    return rows.map((r) => `${r.name} since ${r.since} UTC`);
  } catch (err) {
    logger.warn({ err: err.message }, "could not list the open transactions");
    return [];
  }
}

/**
 * Run `work` in a transaction of its own on `cli`, giving way as above.
 * `work` must be safe to run again after a ROLLBACK, so it may change nothing
 * outside this transaction.
 */
async function inPatientTransaction(cli, work, { patience = lockPatience(), what = "this change" } = {}) {
  for (let tries = 1; ; tries += 1) {
    const started = Date.now();
    try {
      await cli.query("BEGIN");
      await cli.query(`SET LOCAL lock_timeout = ${Math.max(1, Math.round(patience.lockMs))}`);
      const out = await work();
      await cli.query("COMMIT");
      return out;
    } catch (err) {
      // A failed ROLLBACK must never mask the error that caused it.
      try {
        await cli.query("ROLLBACK");
      } catch {
        /* @silent:teardown — connection already gone; the original error is the useful one */
      }
      if (!isBusy(err)) throw err;

      const open = await openTransactions(cli);
      patience.leftMs -= Date.now() - started + patience.pauseMs;
      if (patience.leftMs <= 0) {
        const minutes = Math.max(1, Math.round(patience.totalMs / 60_000));
        const stopped = new Error(
          `${what} needs a table for itself and another session kept it busy for ${minutes} minute(s), ` +
            `${tries} tries. Nothing of it was applied. ` +
            (open.length ? `Open transactions: ${open.join(", ")}. ` : "") +
            `Run the update again once they have ended. (${err.message})`,
        );
        stopped.code = err.code;
        stopped.cause = err;
        throw stopped;
      }
      logger.warn({ what, tries, open }, "a table is busy: the update let go and tries again");
      await sleep(patience.pauseMs);
    }
  }
}

module.exports = { lockPatience, inPatientTransaction, isBusy, LOCK_MS, PAUSE_MS, TOTAL_MS };
