/**
 * document_signature.declined → whoever sent the paper is told the client said
 * no, and why (owner decision, 26/12/2026: "Today the order does not change and
 * nobody is told").
 *
 * One line per kind of paper that has somebody to tell. IDEMPOTENT: the paper
 * looks for its own event before it tells anybody.
 */
"use strict";

const TELL = {
  transit_order: (client, args) => require("../../modules/operations/transit_order/transit_order.service").clientRefused(client, args),
  delivery_note: (client, args) => require("../../modules/operations/delivery_note/delivery_note.service").clientRefused(client, args),
};

module.exports = {
  eventKey: "document_signature.declined",
  handlerKey: "document_signature.declined:tell-sender",
  feature: null,
  async run(client, event) {
    const [prefix, id] = String(event.entity_ref || "").split(":");
    const { request_id: requestId, reason = null } = event.payload || {};
    if (!Object.hasOwn(TELL, prefix) || !id || !requestId) return { skipped: "nobody to tell for this paper" };
    return TELL[prefix](client, { id, requestId, reason });
  },
};
