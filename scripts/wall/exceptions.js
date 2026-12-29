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

module.exports = { NOT_A_COLLEAGUE };
