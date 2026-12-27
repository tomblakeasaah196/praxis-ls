/**
 * Delivery note (MOD-32) — proof of delivery on a dossier.
 *
 * The document the client signs at the gate. Numbered at ISSUE, captured to the
 * vault, and — unlike the legacy bordereau — able to record what was written in
 * the "Received By" box, which is the only thing that makes it evidence.
 *
 * A draft is sent for approval on its own chain before it is numbered (owner
 * decision, 23/12/2026): _shared/paper-approval.js, the same for the transit
 * order. Send to Client is _shared/paper-send.js. Every write runs through
 * `atomically`, never a raw BEGIN: the send issues a draft inside its own
 * transaction, and an approval and what it does to the note commit together.
 *
 * All SQL is in the repo; all lifecycle decisions are in the rules.
 */
"use strict";

const repo = require("./delivery_note.repo");
const rules = require("./delivery_note.rules");
const events = require("./delivery_note.events");
// Shared with the transit order — one mapping of "which dossier column feeds
// which document field", so the two cannot drift when a column is added.
const prefillShared = require("../_shared/dossier-prefill");
const { paperApproval } = require("../_shared/paper-approval");
const { paperCorrection } = require("../_shared/paper-correct");
const numbering = require("../../../services/documents/numbering.service");
const documents = require("../../../services/documents/document.service");
const shipmentDetails = require("../shipment_details/shipment_details.service");
const { assertOpenFile } = require("../operations_file/operations_file.rules");
const { appliesTo: comesThroughAPort } = require("../../commercial/extra_charge_simulation/extra_charge_simulation.rules");
const { todayOf } = require("../../dashboard/workspace/workspace.time");
const { filePaper } = require("@praxis/shared");
const { emitEvent, audit, resolveActorId } = require("../../../shared/events/emit");
const { atomically } = require("../../../shared/db/tx");
const { AppError } = require("../../../utils/errors");

const ref = (id) => "delivery_note:" + id;
// Read when used: the signature engine loads the note back through its template.
const signedPaper = () => require("../../vault/document_signature/signed_paper.service");

/** The note, held for the change about to be made to it. */
async function held(client, id) {
  const row = await repo.lockDN(client, id);
  if (!row) throw new AppError("NOT_FOUND", "Delivery note not found", 404);
  return row;
}

/** What is being delivered. One read after the other: a connection answers one question at a time. */
async function cargoOf(client, id) {
  const lines = await repo.listLines(client, id);
  const containers = (await repo.listContainers(client, id))
    .map(({ type_code: code, type_extra: extra, ...c }) => ({ ...c, container_type: rules.boxType(code, extra) }));
  return { lines, containers };
}

/** Send for Approval, Withdraw, and what the chain's answer does (15754). A note has no amount: every step applies. */
const approval = paperApproval({
  prefix: "delivery_note",
  name: "delivery note",
  moduleKey: events.MODULE,
  chain: events.SUBMITTED,
  lock: (client, id) => repo.lockDN(client, id),
  update: (client, id, fields) => repo.update(client, id, fields),
  read: (client, id) => get(client, id),
  ready: async (client, row) => rules.assertCanIssue(row, await cargoOf(client, row.delivery_note_id)),
});

/** Correct This Paper: the next version, for both sides to sign again (SIG-01). */
const correct = paperCorrection({
  prefix: "delivery_note",
  name: "delivery note",
  moduleKey: events.MODULE,
  from: ["ISSUED", "DELIVERED"],
  refused: {
    DRAFT: "This delivery note is still a draft: change it as it is.",
    CANCELLED: "This delivery note was cancelled. Prepare a new one.",
  },
  // Who received it is what the next version is signed for.
  again: { received_by_name: null, received_at: null, signature_vault_id: null },
  signedOn: (row) => row.signature_vault_id,
  lock: (client, id) => repo.lockDN(client, id),
  update: (client, id, fields) => repo.update(client, id, fields),
  read: (client, id) => get(client, id),
  fileOpen: (client, dossierId) => approval.assertFileOpen(client, dossierId),
});

/* ── helpers ────────────────────────────────────────────────────────────── */

