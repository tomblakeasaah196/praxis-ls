/**
 * One credit note as its own page shows it (APP-51): the note and its lines, why
 * it came back when its approver refused it, and the payment request that gives
 * its money back to the client.
 */
"use strict";
const service = require("./credit_note.service");
const events = require("./credit_note.events");
const executor = require("../../../services/workflow/executor");
const { refusalOf } = require("../../../services/workflow/refusal");

// Read when used: the payment requests load the papers.
const requests = () => require("../../costing/cash_request/cash_request.repo");

/**
 * `needs_approval` says of a draft whether it is sent to an approver, or posted
 * by whoever may approve invoices. The window that does it counts its VAT, and
 * has the last word.
 */
async function get(client, id) {
  const note = await service.get(client, id);
  if (!note) return null;
  const draft = note.status === "DRAFT";
  return {
    ...note,
    refusal: draft ? await refusalOf(client, "credit_note:" + id) : null,
    needs_approval: draft ? (await executor.chainDecides(client, events.SUBMITTED))(Number(note.lines_ht) || 0) : null,
    refund_requests: draft ? [] : await requests().requestsForSource(client, "CLIENT_REFUND", id),
  };
}

module.exports = { get };
