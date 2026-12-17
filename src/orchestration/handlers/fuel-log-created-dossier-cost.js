/**
 * fuel_log.created → dossier fuel cost (Plan A, Phase 2, KB §8.7).
 *
 * A fuel fill does NOT post to the ledger. When it's tagged to a dossier, this
 * records the actual cost on the file through cost_tracking.recordCost, which
 * since 15530 writes the analytic `cost_entry` only: the money for the fuel
 * leaves through a payment request (BUILD_CONVENTIONS §1.1), which is where it
 * is posted. It used to credit the bank from here, with no request at all.
 *
 * IDEMPOTENT via the cost entry's `source_ref` (`fuel_log:<id>`), and via the
 * journal for fills recorded before 15530, which posted under the same ref.
 */
"use strict";

const costTracking = require("../../modules/costing/cost_tracking/cost_tracking.service");

function idFromRef(entityRef, prefix) {
  if (!entityRef || typeof entityRef !== "string") return null;
  return entityRef.startsWith(prefix + ":") ? entityRef.slice(prefix.length + 1) : null;
}

module.exports = {
  eventKey: "fuel_log.created",
  handlerKey: "fuel_log.created:dossier-cost",
  feature: null,
  async run(client, event) {
    const payload = event.payload || {};
    const dossierId = payload.dossier_id || null;
    const cost = Number(payload.cost || 0);
    const fuelLogId = idFromRef(event.entity_ref, "fuel_log");
    if (!dossierId || !(cost > 0)) return { skipped: "no dossier or cost" };

    const d = await client.query("SELECT entity_id FROM dossier WHERE dossier_id = $1", [dossierId]);
    const entityId = d.rows[0] && d.rows[0].entity_id;
    if (!entityId) return { skipped: "dossier has no entity" };

    const sourceDocRef = "fuel_log:" + fuelLogId;
    const exists = await client.query(
      "SELECT 1 FROM cost_entry WHERE source_ref = $1 UNION ALL SELECT 1 FROM journal_entry WHERE source_doc_ref = $1 LIMIT 1",
      [sourceDocRef],
    );
    if (exists.rows.length) return { skipped: "already recorded" };

    const res = await costTracking.recordCost(client, {
      dossierId,
      amount: cost,
      entityId,
      entryDate: new Date().toISOString().slice(0, 10),
      sourceDocRef,
      category: "fuel",
      actor: { user_id: null },
    });
    return { created: true, cost_entry_id: res.cost_entry.cost_entry_id };
  },
};