/**
 * G23 — a line IS its label.
 *
 * The old code was `if (!l.inventory_item_id) continue`, so a line the operator
 * typed by hand vanished between the form and the note: 201 Created, document
 * printed, cargo missing. Silently shortening a proof-of-delivery is the worst
 * available failure mode — invisible until the dispute months later.
 *
 * So: insert on `label`, and REFUSE a line that has neither a label nor a stock
 * item rather than skipping it. The index is 1-based so the message names the
 * row the operator is looking at.
 */
async function replaceLines(client, id, lines) {
  await repo.deleteLines(client, id);
  const rows = (lines || []).filter(Boolean);
  for (let i = 0; i < rows.length; i += 1) {
    const l = rows[i];
    const label = typeof l.label === "string" ? l.label.trim() : "";
    if (!label && !l.inventory_item_id) {
      throw new AppError("VALIDATION_ERROR", `Line ${i + 1} needs a description.`, 422, {
        [`lines.${i}.label`]: ["a line needs a description (or a stock item)"],
      });
    }
    await repo.insertLine(client, {
      delivery_note_id: id,
      inventory_item_id: l.inventory_item_id || null,
      label: label || null,
      qty: Number(l.qty) || 1,
      // Both nullable and both absent on a container note — see 12749.
      gross_weight_kg: l.gross_weight_kg === null || l.gross_weight_kg === undefined
        ? null : Number(l.gross_weight_kg),
      marks: typeof l.marks === "string" && l.marks.trim() ? l.marks.trim().slice(0, 200) : null,
    });
  }
}

/**
 * Replace the container selection, snapshotting each box as it is picked.
 *
 * The snapshot is the reason this is not just a join table. A delivery note is
 * a record of what was handed over on a date; if the file is corrected later (a
 * mistyped number fixed, a unit removed) the note must still print what was
 * actually signed for. So `container_no`/`seal_no`/weight are copied at pick
 * time and the unit link is kept only for provenance.
 */
async function replaceContainers(client, { id, dossierId, containers }) {
  await repo.deleteContainers(client, id);
  const rows = rules.normaliseContainers(containers);
  if (!rows.length) return;

  const unitIds = rows.map((r) => r.dossier_container_unit_id).filter(Boolean);
  const known = await repo.unitsOnDossier(client, dossierId, unitIds);
  /*
   * The re-delivery guard, asked HERE and not trusted from the picker.
   *
   * The picker's `delivered_on` is as old as the page it was drawn on, and a
   * box can be signed for by another operator between opening the form and
   * saving it. `excludeNoteId` is this note, so re-saving a note that already
   * carries the box is not accused of re-delivering it.
   */
  rules.assertRedeliveryExplained(
    rows,
    await repo.deliveredUnits(client, { unitIds, excludeNoteId: id }),
  );
  const lineIds = rows.map((r) => r.dossier_container_line_id).filter(Boolean);
  const knownLines = await repo.linesOnDossier(client, dossierId, lineIds, { excludeNoteId: id });

  const foreign = unitIds.filter((u) => !known.has(u));
  const foreignLines = lineIds.filter((l) => !knownLines.has(l));
  if (foreign.length || foreignLines.length) {
    // Pointing a note at a box (or a container line) on somebody else's file
    // is either a bug or an attempt to fabricate provenance. Either way it is
    // not a 500.
    throw new AppError(
      "UNKNOWN_CONTAINER",
      "One or more containers are not on this operations file.",
      422,
      { containers: [...foreign, ...foreignLines] },
    );
  }

  for (const r of rows) {
    if (r.dossier_container_line_id) {
      // The GROUPED shape (10708): so many boxes of a type, no numbers yet. The
      // type is copied at pick time, so a later correction to the file cannot
      // rewrite what was signed for.
      const line = knownLines.get(r.dossier_container_line_id);
      const left = Number(line.remaining);
      const qty = r.qty ?? left;
      if (qty < 1 || qty > left) {
        throw new AppError(
          "VALIDATION_ERROR",
          "Fewer containers of this type are left to deliver. Check how many this note hands over.",
          422,
          { containers: [r.dossier_container_line_id] },
        );
      }
      await repo.insertContainer(client, {
        delivery_note_id: id,
        dossier_container_line_id: r.dossier_container_line_id,
        container_type_code: line.container_type_code,
        qty,
        seq: r.seq,
        container_no: null,
        seal_no: null,
        gross_weight_kg: null,
        notes: r.notes,
      });
      continue;
    }
    const unit = r.dossier_container_unit_id ? known.get(r.dossier_container_unit_id) : null;
    await repo.insertContainer(client, {
      delivery_note_id: id,
      dossier_container_unit_id: r.dossier_container_unit_id,
      seq: r.seq,
      qty: 1,
      // Prefer the file's own values; fall back to whatever was typed.
      container_no: (unit && unit.container_no) || r.container_no,
      seal_no: r.seal_no || (unit && unit.seal_no) || null,
      gross_weight_kg: r.gross_weight_kg ?? (unit && unit.gross_weight_kg) ?? null,
      notes: r.notes,
      redelivery_reason: r.redelivery_reason,
    });
  }
}

