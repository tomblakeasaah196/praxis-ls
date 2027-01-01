"use strict";
const { rounding } = require("@praxis/shared");
const { makeService } = require("../../../shared/crud/resource");
const { emitEvent, audit } = require("../../../shared/events/emit");
const { AppError } = require("../../../utils/errors");
const { atomically } = require("../../../shared/db/tx");
const { companyToday } = require("../../../services/documents/numbering.service");
const recordNumber = require("../../../services/documents/record-number");
const factPapers = require("../../vault/document_signature/fact-papers");
const { decimalsOf } = require("../../../shared/finance/currency-decimals");
const repo = require("./work_order.repo");
const events = require("./work_order.events");

// Maintenance work-order lifecycle. Ledger posting (entry_id → COA) is deferred
// until Phase 1 journal posting lands; status transitions only for now.
const TRANSITIONS = {
  OPEN: ["IN_PROGRESS", "CANCELLED"],
  IN_PROGRESS: ["DONE", "CANCELLED"],
  DONE: [],
  CANCELLED: [],
};

const PAPER = "WORK_ORDER";
const base = makeService({ repo, moduleKey: events.MODULE, entity: "work_order", events });

module.exports = {
  ...base,
  // Done, its order waits for whoever approves it (SIG-08).
  ...factPapers.changes(PAPER, base),
  /** As its page shows it: every id by its name. */
  read: (client, id) => repo.read(client, id),

  /** With its number, taken for the company of its file or its vehicle (SIG-08). */
  create: (client, { data, actor }) => atomically(client, async () => base.create(client, {
    data: { ...data, doc_number: await recordNumber.take(client, { moduleKey: events.MODULE, dossierId: data.dossier_id, vehicleId: data.vehicle_id }) },
    actor,
  })),

  setStatus: (client, { id, status, actor }) => atomically(client, async () => {
    const before = await repo.findById(client, id);
    if (!before) return null;
    const allowed = TRANSITIONS[before.status] || [];
    if (!allowed.includes(status)) {
      throw new AppError("INVALID_TRANSITION", `Cannot move work order ${before.status} → ${status}`, 422);
    }
    const patch = { status };
    if (status === "DONE") patch.closed_on = await companyToday(client);
    const row = await repo.update(client, id, patch);
    const entityRef = `work_order:${id}`;
    await emitEvent(client, { eventTypeKey: events.STATUS_CHANGED, moduleKey: events.MODULE, entityRef, actorUserId: actor.user_id });
    await audit(client, { actorUserId: actor.user_id, action: events.STATUS_CHANGED, moduleKey: events.MODULE, entityRef, before, after: row });
    await factPapers.ask(client, { docType: PAPER, id, actor });
    return row;
  }),

  listParts: (client, { id }) => repo.listParts(client, id),

  // Add a part line and roll the work-order cost up to the sum of its parts, so
  // the maintenance cost stays a true reflection of consumed labour/spares. Each
  // part counts for what the printed order shows beside it: whole francs.
  async addPart(client, { id, data, actor }) {
    const wo = await repo.findById(client, id);
    if (!wo) return null;
    if (wo.status === "DONE" || wo.status === "CANCELLED") {
      throw new AppError("INVALID_STATE", `Cannot add parts to a ${wo.status} work order`, 422);
    }
    await repo.addPart(client, { work_order_id: id, ...data });
    const parts = await repo.listParts(client, id);
    const cost = rounding.sumOf(parts.map((p) => Number(p.qty) * Number(p.unit_cost)), await decimalsOf(client, "XAF"));
    const row = await repo.update(client, id, { cost });
    const entityRef = `work_order:${id}`;
    await audit(client, { actorUserId: actor.user_id, action: "part_added", moduleKey: events.MODULE, entityRef, before: wo, after: row });
    return { ...row, parts };
  },
};
