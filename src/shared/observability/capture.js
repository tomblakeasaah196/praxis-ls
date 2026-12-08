/**
 * Report from a catch (audit of 08/12/2026, "Every other catch only logs").
 *
 * About 330 catches turned a failure into a log line, a FAILED row or an
 * `{error}` handed to someone else, and the Faults list never heard of it. The
 * owner's rule is that a failure needing a CODE fix is never unrecorded. These
 * two helpers are what a catch calls:
 *
 *   capture(err, meta)        report it, always (the catch already knows it is ours)
 *   captureIfOurs(err, meta)  report it only when the error is our code's, not
 *                             the outside world's: a mail server refusing a
 *                             sign-in, a remote host timing out and a recipient
 *                             bouncing are not code faults; a TypeError, a SQL
 *                             error or a 5xx AppError is.
 *
 * Both are fire-and-forget and never throw, like the reporter. The reporter is
 * required lazily: it loads the log scrubber, and modules that require this one
 * are loaded by tests that stub the logger (see #760).
 */

"use strict";

/** JavaScript's own runtime errors: always a bug in the code that threw. */
const RUNTIME = new Set(["TypeError", "ReferenceError", "RangeError", "SyntaxError", "EvalError", "URIError"]);

/** Postgres classes that are the database being unwell, not our query being wrong. */
const PG_INFRA = /^(08|53|57|58)/;

/**
 * Is this failure our code's?
 *
 * - a JavaScript runtime error (a null dereference, a bad call);
 * - a SQL error Postgres raised about OUR statement (a 5-character SQLSTATE
 *   with the server's `severity` field), other than a connection or resource
 *   class, which is infrastructure;
 * - an AppError we raised with a 5xx status.
 *
 * Anything else (a network code like ECONNRESET, an SMTP or IMAP reply, a
 * provider's HTTP error, an AppError 4xx) is the outside world or a refusal.
 */
function isCodeFault(err) {
  if (!err || typeof err !== "object") return false;
  if (RUNTIME.has(err.name)) return true;
  const code = typeof err.code === "string" ? err.code : "";
  if (/^[0-9A-Z]{5}$/.test(code) && (err.severity || err.routine)) return !PG_INFRA.test(code);
  const status = Number(err.status || err.statusCode);
  if (err.name === "AppError" && Number.isInteger(status)) return status >= 500 && code !== "SERVICE_PAUSED";
  return false;
}

function send(err, meta) {
  try {
    return require("./error-reporter").report(err, { origin: "server", severity: "error", ...meta });
  } catch {
    // @silent:teardown — the reporter breaking must not break the catch that called it.
    return Promise.resolve({ reported: false });
  }
}

/** Report a failure a catch already knows is a fault. */
function capture(err, meta = {}) {
  return send(err, meta);
}

/** Report a failure only when it is our code's (see isCodeFault). */
function captureIfOurs(err, meta = {}) {
  if (!isCodeFault(err)) return Promise.resolve({ reported: false, reason: "not_ours" });
  return send(err, meta);
}

module.exports = { capture, captureIfOurs, isCodeFault };