/* ── reads ──────────────────────────────────────────────────────────────── */

async function get(client, id) {
  const dn = await repo.getFull(client, id);
  if (!dn) return null;
  const { lines, containers } = await cargoOf(client, id);
  return {
    ...dn,
    lines,
    containers,
    allowed_transitions: filePaper.transitionsOf(dn, rules.NEXT[dn.status]),
    issue_blockers: dn.status === "DRAFT" ? rules.issueBlockers(dn, { lines, containers }) : [],
    // Signed or out for signature, and which version it is (SIG-01).
    paper: await signedPaper().facts(client, "DELIVERY_NOTE", id, { signedOnPaper: dn.signature_vault_id }),
  };
}

const listPaged = (client, q) => repo.listPaged(client, q);
/** The rows alone, for the assistant. */
const list = async (client, q) => (await listPaged(client, q)).rows;
const summary = (client, q) => repo.statusCounts(client, q);

/**
 * A create body, prefilled from the file the note is for.
 *
 * The containers are the point. A file with "12 × 45' HC" carries twelve
 * container numbers and twelve seal numbers, and the delivery note is the
 * document they exist to travel on — twenty-four hand-transcribed alphanumerics
 * per note, which is not a task people do accurately. Prefilled, the note cannot
 * drift from the file.
 *
 * Returns `{ body, inferred, from }` on the same contract as the transit
 * order's: `body` spreads into the create payload, `from` names what was
 * copied, `inferred` names what was derived. Nothing is binding.
 */
/**
 * The create body for a note on this file, plus the FACTS THE FORM SHOWS BACK.
 *
 * `body` is what gets typed into the form; `file` is what the form displays
 * read-only above it — the entity, the service, the transport reference, the
 * route. Two different jobs, and conflating them is how the old screen ended up
 * asking for an Entity the file already carried: everything the file knows was
 * either an input or invisible, with nothing in between.
 *
 * `file.captures_containers` and `file.captures_cargo` decide the SHAPE of the
 * form. A sea file gets a container manifest; an air file gets packages; a
 * representation retainer gets neither, because there is nothing to list.
 */
async function prefill(client, { dossier_id }) {
  const found = await repo.dossierForPrefill(client, dossier_id);
  if (!found) throw new AppError("NOT_FOUND", "Operations file not found", 404);
  const out = prefillShared.deliveryNoteFrom(found.dossier, found.containers, found.lines);
  const d = found.dossier;
  return {
    ...out,
    file: {
      dossier_id: d.dossier_id,
      ref: d.ref || null,
      title: d.title || null,
      client_name: d.client_name || null,
      entity_name: d.entity_name || null,
      service_key: d.service_key || null,
      service_name_en: d.service_name_en || null,
      service_name_fr: d.service_name_fr || null,
      captures_containers: d.captures_containers === true,
      captures_cargo: d.captures_cargo === true,
      bl_mawb: d.bl_mawb || null,
      vessel_flight: d.vessel_flight || null,
      pol: d.pol || null,
      pod: d.pod || null,
      place_receipt: d.place_receipt || null,
      place_delivery: d.place_delivery || null,
      eta: d.eta || null,
      ata: d.ata || null,
      opened_at: d.created_at || null,
    },
  };
}

