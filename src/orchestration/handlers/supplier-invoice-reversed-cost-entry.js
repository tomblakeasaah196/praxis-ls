/**
 * supplier_invoice.reversed → the bill's costs come off the file again.
 *
 * Posting the bill put one cost per line on its file (the handler beside this
 * one). Reversing it wrote the reversing journal entry and nothing else, so the
 * file went on carrying a cost nobody owed any more, and its margin with it.
 *
 * Each cost is taken back by a credit on the same charge and the same budget
 * line, linked to the reversing entry (shared/finance/cost-entry-sql). Nothing
 * is deleted: the file keeps the trace of both.
 *
 * IDEMPOTENT on cost_entry.source_ref = 'cost_entry:<id>:reversal'.
 */
"use strict";

const costRepo = require("../../modules/costing/cost_tracking/cost_tracking.repo");

const PREFIX = "supplier_invoice:";

module.exports = {
  eventKey: "supplier_invoice.reversed",
  handlerKey: "supplier_invoice.reversed:cost-entry",
  feature: null,
  async run(client, event) {
    const ref = typeof event.entity_ref === "string" ? event.entity_ref : "";
    if (!ref.startsWith(PREFIX)) return { skipped: "no supplier_invoice ref" };

    const { rows } = await client.query(
      "SELECT entry_id, status FROM supplier_invoice WHERE supplier_invoice_id = $1",
      [ref.slice(PREFIX.length)],
    );
    const si = rows[0];
    if (!si) return { skipped: "not found" };
    if (si.status !== "REVERSED" || !si.entry_id) return { skipped: "not reversed" };

    const back = await costRepo.reverseBillCosts(client, { entryId: si.entry_id });
    if (!back.length) return { skipped: "no cost to take back" };
    return { created: true, costs: back.length };
  },
};
