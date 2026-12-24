/**
 * milestone.advanced → dossier.milestones_completed (Plan A, Phase 3).
 *
 * When advancing a milestone leaves NOTHING to do on the dossier's chain
 * (`leftToDo`: an optional stage, and the one closing completes, are not), emit a
 * `dossier.milestones_completed` domain event — a clean signal a UI badge or a
 * future "ready to complete" prompt can consume. We emit a signal (not a user
 * notification) because a dossier has no single owner to notify; recipients are
 * a UI/subscriber concern.
 *
 * IDEMPOTENT: emits once — skips if the signal already exists for the dossier.
 * A file that is already closed has nothing left to be ready for.
 */
"use strict";

const { emitEvent } = require("../../shared/events/emit");
const { leftToDo } = require("../../modules/operations/milestone/milestone.rules");

function idFromRef(entityRef, prefix) {
  if (!entityRef || typeof entityRef !== "string") return null;
  return entityRef.startsWith(prefix + ":") ? entityRef.slice(prefix.length + 1) : null;
}

module.exports = {
  eventKey: "milestone.advanced",
  handlerKey: "milestone.advanced:completed-signal",
  feature: null,
  async run(client, event) {
    const dossierId = idFromRef(event.entity_ref, "dossier");
    if (!dossierId) return { skipped: "no dossier ref" };

    const rows = (await client.query(
      "SELECT mi.status, mi.is_optional, mi.auto_advance_on_event, d.status AS file_status " +
        "  FROM milestone_instance mi JOIN dossier_visible d USING (dossier_id) WHERE mi.dossier_id = $1",
      [dossierId],
    )).rows;
    if (!rows.length) return { skipped: "no milestones" };
    if (["COMPLETED", "CANCELLED"].includes(rows[0].file_status)) return { skipped: "file closed" };
    if (leftToDo(rows).length) return { skipped: "not all done" };

    // Emit once.
    const already = await client.query(
      "SELECT 1 FROM event_log WHERE event_type_key = 'dossier.milestones_completed' AND entity_ref = $1 LIMIT 1",
      ["dossier:" + dossierId],
    );
    if (already.rows.length) return { skipped: "signal already emitted" };

    await emitEvent(client, {
      eventTypeKey: "dossier.milestones_completed",
      moduleKey: "MOD-29",
      entityRef: "dossier:" + dossierId,
      actorUserId: null,
    });
    return { signalled: true };
  },
};
