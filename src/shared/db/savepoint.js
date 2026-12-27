/**
 * Run one step so that its failure costs only that step.
 *
 * On a plain connection a failed statement is just an error: the next
 * statement runs. Inside a transaction it is not: Postgres refuses every
 * statement after it ("current transaction is aborted") until a rollback, so
 * one bad lookup would take down the lookups after it and the caller's own
 * work with them. A pooled tenant connection runs its work in a transaction
 * (`registry.withTenantConnection`, WS-S1), so the memory refresh meets both.
 * So does the shipment a paper keeps when it is issued: a file that cannot be
 * read must not stop its invoice from being posted.
 *
 * In a transaction the step runs behind a savepoint and a failure rolls back
 * to it. Outside one nothing is needed, and nothing is sent: a SAVEPOINT
 * outside a transaction is itself an error, logged by Postgres every time.
 *
 * `getTransactionStatus()` is node-postgres's own account of the connection
 * ("T" = in a transaction). A client without it (a test double) is treated as
 * plain, which is what a double is.
 */
"use strict";

const NAME = "praxis_step";

const inTransaction = (client) =>
  Boolean(client) && typeof client.getTransactionStatus === "function" && client.getTransactionStatus() === "T";

async function guarded(client, fn) {
  if (!inTransaction(client)) return fn();
  await client.query(`SAVEPOINT ${NAME}`);
  try {
    const out = await fn();
    await client.query(`RELEASE SAVEPOINT ${NAME}`);
    return out;
  } catch (err) {
    await client.query(`ROLLBACK TO SAVEPOINT ${NAME}`);
    throw err;
  }
}

module.exports = { guarded, inTransaction };