/** The file's boxes, for the picker. */
async function availableContainers(client, { dossierId, excludeNoteId = null }) {
  if (!dossierId) throw new AppError("VALIDATION_ERROR", "dossier_id is required", 422);
  const rows = await repo.containersForDossier(client, dossierId, { excludeNoteId });
  return rows.map(({ type_extra: extra, ...r }) => ({ ...r, container_type: rules.boxType(r.container_type_code, extra) }));
}

/**
 * How much of this file has been delivered.
 *
 * The answer nobody could get before: a twelve-container file delivered over
 * three weeks had `already_on` per box and nothing that added up. Derived from
 * the notes (see `repo.progressForDossier`), so there is no second source of
 * truth to drift.
 *
 * `containerised` comes off the service type rather than off the count: a file
 * whose service type does not capture containers reports `containerised: false`
 * and every surface can hide the whole idea, instead of showing "0 of 0
 * containers" on a customs-brokerage file that will never have one.
 */
async function progress(client, { dossierId }) {
  if (!dossierId) throw new AppError("VALIDATION_ERROR", "dossier_id is required", 422);
  const rows = await repo.progressForDossier(client, dossierId);
  const captures = await repo.capturesContainers(client, dossierId);
  const out = rules.deliveryProgress(rows);
  return { ...out, containerised: captures && out.total > 0, captures_containers: captures };
}

/**
 * Whether everything on this file has been delivered: every container it holds,
 * or, on a file that moves packages, no note still to be delivered. What the
 * file's delivery stage waits for.
 */
async function allDelivered(client, { dossierId }) {
  const { containerised, delivered, total } = await progress(client, { dossierId });
  return containerised ? delivered >= total : !(await repo.undelivered(client, dossierId));
}

/* ── writes ─────────────────────────────────────────────────────────────── */

/**
 * Create a DRAFT. No number is allocated here.
 *
 * That is the deliberate break from legacy, which allocated `MAX(seq)+1` on the
 * first save and then — because `create.php` never reads the `dn_number` the
 * client sends back — allocated ANOTHER one on every subsequent save, orphaning
 * the first. Numbers are burned at ISSUE, once, in `issue()`.
 */
async function create(client, {
  entityId = null, dossierId = null, consignee = null, cityZone = null, contactPerson = null,
  address = null, phone = null, deliveryDate = null, lines = [], containers = [], actor = {},
}) {
  let entity = entityId;
  if (dossierId) {
    const brief = await repo.dossierBrief(client, dossierId);
    if (!brief) throw new AppError("NOT_FOUND", "Operations file not found", 404);
    // Nothing new starts on a file that is over; what was already on it may
    // still be signed, delivered or cancelled.
    assertOpenFile(brief.status);
    entity = entity || brief.entity_id;
    // The consignee defaults to the file's client — it is right nearly always,
    // and typing a client name that the file already knows invites a mismatch
    // between the note and the invoice.
    consignee = consignee || brief.client_name || null;
  }

  const id = await atomically(client, async () => {
    const dn = await repo.insertDN(client, {
      dossier_id: dossierId, entity_id: entity, consignee, city_zone: cityZone,
      contact_person: contactPerson, address, phone, delivery_date: deliveryDate,
      status: "DRAFT",
      created_by: await resolveActorId(client, actor.user_id),
    });
    await replaceLines(client, dn.delivery_note_id, lines);
    if (containers && containers.length) {
      if (!dossierId) {
        throw new AppError("VALIDATION_ERROR", "Containers can only be selected on a note attached to a file.", 422);
      }
      await replaceContainers(client, { id: dn.delivery_note_id, dossierId, containers });
    }
    await emitEvent(client, {
      eventTypeKey: events.CREATED, moduleKey: events.MODULE,
      entityRef: ref(dn.delivery_note_id), actorUserId: actor.user_id || null,
    });
    await audit(client, {
      actorUserId: actor.user_id || null, action: events.CREATED, moduleKey: events.MODULE,
      entityRef: ref(dn.delivery_note_id), after: dn,
    });
    return dn.delivery_note_id;
  });
  return get(client, id);
}

