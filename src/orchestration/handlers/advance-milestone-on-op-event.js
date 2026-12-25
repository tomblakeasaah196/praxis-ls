/**
 * Operational document → advance the mapped milestone (Plan A, Phase 3).
 *
 * TWO SOURCES OF MAPPING, in priority order:
 *
 *  1. DECLARATIVE, on the stage itself — `milestone_instance.auto_advance_on_event`
 *     holds the event key that completes it, snapshotted from the template. This
 *     is the one the seeded chains use, so auto-advance works on a fresh tenant
 *     with nothing configured, and it survives a tenant renaming the stage
 *     because the trigger travels on the row rather than keying off the code.
 *
 *  2. The legacy tenant setting `operations.milestone_map` (event_type_key →
 *     stage `code`). Kept because tenants may already have configured it, and a
 *     setting somebody relies on should not stop working the day a better
 *     mechanism ships.
 *
 * ── A DELIVERY IS OVER WHEN IT IS ALL DELIVERED ────────────────────────────
 *
 * One file often goes out on several delivery notes, and the stage it closes is
 * one the client reads. So a delivery starts when the first note goes out, and
 * completes when the last of the goods is signed for: every container of the
 * file, or, for a file that moves packages, no note still to be delivered
 * (15755).
 *
 * ── A DECLARATION BELONGS TO ONE SIDE OF THE BORDER ────────────────────────
 *
 * Every service's "declaration lodged" stage waits for the transit order being
 * lodged (15757). A door to door file crosses two borders, so its order says
 * which: an export declaration never completes the import one.
 *
 * ── AN INVOICE IS ISSUED WHEN IT IS POSTED ─────────────────────────────────
 *
 * The final-invoice stage is named after `invoice.issued`, which is what its
 * approval chain starts on: the stage closed while somebody was still to
 * approve the invoice, and stayed closed when they refused it (INV-02). It is
 * the posting, once approved and numbered, that completes it now. The stages
 * keep the name they carry, in every tenant's chains and on every open file.
 *
 * SAFE + idempotent: no mapping → no-op; already-DONE → skip; a disallowed
 * transition (milestone.rules) is caught and skipped, and so is a file closed
 * meanwhile: its milestones no longer move (15758). Registered for the op-doc
 * events in handlers/index.js.
 */
"use strict";

const milestone = require("../../modules/operations/milestone/milestone.service");
const deliveryNotes = require("../../modules/operations/delivery_note/delivery_note.service");
const { getSetting } = require("../../shared/config/settings");

// event_type_key → { table, pk, refPrefix }. Whitelisted (table names are
// interpolated), never user input.
const SOURCES = {
  // `created` stays mapped for tenants whose configured `operations.milestone_map`
  // still points at it, but the seeded T1_LODGED stage now triggers on `lodged`
  // (migration 10693 re-points both the template and the live instances). Raising
  // a DRAFT order is not the milestone; lodging the declaration is.
  "transit_order.created": { table: "transit_order", pk: "transit_order_id", refPrefix: "transit_order" },
  "transit_order.lodged": { table: "transit_order", pk: "transit_order_id", refPrefix: "transit_order", directed: true },
  // `created` stays mapped for the same reason: the seeded delivery stages wait
  // for `delivered` (and a warehouse's Gate Out for `issued`) since 15755.
  "delivery_note.created": { table: "delivery_note", pk: "delivery_note_id", refPrefix: "delivery_note" },
  "delivery_note.issued": { table: "delivery_note", pk: "delivery_note_id", refPrefix: "delivery_note" },
  "delivery_note.delivered": { table: "delivery_note", pk: "delivery_note_id", refPrefix: "delivery_note" },
  "invoice.posted": { table: "invoice", pk: "invoice_id", refPrefix: "invoice" },
};

/** The event a stage is named after, where another one is the proof of it. */
const NAMED_AFTER = { "invoice.posted": "invoice.issued" };

/** An event that shows the work of another event's stage has begun. */
const STARTS = { "delivery_note.issued": "delivery_note.delivered" };

/** The stages an import, or an export, declaration is not about. */
const OTHER_SIDE = { IMPORT: /^EXPORT_/, EXPORT: /^IMPORT_/ };

