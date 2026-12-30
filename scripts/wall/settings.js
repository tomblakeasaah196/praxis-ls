/**
 * The names the company wall is known by, and where this check runs.
 *
 * The wall itself is built elsewhere. Everything this check has to know about
 * it is on this page, so a renamed switch or setting is one edit here.
 */
"use strict";

const env = process.env;

/** The feature key of the one switch per organisation. */
const SWITCH = env.WALL_SWITCH || "company_wall";

/** The organisation every other database of this check is copied from. */
const BASE_SLUG = env.WALL_BASE_SLUG || "wallcheck";

/** Answers slower than this are reported: a wall that makes the app crawl is a fault too. */
const SLOW_MS = Number(env.WALL_SLOW_MS || 3000);

/** Requests in flight at once. The laptop this was written on crashes under load, so it stays small. */
const AT_ONCE = Number(env.WALL_AT_ONCE || 4);

module.exports = { SWITCH, BASE_SLUG, SLOW_MS, AT_ONCE };
