/**
 * supplier_invoice.reversed → its payment request is withdrawn (BIL-09).
 *
 * Nobody owes a bill that was taken back, and its request went on waiting for
 * approval, now that every bill has one. One that paid nothing is refused with
 * the reason the bill was taken back; what is left of one paid in part is
 * closed, and what it paid stays as it was recorded.
 *
 * IDEMPOTENT: a request already refused, closed or paid in full is left alone.
 */
"use strict";

const { atomically } = require("../../shared/db/tx");
const { billOf, actorOf } = require("./supplier-invoice-event");

module.exports = {
  eventKey: "supplier_invoice.reversed",
  handlerKey: "supplier_invoice.reversed:payment-request",
  feature: null,
  async run(client, event) {
    const bill = await billOf(client, event);
    if (!bill) return { skipped: "not found" };
    if (bill.status !== "REVERSED") return { skipped: "not reversed" };
    if (!bill.ever_asked) return { skipped: "never asked for" };
    const actor = await actorOf(client, event);
    const cashRequest = require("../../modules/costing/cash_request/cash_request.service");
    const why = String(bill.reversal_reason || "").trim();
    const seen = await atomically(client, () => cashRequest.withdrawForSource(client, {
      sourceKind: "SUPPLIER_INVOICE", sourceId: bill.supplier_invoice_id, closePaid: true, actor,
      reason: `Supplier invoice ${bill.number || ""} was reversed${why ? `: ${why}` : ""}`.replace("  ", " "),
    }));
    return { withdrawn: true, requests: seen };
  },
};
