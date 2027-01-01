/**
 * supplier_invoice.posted → the file's costs, one per line of the bill (Plan A, Phase 1).
 *
 * A posted supplier invoice ALREADY wrote its GL journal entry (Dr expense/VAT,
 * Cr supplier) and stored `entry_id` + `dossier_id`. The dossier's actual cost is
 * read from `cost_entry`, which procurement doesn't populate, so this reflects
 * the bill there, LINKED to the existing GL entry. It does NOT re-post to the
 * ledger (that would double-count).
 *
 * ONE COST PER LINE, WITH ITS CHARGE (INV-07). The whole bill used to be one cost
 * before VAT with no charge named, so a file's costs could not be matched charge
 * by charge, and a charge paid for the client weighed on the file without the
 * VAT the client pays back: 50,000 paid for the client and billed 59,625 showed
 * a margin of 9,625 on a file that had made nothing.
 *
 * What each line costs is what its entry says (KB §6.7): a charge of our own
 * before VAT, a charge paid for the client with its supplier's VAT.
 *
 * ON ITS BUDGET LINE (INV-61). A line of the bill that names a line of the
 * approved costing puts its cost there. While the file's reconciliation is with
 * Finance or settled nothing is put on it, so the cost waits in the list of what
 * nobody budgeted, as one with no budget line does.
 *
 * IDEMPOTENT on the GL entry_id. Untagged procurement (no dossier_id) is skipped:
 * nothing to attribute.
 */
"use strict";

const costRepo = require("../../modules/costing/cost_tracking/cost_tracking.repo");

function idFromRef(entityRef, prefix) {
  if (!entityRef || typeof entityRef !== "string") return null;
  return entityRef.startsWith(prefix + ":") ? entityRef.slice(prefix.length + 1) : null;
}

async function billLines(client, siId) {
  const { rows } = await client.query(
    "SELECT dictionary_item_id, costing_line_id FROM supplier_invoice_line WHERE supplier_invoice_id = $1 ORDER BY line_no, supplier_invoice_line_id",
    [siId],
  );
  return rows;
}

/** One cost per line of the bill, in its order: each goes on the budget line its line names. */
async function placeOnBudget(client, { dossierId, costs, lines }) {
  if (costs.length !== lines.length) return 0;
  const { mapUnaccounted } = require("../../modules/costing/dossier_reconciliation/dossier_reconciliation.service");
  let placed = 0;
  for (const [i, { costing_line_id: costingLineId, dictionary_item_id: charge }] of lines.entries()) {
    if (!costingLineId || charge !== costs[i].dictionary_item_id) continue;
    try {
      await mapUnaccounted(client, { dossierId, costEntryId: costs[i].cost_entry_id, costingLineId });
      placed += 1;
    } catch (err) {
      // With Finance, or its costing revised since: the cost stays in the list for a person to place.
      if (!["BAD_STATE", "NOT_FOUND"].includes(err.code)) throw err;
    }
  }
  return placed;
}

module.exports = {
  eventKey: "supplier_invoice.posted",
  handlerKey: "supplier_invoice.posted:cost-entry",
  feature: null,
  async run(client, event) {
    const siId = idFromRef(event.entity_ref, "supplier_invoice");
    if (!siId) return { skipped: "no supplier_invoice ref" };

    const { rows } = await client.query(
      "SELECT dossier_id, entry_id, status FROM supplier_invoice WHERE supplier_invoice_id = $1",
      [siId],
    );
    const si = rows[0];
    if (!si) return { skipped: "not found" };
    if (!si.dossier_id) return { skipped: "not tagged to a dossier" };
    if (!si.entry_id) return { skipped: "not posted (no GL entry)" };
    // Taken back before this ran: its costs would have nothing to take them back.
    if (si.status === "REVERSED") return { skipped: "reversed since" };

    // Idempotency: a cost_entry already linked to this GL entry?
    const exists = await client.query("SELECT 1 FROM cost_entry WHERE entry_id = $1 LIMIT 1", [si.entry_id]);
    if (exists.rows.length) return { skipped: "cost_entry already linked" };

    const costs = await costRepo.insertBillCosts(client, { entryId: si.entry_id, billRef: event.entity_ref });
    if (!costs.length) return { skipped: "no line on the file" };
    const placed = await placeOnBudget(client, { dossierId: si.dossier_id, costs, lines: await billLines(client, siId) });
    return { created: true, costs: costs.length, placed };
  },
};
