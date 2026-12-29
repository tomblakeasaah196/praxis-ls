/**
 * A record that prepares its own payment request the moment it is approved
 * (BIL-09): a supplier's invoice once it is in the books, a payroll once it is
 * validated.
 *
 * The request is the one the Request Payment button raises, and it waits for
 * approval like that one: nothing here approves or pays it.
 *
 * IN THE NAME OF WHOEVER PREPARED THE RECORD, not of whoever approved it. The
 * person who asks for money never decides it (executor.assertNotMaker), so a
 * request in the approver's name would keep them from approving its payment,
 * which in a small company leaves nobody. Who approved is on the audit line.
 */
"use strict";

const repo = require("./cash_request.repo");
const events = require("./cash_request.events");
const { audit } = require("../../../shared/events/emit");
const { acrossTheWall } = require("../../../shared/db/viewer");

/** Who sent the record for approval, else who first entered it (`enteredAs`, its audit action). */
const whoPrepared = acrossTheWall(async (client, entityRef, enteredAs) => {
  const { rows } = await client.query(
    `SELECT COALESCE(
              (SELECT requested_by FROM approval_task
                WHERE entity_ref = $1 AND requested_by IS NOT NULL ORDER BY created_at DESC LIMIT 1),
              (SELECT actor_user_id FROM immutable_ledger
                WHERE entity_ref = $1 AND action = $2 AND actor_user_id IS NOT NULL ORDER BY ledger_id LIMIT 1)) AS who`,
    [entityRef, enteredAs],
  );
  return rows[0] ? rows[0].who : null;
});

/**
 * Raise the request for what the source still owes.
 *
 * Null when a live request asks for it already: one made by hand counts.
 * Throws like `requestPayment` when it cannot be raised.
 */
async function prepareRequest(client, { sourceKind, sourceId, entityRef, enteredAs, actor = {}, inTransaction = false }) {
  if ((await repo.requestsForSource(client, sourceKind, sourceId)).length) return null;
  // Reached through its module, as its other callers do: the service reads the sources, and they read their records.
  const cr = await require("./cash_request.service").requestPayment(client, {
    sourceKind, sourceId, actor, inTransaction,
    requestedBy: await whoPrepared(client, entityRef, enteredAs),
  });
  await audit(client, {
    actorUserId: actor.user_id || null, action: events.PREPARED, moduleKey: events.MODULE,
    entityRef: `cash_request:${cr.cash_request_id}`, after: { doc_number: cr.doc_number, amount: cr.amount, prepared_from: entityRef },
  });
  return { cash_request_id: cr.cash_request_id, doc_number: cr.doc_number, status: cr.status };
}

module.exports = { prepareRequest };
