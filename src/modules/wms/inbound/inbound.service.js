"use strict";
const { makeService } = require("../../../shared/crud/resource");
const { emitEvent, audit } = require("../../../shared/events/emit");
const { AppError } = require("../../../utils/errors");
const { atomically } = require("../../../shared/db/tx");
const recordNumber = require("../../../services/documents/record-number");
const factPapers = require("../../vault/document_signature/fact-papers");
const repo = require("./inbound.repo");
const events = require("./inbound.events");

// Goods-received QA gate. A GRN opens on HOLD; QA either PASSES (with a putaway
// location) or REJECTS. Once decided it is terminal.
const base = makeService({ repo, moduleKey: events.MODULE, entity: "inbound", events });

/**
 * The warehouse receipt's own series. Procurement's goods received notes are
 * numbered under MOD-33, and one of them can send its goods here.
 */
const SERIES = "MOD-33-WH";
const PAPER = "GRN";
const nextNumber = (client, dossierId) => recordNumber.take(client, { moduleKey: SERIES, dossierId });

module.exports = {
  ...base,
  // The check decides it: the paper then waits for its approver (SIG-08).
  ...factPapers.changes(PAPER, base),
  /** As its page shows it: every id by its name. */
  read: (client, id) => repo.read(client, id),
  nextNumber,
  // Header + optional received-lines. `lines` isn't a grn_inbound column, so it's
  // split off before the header insert, then written to grn_line.
  create: (client, { data, actor }) => atomically(client, async () => {
    const { lines, ...header } = data || {};
    const row = await base.create(client, { data: { ...header, doc_number: await nextNumber(client, header.dossier_id) }, actor });
    for (const l of lines || []) {
      if (!l || !l.inventory_item_id) continue;
      await repo.insertLine(client, { grn_inbound_id: row.grn_inbound_id, inventory_item_id: l.inventory_item_id, item: l.item || null, ordered: Number(l.ordered) || 0, received: Number(l.received) || 0, condition: l.condition || null });
    }
    // Received and checked in one go.
    await factPapers.ask(client, { docType: PAPER, id: row.grn_inbound_id, actor });
    return row;
  }),
  setQa: (client, { id, qa_status, putaway_location, actor }) => atomically(client, async () => {
    const before = await repo.findById(client, id);
    if (!before) return null;
    if (before.qa_status && before.qa_status !== "HOLD") {
      throw new AppError("INVALID_TRANSITION", `GRN already ${before.qa_status}`, 422);
    }
    const patch = { qa_status };
    if (qa_status === "PASSED" && putaway_location) patch.putaway_location = putaway_location;
    const row = await repo.update(client, id, patch);
    const entityRef = `inbound:${id}`;
    await emitEvent(client, { eventTypeKey: events.QA_CHANGED, moduleKey: events.MODULE, entityRef, actorUserId: actor.user_id });
    await audit(client, { actorUserId: actor.user_id, action: events.QA_CHANGED, moduleKey: events.MODULE, entityRef, before, after: row });
    await factPapers.ask(client, { docType: PAPER, id, actor });
    return row;
  }),
};
