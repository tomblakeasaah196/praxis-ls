"use strict";

/**
 * Run an optional step so that its failure costs the caller nothing.
 *
 * TWO PLACES THIS RUNS, AND THEY NEED DIFFERENT THINGS.
 *
 * Inside a request's transaction (a clock-in refreshing the person's day) a
 * failed query poisons every query after it, so the step runs inside a
 * SAVEPOINT and only that step is rolled back.
 *
 * Outside a transaction (the clock's own read, `GET /attendance/me`, runs on a
 * plain connection) there is nothing to poison and `SAVEPOINT` itself is
 * refused: "SAVEPOINT can only be used in transaction blocks" (SQLSTATE 25P01).
 * The first version issued it unconditionally, so on production the reminder
 * read failed on every call, was logged, and the in-app window never drew.
 *
 * So the savepoint is tried and, when Postgres says there is no transaction,
 * the step simply runs bare. Asking the server is the only honest test: the
 * pool client does not expose its transaction state, and a flag the caller
 * passes would be one more thing to get wrong.
 *
 * Rethrows after the rollback: the caller decides what to log.
 */
const NO_TRANSACTION = "25P01";

async function bestEffort(client, name, fn) {
  try {
    await client.query(`SAVEPOINT ${name}`);
  } catch (err) {
    if (err && err.code === NO_TRANSACTION) return fn();
    throw err;
  }
  try {
    const out = await fn();
    await client.query(`RELEASE SAVEPOINT ${name}`);
    return out;
  } catch (err) {
    await client.query(`ROLLBACK TO SAVEPOINT ${name}`);
    throw err;
  }
}

module.exports = { bestEffort, NO_TRANSACTION };
