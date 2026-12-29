/**
 * supplier_invoice.posted → the bill's payment request, waiting for approval
 * (BIL-09). Posting is what the last approval of a bill does, and what Post does
 * where no chain decides, so both prepare one.
 *
 * ONCE IN THE LIFE OF A BILL. A bill is posted once, and an event can be
 * delivered again: any request that ever asked for it means this has nothing to
 * do. One made by hand in the meantime counts, and one Finance refused is not
 * raised again by itself; Request Payment on the bill still raises another.
 *
 * What its purchase order already paid is taken first and never asked again
 * (cash_request.sources SUPPLIER_INVOICE), so a bill the order paid asks nothing.
 *
 * A request that cannot be raised (no numbering for payment requests, no rate
 * for a foreign currency) is a refusal in plain words that a retry would get
 * again: the bill keeps its Request Payment button, which says the same words.
 */
"use strict";

const { AppError } = require("../../utils/errors");
const { logger } = require("../../config/logger");
const { atomically } = require("../../shared/db/tx");
const { prepareRequest } = require("../../modules/costing/cash_request/cash_request.prepare");
const { billOf, actorOf } = require("./supplier-invoice-event");

module.exports = {
  eventKey: "supplier_invoice.posted",
  handlerKey: "supplier_invoice.posted:payment-request",
  feature: null,
  async run(client, event) {
    const bill = await billOf(client, event);
    if (!bill) return { skipped: "not found" };
    if (bill.status !== "POSTED_LOCKED") return { skipped: "nothing to pay" };
    if (bill.ever_asked) return { skipped: "asked already" };
    const actor = await actorOf(client, event);
    try {
      const made = await atomically(client, () => prepareRequest(client, {
        sourceKind: "SUPPLIER_INVOICE", sourceId: bill.supplier_invoice_id, entityRef: event.entity_ref,
        enteredAs: "supplier_invoice.created", actor, inTransaction: true,
      }));
      return made ? { created: true, ...made } : { skipped: "asked already" };
    } catch (err) {
      if (!(err instanceof AppError) || err.status >= 500) throw err;
      if (err.code !== "NOTHING_LEFT_TO_REQUEST") {
        logger.warn({ err, supplier_invoice_id: bill.supplier_invoice_id }, "supplier invoice posted, but its payment request could not be raised");
      }
      return { skipped: err.code };
    }
  },
};