async function update(client, { id, patch = {}, lines = null, containers = null, actor = {} }) {
  await atomically(client, async () => {
    const before = await held(client, id);
    // Signed, or out for signature: nothing on it moves any more (SIG-01).
    await signedPaper().assertEditable(client, "DELIVERY_NOTE", id, { signedOnPaper: before.signature_vault_id });
    approval.assertUnlocked(before);
    rules.assertEditable(before, patch);
    if ((lines || containers) && !rules.EDITABLE.has(before.status)) {
      throw new AppError("LOCKED", `Cargo cannot change on a ${before.status} delivery note.`, 422);
    }
    // The file it ends up on, when the change moves it.
    await approval.assertFileOpen(client, patch.dossier_id !== undefined ? patch.dossier_id : before.dossier_id);

    const fields = {};
    const copy = [
      "dossier_id", "entity_id", "consignee", "city_zone", "contact_person",
      "address", "phone", "delivery_date", "reservations",
    ];
    for (const k of copy) if (patch[k] !== undefined) fields[k] = patch[k];
    // Any change after approval sends it back for approval.
    if (Object.keys(fields).length || lines || containers) Object.assign(fields, approval.cleared(before));

    const after = Object.keys(fields).length ? await repo.update(client, id, fields) : before;
    if (lines) await replaceLines(client, id, lines);
    if (containers) {
      const dossierId = fields.dossier_id || before.dossier_id;
      if (!dossierId) throw new AppError("VALIDATION_ERROR", "Containers need a file.", 422);
      await replaceContainers(client, { id, dossierId, containers });
    }
    await audit(client, {
      actorUserId: actor.user_id || null, action: events.UPDATED, moduleKey: events.MODULE,
      entityRef: ref(id), before, after,
    });
  });
  return get(client, id);
}

/**
 * Issuing a note says its containers left the port (owner, 26/12/2026): the file
 * then counts nothing more at the port for them. The day is the note's own, or
 * today for a delivery still to come, and a person can correct it on the file.
 */
async function sayTheyLeftThePort(client, { note, number, actor }) {
  if (!note.dossier_id || !comesThroughAPort(await repo.serviceOf(client, note.dossier_id))) return;
  const today = await todayOf(client);
  const planned = note.delivery_date ? String(note.delivery_date).slice(0, 10) : today;
  const on = planned < today ? planned : today;
  const count = await repo.leftPort(client, { noteId: note.delivery_note_id, on });
  if (!count) return;
  await audit(client, {
    actorUserId: actor.user_id || null, action: events.LEFT_PORT, moduleKey: "MOD-29",
    entityRef: "dossier:" + note.dossier_id, after: { containers: count, out_of_port_on: on, delivery_note: number },
  });
}

/**
 * Allocate the number, freeze the shipment details, capture the PDF.
 *
 * Completeness and the approval are asserted BEFORE `numbering.allocate` so a
 * note that may not go out cannot burn a sequence number on its way to a 422 —
 * the legacy failure that left gaps in the DN series nobody could account for.
 */
async function issue(client, { id, actor = {} }) {
  await atomically(client, async () => {
    const before = await held(client, id);
    rules.assertTransition(before.status, "ISSUED");
    await approval.assertFileOpen(client, before.dossier_id);
    rules.assertCanIssue(before, await cargoOf(client, id));
    approval.assertApproved(before);

    // A corrected note keeps the number it was signed under.
    const number = before.doc_number || (await numbering.allocate(client, {
      moduleKey: events.MODULE,
      entityId: before.entity_id,
      date: before.delivery_date || new Date().toISOString().slice(0, 10),
    })).number;
    const after = await repo.update(client, id, {
      status: "ISSUED",
      doc_number: number,
      issued_at: new Date().toISOString(),
      issued_by: await resolveActorId(client, actor.user_id),
    });

    // Freeze the routing facts onto the note, so a reprint years later shows
    // what was authorised rather than what the file says today.
    if (before.dossier_id) {
      await shipmentDetails.snapshotOnto(client, {
        table: "delivery_note", id, dossierId: before.dossier_id,
      });
    }
    await sayTheyLeftThePort(client, { note: before, number, actor });
    await documents.capture(client, {
      entityRef: ref(id), docType: "DELIVERY_NOTE", status: "VERIFIED",
    });
    await emitEvent(client, {
      eventTypeKey: events.ISSUED, moduleKey: events.MODULE,
      entityRef: ref(id), actorUserId: actor.user_id || null,
    });
    await audit(client, {
      actorUserId: actor.user_id || null, action: events.ISSUED, moduleKey: events.MODULE,
      entityRef: ref(id), before, after,
    });
  });
  return get(client, id);
}

