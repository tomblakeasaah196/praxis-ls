/**
 * A job run in this process because the queue would not take it (Redis down).
 *
 * The worker names the system before every job (workers.js), so that work done
 * for everybody reaches everybody. Run from a request instead, the same job
 * would read as whoever pressed the button, and with the company wall on
 * (ACC-09) it would pass over the other company's people without a word. So it
 * says here what the worker says there.
 */
"use strict";

const requestContext = require("../config/request-context");
const { SYSTEM } = require("../shared/db/viewer");

/** `handler({ data })` as the worker would run it. */
const runHere = (handler, data) =>
  requestContext.run({ ...requestContext.get(), viewer: SYSTEM }, async () => handler({ data }));

module.exports = { runHere };
