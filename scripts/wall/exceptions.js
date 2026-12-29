/**
 * What this check does not hold against the wall, with the reason. Every line
 * is counted and printed in the report. Keep it short: a line here is a place
 * nobody looks at any more.
 */
"use strict";

/** The reader of these is not a colleague: a client, a visitor, a candidate. */
const NOT_A_COLLEAGUE = [
  { path: /^\/api\/tenant\/portal\/(client|auditor|me|auth)\b/, why: "read by a client or an auditor in the portal, with their own sign-in" },
  { path: /^\/api\/tenant\/(public|careers|v)\//, why: "public page, read without any sign-in" },
];

/** Changes the check does not make while it reads: they end the reader's own session, or reach outside. */
const NOT_WRITTEN = [
  { path: /^\/api\/tenant\/(portal|public|careers|v)\//, why: "used by a client or a visitor, not by a colleague" },
  { path: /^\/api\/tenant\/auth\//, why: "signing in and out, tried by name in the break-in part" },
  { path: /^\/api\/tenant\/sessions(\/|$)/, why: "ends the sessions the check reads with, tried by name in the break-in part" },
  { path: /^\/api\/tenant\/users\/:id\/(password|2fa)/, why: "locks the check's own readers out, tried by name in the break-in part" },
  { path: /^\/api\/tenant\/ai\/(ask|transcribe|speech)/, why: "asks a model; Praxis AI has its own part" },
];

/** Background jobs the check leaves alone. */
const JOBS_NOT_RUN = [
  { name: /^(sandbox-wipe|purge-sweep|backup-run|backup|health-collect|monitoring|platform-|standby|error-maintenance|turn-secret-sync|help-index|help-video-purge|reference-learn|comms-call-canary)/, why: "looks after the server or wipes TEST; writes to nobody of a company" },
];

module.exports = { NOT_A_COLLEAGUE, NOT_WRITTEN, JOBS_NOT_RUN };
