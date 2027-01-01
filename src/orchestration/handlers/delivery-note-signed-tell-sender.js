/**
 * delivery_note.delivered → whoever sent the note, the officer in charge of the
 * file and the client's salesperson are told, when the client signed for the
 * goods online (SIG-25). One confirmed by hand is recorded by somebody here, who
 * knows. One alert per signing request, however often the event is handed over
 * (`dedupeKey`).
 */
"use strict";

module.exports = {
  eventKey: "delivery_note.delivered",
  handlerKey: "delivery_note.delivered:tell-sender",
  feature: null,
  async run(client, event) {
    const { online, signature_request_id: requestId, closed_by: closedBy = null } = event.payload || {};
    const [, id] = String(event.entity_ref || "").split(":");
    if (!online || !requestId || !id) return { skipped: "recorded by hand" };
    return require("../../modules/operations/delivery_note/delivery_note.service").clientSigned(client, { id, requestId, closedBy });
  },
};
