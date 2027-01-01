/**
 * transit_order.signed → whoever sent it, the officer in charge of the file and
 * the client's salesperson are told, when the client signed online (SIG-25).
 *
 * Nobody was: the order went to Signed by itself, and the person waiting to
 * record the declaration found out by looking. A paper signed by hand is
 * recorded by somebody here, who knows. One alert per signing request, however
 * often the event is handed over (`dedupeKey`).
 */
"use strict";

module.exports = {
  eventKey: "transit_order.signed",
  handlerKey: "transit_order.signed:tell-sender",
  feature: null,
  async run(client, event) {
    const { online, signature_request_id: requestId, closed_by: closedBy = null } = event.payload || {};
    const [, id] = String(event.entity_ref || "").split(":");
    if (!online || !requestId || !id) return { skipped: "recorded by hand" };
    return require("../../modules/operations/transit_order/transit_order.service").clientSigned(client, { id, requestId, closedBy });
  },
};