/** Events whose stage is complete only once this answers yes about the file. */
const COMPLETE_WHEN = {
  "delivery_note.delivered": (client, dossierId) => deliveryNotes.allDelivered(client, { dossierId }),
};

function idFromRef(entityRef, prefix) {
  if (!entityRef || typeof entityRef !== "string") return null;
  return entityRef.startsWith(prefix + ":") ? entityRef.slice(prefix.length + 1) : null;
}

/** The file's stage that names this event as the one that completes it. */
async function declaredStage(client, dossierId, eventKey, direction = null) {
  const { rows } = await client.query(
    "SELECT milestone_instance_id, status, code FROM milestone_instance " +
      " WHERE dossier_id = $1 AND auto_advance_on_event = $2 ORDER BY stage_seq",
    [dossierId, eventKey],
  );
  const notAbout = OTHER_SIDE[direction];
  return rows.find((r) => !notAbout || !notAbout.test(r.code)) || null;
}

async function run(client, event) {
  const src = SOURCES[event.event_type_key];
  if (!src) return { skipped: "unmapped event" };

  const id = idFromRef(event.entity_ref, src.refPrefix);
  if (!id) return { skipped: "no source ref" };

  const srcRow = await client.query(`SELECT dossier_id${src.directed ? ", service_direction" : ""} FROM ${src.table} WHERE ${src.pk} = $1`, [id]);
  const { dossier_id: dossierId, service_direction: direction } = srcRow.rows[0] || {};
  if (!dossierId) return { skipped: "source not tagged to a dossier" };

  const actor = { user_id: null };
  const stageKey = NAMED_AFTER[event.event_type_key] || event.event_type_key;
  const start = async (inst) => {
    if (!inst || inst.status !== "PENDING") return null;
    await milestone.advance(client, { instanceId: inst.milestone_instance_id, to: "IN_PROGRESS", fromEvent: true, actor });
    return inst.code;
  };
  // What this event starts, beside what it completes.
  let started = null;
  if (STARTS[event.event_type_key]) {
    try {
      started = await start(await declaredStage(client, dossierId, STARTS[event.event_type_key]));
    } catch (err) {
      if (err && err.code === "LOCKED") return { skipped: "file closed" };
      throw err;
    }
  }
  const nothingMore = (skipped) => (started ? { started } : { skipped });

  // (1) the stage that declares this event as its own trigger.
  let inst = await declaredStage(client, dossierId, stageKey, direction);

  // (2) the legacy setting map, only when no stage declared itself.
  if (!inst) {
    const map = await getSetting(client, "operations", "milestone_map", null);
    if (!map || typeof map !== "object") return nothingMore("no declared trigger and no operations.milestone_map configured");
    const code = map[stageKey] || map[event.event_type_key];
    if (!code) return nothingMore("event not in milestone_map");
    const mapped = await client.query(
      "SELECT milestone_instance_id, status, code FROM milestone_instance WHERE dossier_id = $1 AND code = $2 LIMIT 1",
      [dossierId, code],
    );
    inst = mapped.rows[0];
    if (!inst) return nothingMore("no milestone '" + code + "' on dossier");
  }

  if (inst.status === "DONE") return nothingMore("already done");

  try {
    const finished = COMPLETE_WHEN[event.event_type_key];
    // PENDING cannot go straight to DONE (milestone.rules), and an op document
    // proves the work happened — so walk it through IN_PROGRESS rather than
    // skipping on a transition the document has already contradicted.
    const begun = await start(inst);
    if (finished && !(await finished(client, dossierId))) return begun ? { started: begun } : nothingMore("part of the file is still to be delivered");
    await milestone.advance(client, { instanceId: inst.milestone_instance_id, to: "DONE", fromEvent: true, actor });
    return { advanced: inst.code };
  } catch (err) {
    if (err && err.code === "BAD_TRANSITION") return { skipped: "transition not allowed from " + inst.status };
    if (err && err.code === "LOCKED") return { skipped: "file closed" };
    throw err;
  }
}

module.exports = { run, SOURCES };