/**
 * Record the handover — the state the whole module exists for.
 *
 * `reservations` is captured here rather than only at update, because the
 * client's own words ("carton 3 crushed") are written at the gate, in the
 * moment, and that is precisely when they are worth something.
 */
async function confirmDelivery(client, {
  id, receivedByName, receivedAt = null, reservations = null, signatureVaultId = null, actor = {},
}) {
  await atomically(client, async () => {
    const before = await held(client, id);
    rules.assertTransition(before.status, "DELIVERED");
    rules.assertCanDeliver({ receivedByName, receivedAt });
    const fields = {
      status: "DELIVERED",
      received_by_name: String(receivedByName).trim(),
      received_at: receivedAt || new Date().toISOString(),
    };
    if (reservations !== null && reservations !== undefined) fields.reservations = reservations;
    if (signatureVaultId) fields.signature_vault_id = signatureVaultId;
    // A delivery with no recorded arrival date is the G23 gap; if nobody set
    // one, the day it was signed for is the honest answer.
    if (!before.delivery_date) {
      fields.delivery_date = String(fields.received_at).slice(0, 10);
    }

    const after = await repo.update(client, id, fields);
    await emitEvent(client, {
      eventTypeKey: events.DELIVERED, moduleKey: events.MODULE,
      entityRef: ref(id), actorUserId: actor.user_id || null,
    });
    await audit(client, {
      actorUserId: actor.user_id || null, action: events.DELIVERED, moduleKey: events.MODULE,
      entityRef: ref(id), before, after,
    });
  });
  return get(client, id);
}

/** Withdraw a note. The number is kept — a gap in the series is a question. */
async function cancel(client, { id, reason, actor = {} }) {
  await atomically(client, async () => {
    const before = await held(client, id);
    rules.assertTransition(before.status, "CANCELLED");
    if (!reason || !String(reason).trim()) {
      throw new AppError("VALIDATION_ERROR", "A cancellation needs a reason.", 422, {
        reason: ["required"],
      });
    }
    // Nobody is left deciding on a note that is gone.
    await approval.close(client, before);
    const after = await repo.update(client, id, {
      status: "CANCELLED",
      cancelled_at: new Date().toISOString(),
      cancel_reason: String(reason).trim(),
    });
    await repo.backInPort(client, id);
    await emitEvent(client, {
      eventTypeKey: events.CANCELLED, moduleKey: events.MODULE,
      entityRef: ref(id), actorUserId: actor.user_id || null,
    });
    await audit(client, {
      actorUserId: actor.user_id || null, action: events.CANCELLED, moduleKey: events.MODULE,
      entityRef: ref(id), before, after,
    });
  });
  return get(client, id);
}

/** Generic transition, for the workflow control on the screen. */
async function transition(client, { id, to, reason = null, receivedByName = null, actor = {} }) {
  const target = String(to || "").toUpperCase();
  if (target === "ISSUED") return issue(client, { id, actor });
  if (target === "DELIVERED") return confirmDelivery(client, { id, receivedByName, reservations: reason, actor });
  if (target === "CANCELLED") return cancel(client, { id, reason, actor });
  throw new AppError("BAD_STATE", `Cannot move a delivery note to "${target}".`, 422);
}

module.exports = {
  create, update, issue, confirmDelivery, cancel, correct, transition,
  submitForApproval: approval.submit, withdrawApproval: approval.withdraw, withdrawApprovalsOnFile: approval.withdrawOnFile,
  get, list, listPaged, summary, availableContainers, progress, allDelivered, prefill,
};
