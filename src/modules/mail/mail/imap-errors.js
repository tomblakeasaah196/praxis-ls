"use strict";

/**
 * Every imapflow client this server builds listens for its `error` event.
 *
 * ── THE DEFECT THIS EXISTS FOR ──────────────────────────────────────────────
 *
 * imapflow is an EventEmitter, and an EventEmitter that emits `error` with no
 * listener THROWS. imapflow reports anything that goes wrong after `connect()`
 * has settled that way: the mail server hanging up while the session is still
 * starting, a read that times out, a socket left silent too long. No client
 * here had a listener, so each of those ordinary network events became, in the
 * worker:
 *
 *   - an `uncaughtException` when it came from a socket or timer callback
 *     ("Socket timeout", "read ETIMEDOUT"), filed as FATAL;
 *   - an `unhandledRejection` when it came from inside a promise callback
 *     ("Connection not available", "Already logged out").
 *
 * On 3 Dec 2026 that was four fault groups and about 1,240 rows in the Faults
 * screen for one tenant, none of them a crash of anything: the sync that owned
 * the connection had already finished or failed on its own and recorded why on
 * the mailbox, and the next scheduled check reconnected. Reproduced against a
 * local server that hangs up during CAPABILITY: "Already logged out" arrives as
 * an unhandled rejection without a listener and as this event with one.
 *
 * ── WHY IT LOGS, AND WHAT IT SAYS ──────────────────────────────────────────
 *
 * The listener is not there to make the error disappear. It says what happened
 * in the words the mailbox screen uses, so a refused sign-in reads as a refused
 * sign-in and a host that did not answer reads as that. What the OWNER of the
 * mailbox sees is unchanged: the operation that was using the connection fails
 * and records its reason on the mailbox, and three failed checks in a row turn
 * the mailbox to failing (mailbox.repo `bumpFailure`).
 */

const { logger } = require("../../../config/logger");
const { describeImapFailure } = require("./smtp-error.map");

/**
 * Attach the listener. Returns the client, so it can wrap a constructor call.
 *
 * @param {import("events").EventEmitter} imap an ImapFlow client
 * @param {{ source: string, mailbox?: string|null, connectionId?: string|null,
 *           host?: string|null, port?: number|null }} where
 */
function watchImapErrors(imap, where = {}) {
  if (!imap || typeof imap.on !== "function") return imap;
  imap.on("error", (err) => {
    try {
      // No host on purpose: describeImapFailure's "could not reach <host>" is
      // about a connection that never opened, and this one had. A late
      // ETIMEDOUT is the line going quiet, not the server being unreachable.
      const described = describeImapFailure(err, null);
      logger.warn(
        {
          source: where.source || "imap",
          mailbox: where.mailbox || null,
          connection: where.connectionId || null,
          host: where.host || null,
          code: described.code || (err && err.code) || null,
        },
        `[mail] connection to the mail server ended: ${described.message || "no reason given"}`,
      );
    } catch {
      /* @silent:teardown the listener's only job is to exist; a logger that
         itself throws here must not turn this back into an uncaught error */
    }
  });
  return imap;
}

module.exports = { watchImapErrors };
