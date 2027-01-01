/**
 * Delivery note (MOD-32) — proof of delivery on a dossier.
 *
 * The document the client signs at the gate. Numbered at ISSUE, captured to the
 * vault, and — unlike the legacy bordereau — able to record what was written in
 * the "Received By" box, which is the only thing that makes it evidence.
 *
 * A draft is sent for approval on its own chain before it is numbered (owner
 * decision, 23/12/2026): _shared/paper-approval.js, the same for the transit
 * order. Its approval numbers it and carries the last approver's signature, it
 * is locked from then on, and it is opened again with a reason (26/12/2026).
 * Send to Client is _shared/paper-send.js. The client signs online or on the
 * driver's copy; either way the note is Delivered, and only then do the
 * containers left on its file go down. Every write runs through
 * `atomically`, never a raw BEGIN: the send issues a draft inside its own
 * transaction, and an approval and what it does to the note commit together.
 *
 * All SQL is in the repo; all lifecycle decisions are in the rules.
 */
"use strict";

const repo = require("./delivery_note.repo");
const rules = require("./delivery_note.rules");
const events = require("./delivery_note.events");
const { dayIn } = require("./delivery_note.document");
// Shared with the transit order — one mapping of "which dossier column feeds
// which document field", so the two cannot drift when a column is added.
const prefillShared = require("../_shared/dossier-prefill");
const answer = require("../_shared/paper-answer");
const fileFacts = require("../_shared/file-facts");
const { paperApproval } = require("../_shared/paper-approval");
const { paperCorrection } = require("../_shared/paper-correct");
const { paperSignature } = require("../_shared/paper-signature");
const numbering = require("../../../services/documents/numbering.service");
const documents = require("../../../services/documents/document.service");
const shipmentDetails = require("../shipment_details/shipment_details.service");
const milestones = require("../milestone/milestone.service");
const { assertOpenFile } = require("../operations_file/operations_file.rules");
const { appliesTo: comesThroughAPort } = require("../../commercial/extra_charge_simulation/extra_charge_simulation.rules");
const { todayOf } = require("../../dashboard/workspace/workspace.time");
const { filePaper, deliveryProof } = require("@praxis/shared");
const { emitEvent, audit, resolveActorId } = require("../../../shared/events/emit");
const { appLanguage } = require("../../../shared/notifications/mail/language");
const doorPlaces = require("../door_place/door_place.service");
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

/** What its file has still to do before the goods leave. Clearance is of the whole file, so a part of it passes as all of it. */
const stepsLeft = async (client, dn) =>
  (dn.dossier_id ? rules.stepsLeft(dn, await milestones.leftBeforeGoodsLeave(client, dn.dossier_id)) : []);

/** Asked when it is sent for approval, when it is approved and when it is issued: a step may be reopened in between. */
async function assertStepsDone(client, dn, actor = {}) {
  const left = await stepsLeft(client, dn);
  if (left.length) rules.assertStepsDone(dn, left, { french: (await appLanguage(client, actor.user_id)) === "fr", ceo: actor.is_ceo === true });
}

/** Our signature on it: the last approver's, who lets the goods go. */
const signature = paperSignature({ docType: "DELIVERY_NOTE", prefix: "delivery_note", reason: "APPROVED_DISPATCH" });

/** Send for Approval, Withdraw, and what the chain's answer does (15754). A note has no amount: every step applies. */
const approval = paperApproval({
  prefix: "delivery_note",
  name: "delivery note",
  moduleKey: events.MODULE,
  chain: events.SUBMITTED,
  lock: (client, id) => repo.lockDN(client, id),
  update: (client, id, fields) => repo.update(client, id, fields),
  read: (client, id) => get(client, id),
  ready: async (client, row, actor) => {
    rules.assertCanIssue(row, await cargoOf(client, row.delivery_note_id));
    await assertStepsDone(client, row, actor);
  },
  // Approving it gives it its number and our signature: nobody clicks for either.
  issue: (client, args) => issue(client, args),
  signature,
  // Opened again, it shows the file as it is now. The day it was first issued
  // stays: it is its place among the file's deliveries, and the driver may have
  // left with it already.
  unlocking: {
    eventKey: events.UNLOCKED,
    fields: { shipment_details_snapshot: null },
    signed: rules.LOCKED.signed,
    open: rules.LOCKED.open,
  },
});

/**
 * A note the client has signed is corrected as its next version, for both sides
 * to sign again (SIG-01). Until then an approved one is unlocked (`unlocking`),
 * under the number and the version it has.
 */
const nextVersion = paperCorrection({
  prefix: "delivery_note",
  name: "delivery note",
  moduleKey: events.MODULE,
  eventKey: events.UNLOCKED,
  from: ["DELIVERED"],
  refused: rules.NOT_CORRECTED,
  // Who received it, and what they noted, is what the next version is signed for.
  again: { received_by_name: null, received_at: null, signature_vault_id: null, signature_request_id: null, reservations: null, proof_kind: null, proof_vault_id: null, proof_reason: null },
  // One of two people on their side has signed: it is no longer unlocked, so it is corrected.
  signed: async (client, row) => row.status === "ISSUED" && Boolean((await signature.read(client, row.delivery_note_id)).theirs),
  signedOn: (row) => row.signature_vault_id,
  lock: (client, id) => repo.lockDN(client, id),
  update: (client, id, fields) => repo.update(client, id, fields),
  read: (client, id) => get(client, id),
  fileOpen: (client, dossierId) => approval.assertFileOpen(client, dossierId),
});

/**
 * Correct a signed note, in the transit order's own way (APP-50): opened and
 * changed by one save, so a correction that is refused leaves the signed note as
 * it was. Who opened it, and why, stands on the draft like any other unlocking.
 */
async function correct(client, { id, reason, patch = {}, lines = null, containers = null, actor = {} }) {
  await atomically(client, async () => {
    await nextVersion(client, { id, reason, actor });
    await repo.update(client, id, {
      unlocked_at: new Date(), unlock_reason: String(reason).trim(), unlocked_by: await resolveActorId(client, actor.user_id),
    });
    if (lines || containers || Object.keys(patch).length) await update(client, { id, patch, lines, containers, actor });
  });
  return get(client, id);
}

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
  const rows = rules.normaliseContainers(containers);
  const unitIds = rows.map((r) => r.dossier_container_unit_id).filter(Boolean);
  /*
   * A note that is corrected has already said its containers left the port. The
   * ones it keeps left the day they left; one taken off it goes back to the port.
   */
  const before = await repo.listContainers(client, id);
  const leftOn = new Map(before
    .filter((c) => c.left_port_on)
    .map((c) => [c.dossier_container_unit_id || c.dossier_container_line_id, c.left_port_on]));
  if (leftOn.size) await repo.backInPort(client, id, { keep: unitIds });
  await repo.deleteContainers(client, id);
  if (!rows.length) return;

  const known = await repo.unitsOnDossier(client, dossierId, unitIds);
  // The file's own numbers are the file's to correct; what is typed here is asked for.
  const typed = (r) => !r.dossier_container_line_id && !known.get(r.dossier_container_unit_id)?.container_no;
  rules.assertWholeNumbers(rows.filter(typed), before.map((c) => c.container_no));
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
        ...(leftOn.has(r.dossier_container_line_id) ? { left_port_on: leftOn.get(r.dossier_container_line_id) } : {}),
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
      ...(leftOn.has(r.dossier_container_unit_id) ? { left_port_on: leftOn.get(r.dossier_container_unit_id) } : {}),
    });
  }
}

/* ── reads ──────────────────────────────────────────────────────────────── */

async function get(client, id, { lang = "en" } = {}) {
  const dn = await repo.getFull(client, id);
  if (!dn) return null;
  const { lines, containers } = await cargoOf(client, id);
  const signed = await signature.read(client, id);
  const proof = deliveryProof.proofOf(dn);
  // Still to be signed by the client: on its way, or delivered without their signature.
  const toSign = dn.status === "ISSUED" || deliveryProof.notSigned(proof);
  return {
    ...dn,
    // What shows that the client has the goods, once it is delivered (BIL-10).
    proof,
    // Who signed it for us, and for the client: online, or by hand on a copy we confirmed.
    our_signature: signed.ours,
    client_signature: signed.theirs
      || (await signature.filed(client, id, { copy: dn.signature_vault_id, name: dn.received_by_name, at: dn.status === "DELIVERED" ? dn.received_at : null })),
    // It cannot leave before we have signed it (paper-send).
    awaits_our_signature: dn.status === "ISSUED" && !signed.ours && (await signature.used(client)),
    // It is with the client, whichever button asked them.
    out_for_signature: toSign && !dn.client_refusal ? await signature.asked(client, id) : null,
    lines,
    containers,
    ...(await fileFacts.forPage(client, { snapshot: dn.shipment_details_snapshot, dossierId: dn.dossier_id, lang, what: "delivery note" })),
    allowed_transitions: filePaper.transitionsOf(dn, rules.NEXT[dn.status]),
    issue_blockers: dn.status === "DRAFT" ? rules.issueBlockers(dn, { lines, containers }) : [],
    // And what its file has still to do first. Not on the note, so not a blank of its form.
    steps_left: dn.status === "DRAFT" && !dn.file_closed ? await stepsLeft(client, dn) : [],
    // Signed or out for signature, and which version it is (SIG-01).
    paper: await signedPaper().facts(client, "DELIVERY_NOTE", id, { signedOnPaper: dn.signature_vault_id }),
    // Whether anybody is asked when it is sent for approval, so the question
    // before it says what will happen.
    approval_chain: dn.status === "DRAFT" && !["PENDING", "APPROVED"].includes(dn.approval_state)
      ? await approval.asksSomebody(client, dn) : null,
  };
}

/**
 * One page of the list. `containers_delivered` is how many of the containers of
 * the note's FILE are delivered, by the count its page and its paper make
 * (`rules.deliveryProgress`), or null on a file that has none.
 */
async function listPaged(client, q) {
  const found = await repo.listPaged(client, q);
  const counted = [...await repo.capturingContainers(client, [...new Set(found.rows.map((r) => r.dossier_id).filter(Boolean))])];
  const files = await repo.progressForDossiers(client, counted);
  const delivered = new Map([...files].map(([id, rows]) => [id, rules.deliveryProgress(rows)]));
  const countOf = (id) => {
    const p = delivered.get(id);
    return p && p.total > 0 ? { delivered: p.delivered, total: p.total } : null;
  };
  return { ...found, rows: found.rows.map((row) => ({ ...row, proof: deliveryProof.proofOf(row), containers_delivered: countOf(row.dossier_id) })) };
}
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
  const door = await doorPlaces.contactAt(client, { dossierId: dossier_id, name: found.dossier.place_delivery });
  const out = prefillShared.deliveryNoteFrom(found.dossier, found.containers, found.lines, { hasContainers: found.hasContainers, door });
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

const DOOR_FIELDS = ["city_zone", "contact_person", "phone", "gate_note"];

/** Who the driver asks for, said on a note: kept for the client's next delivery there, when nothing was. */
const learnDoor = (client, dn, actor) => doorPlaces.learn(client, {
  dossierId: dn.dossier_id, name: dn.city_zone, actor,
  contact: { contact_name: dn.contact_person, contact_phone: dn.phone, gate_note: dn.gate_note },
});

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
  address = null, phone = null, gateNote = null, deliveryDate = null, lines = [], containers = [], actor = {},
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
      contact_person: contactPerson, address, phone, gate_note: gateNote, delivery_date: deliveryDate,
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
    await learnDoor(client, dn, actor);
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

/**
 * Change a draft. An approved note is locked: `unlockReason` opens it again in
 * the same move, so it is opened by the correction and not by the wish to make
 * one. Whoever closes the form without saving has changed nothing.
 */
async function update(client, { id, patch = {}, lines = null, containers = null, unlockReason = null, actor = {} }) {
  await atomically(client, async () => {
    if (unlockReason) {
      rules.assertStillLocked(await held(client, id));
      await approval.open(client, { id, reason: unlockReason, actor });
    }
    const before = await held(client, id);
    approval.assertUnlocked(before);
    rules.assertEditable(before);
    // A draft somebody signed all the same is not changed either (SIG-01).
    await signedPaper().assertEditable(client, "DELIVERY_NOTE", id, { signedOnPaper: before.signature_vault_id });
    rules.assertSameFile(before, patch);
    // The file it ends up on, when the change moves it.
    await approval.assertFileOpen(client, patch.dossier_id !== undefined ? patch.dossier_id : before.dossier_id);

    const fields = {};
    const copy = [
      "dossier_id", "entity_id", "consignee", "city_zone", "contact_person",
      "address", "phone", "gate_note", "delivery_date", "reservations",
    ];
    for (const k of copy) if (patch[k] !== undefined) fields[k] = patch[k];
    // The CEO let the goods of one file through, not of another.
    if (before.let_through_at && fields.dossier_id !== undefined && fields.dossier_id !== before.dossier_id) Object.assign(fields, NOT_LET_THROUGH);
    const after = Object.keys(fields).length ? await repo.update(client, id, fields) : before;
    if (DOOR_FIELDS.some((k) => fields[k])) await learnDoor(client, after, actor);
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
 *
 * The number carries the year the note is ISSUED, not that of its delivery
 * (DEL-02): one made in December for January read 2027 before 2027 began. A note
 * that was opened again to be corrected keeps the number and the day it has.
 */
async function issue(client, { id, actor = {} }) {
  await atomically(client, async () => {
    const before = await held(client, id);
    rules.assertTransition(before.status, "ISSUED");
    await approval.assertFileOpen(client, before.dossier_id);
    rules.assertCanIssue(before, await cargoOf(client, id));
    approval.assertApproved(before);
    await assertStepsDone(client, before, actor);

    const number = before.doc_number || (await numbering.allocate(client, {
      moduleKey: events.MODULE, entityId: before.entity_id, date: await todayOf(client),
    })).number;
    const after = await repo.update(client, id, {
      status: "ISSUED",
      doc_number: number,
      issued_at: before.issued_at || new Date().toISOString(),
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

const NOT_LET_THROUGH = { let_through_at: null, let_through_by: null, let_through_reason: null, let_through_steps: null };

/**
 * Let a note through before the steps of its file are done (owner decision,
 * 31/12/2026): the CEO alone, with a reason that both histories keep, the note's
 * and the file's. It counts for the steps left that day, and it approves nothing:
 * the note is still sent for approval, numbered and signed like any other.
 */
async function letThrough(client, { id, reason, actor = {} }) {
  rules.assertMayLetThrough({ actor, reason });
  const why = String(reason).trim();
  await atomically(client, async () => {
    const before = await held(client, id);
    if (before.status !== "DRAFT") throw new AppError("BAD_STATE", "This delivery note is no longer a draft, so there is nothing to let through.", 422, { status: before.status });
    await approval.assertFileOpen(client, before.dossier_id);
    if (!(await stepsLeft(client, before)).length) {
      throw new AppError("STEPS_DONE", "Nothing holds this delivery note: the steps before the goods leave are done.", 409);
    }
    const steps = (await milestones.leftBeforeGoodsLeave(client, before.dossier_id)).map((s) => s.code);
    const after = await repo.update(client, id, {
      let_through_at: new Date(), let_through_by: await resolveActorId(client, actor.user_id), let_through_reason: why, let_through_steps: steps,
    });
    const said = { reason: why, steps };
    await audit(client, {
      actorUserId: actor.user_id || null, action: events.LET_THROUGH, moduleKey: events.MODULE, entityRef: ref(id), before, after: { ...after, ...said },
    });
    await audit(client, {
      actorUserId: actor.user_id || null, action: events.FILE_LET_THROUGH, moduleKey: "MOD-29",
      entityRef: "dossier:" + before.dossier_id, after: { delivery_note_id: id, delivery_note: before.doc_number || null, ...said },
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
 *
 * `proof` is how we know (BIL-10): the copy the client signed, a message from
 * them, or neither yet, and then why. It is kept as it was said that day; a
 * signature that comes later is added beside it (addSignedCopy, deliveredOnline).
 */
async function confirmDelivery(client, {
  id, receivedByName, receivedAt = null, reservations = null, proof = null, signatureVaultId = null, messageVaultId = null, reason = null, actor = {},
}) {
  await atomically(client, async () => {
    const before = await held(client, id);
    rules.assertTransition(before.status, "DELIVERED");
    rules.assertCanDeliver({ receivedByName, receivedAt });
    rules.assertProven({ proof, signatureVaultId, messageVaultId, reason });
    const how = proof || deliveryProof.SIGNED_COPY;
    const paper = how === deliveryProof.SIGNED_COPY ? signatureVaultId : how === deliveryProof.CLIENT_MESSAGE ? messageVaultId : null;
    await assertFiledHere(client, before, paper);
    if (receivedAt && before.issued_at) {
      const dayOf = await dayIn(client);
      rules.assertReceivedOn(dayOf(receivedAt), { issued: dayOf(before.issued_at) });
    }
    const fields = {
      status: "DELIVERED",
      received_by_name: String(receivedByName).trim(),
      received_at: receivedAt || new Date().toISOString(),
      proof_kind: how,
    };
    if (how === deliveryProof.SIGNED_COPY) fields.signature_vault_id = paper;
    else Object.assign(fields, { proof_vault_id: paper, proof_reason: String(reason).trim() });
    if (reservations !== null && reservations !== undefined) fields.reservations = reservations;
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

/** A proof is filed with the note it proves, or on its file. */
async function assertFiledHere(client, note, docId) {
  if (!docId || (await repo.isFiledWith(client, { docId, id: note.delivery_note_id, dossierId: note.dossier_id }))) return;
  throw new AppError("NOT_FOUND", "That document is not filed with this delivery note. Attach it here.", 404);
}

/**
 * The copy the client signed, for a note delivered without it (BIL-10). The day
 * it was delivered stays; who signed and what they noted are read off the copy.
 */
async function addSignedCopy(client, { id, signatureVaultId, receivedByName = null, reservations = null, actor = {} }) {
  await atomically(client, async () => {
    const before = await held(client, id);
    if (before.status !== "DELIVERED") {
      throw new AppError("BAD_STATE", "This delivery note is not delivered yet. Use Confirm Delivery, and attach the signed copy there.", 422, { status: before.status });
    }
    if (deliveryProof.proofOf(before) === deliveryProof.SIGNED) {
      throw new AppError("ALREADY_SIGNED", "The client has already signed this delivery note.", 409);
    }
    await assertFiledHere(client, before, signatureVaultId);
    const after = await repo.update(client, id, {
      signature_vault_id: signatureVaultId,
      ...(String(receivedByName || "").trim() ? { received_by_name: String(receivedByName).trim() } : {}),
      ...(String(reservations || "").trim() ? { reservations: String(reservations).trim() } : {}),
    });
    await audit(client, {
      actorUserId: actor.user_id || null, action: events.SIGNED_COPY, moduleKey: events.MODULE, entityRef: ref(id), before, after,
    });
  });
  return get(client, id);
}

/**
 * ISSUED → DELIVERED, because the client signed it online (DEL-03, 15911).
 *
 * Every signature was in and the note still said Issued: the client had received
 * the goods, and their containers were still on the road. The signature says who
 * received them and when, so nobody types it. One already signed, or cancelled
 * since, is left alone. One confirmed by hand without a signature gets it now,
 * and keeps the day it was delivered (BIL-10).
 */
async function deliveredOnline(client, { id, requestId, signedByName = null, signedAt = null, reservations = null, byHand = false, closedBy = null }) {
  return atomically(client, async () => {
    const before = await repo.lockDN(client, id);
    const late = Boolean(before) && before.status === "DELIVERED" && deliveryProof.proofOf(before) !== deliveryProof.SIGNED;
    if (!before || (before.status !== "ISSUED" && !late)) return null;
    const at = signedAt ? new Date(signedAt).toISOString() : new Date().toISOString();
    const after = await repo.update(client, id, {
      status: "DELIVERED",
      signature_request_id: requestId,
      received_by_name: String(signedByName || "").trim() || before.consignee,
      ...(late ? {} : { received_at: at }),
      // What they wrote as they signed: on the note before its signed PDF is made.
      ...(reservations ? { reservations } : {}),
      ...(before.delivery_date ? {} : { delivery_date: (await dayIn(client))(at) }),
    });
    await emitEvent(client, {
      eventTypeKey: events.DELIVERED, moduleKey: events.MODULE, entityRef: ref(id), actorUserId: null,
      payload: { signature_request_id: requestId, online: !byHand, closed_by: closedBy },
    });
    await audit(client, {
      // By hand, the act recorded here is ours: whoever confirmed the copy (SIG-27).
      actorUserId: byHand ? closedBy : null, outsider: !byHand, action: events.DELIVERED, moduleKey: events.MODULE, entityRef: ref(id), before, after,
    });
    return after;
  });
}

/** The client declined to sign it online: whoever sent it is told, once, with their reason. */
async function clientRefused(client, { id, requestId, reason = null }) {
  const note = await repo.getFull(client, id);
  if (!note || !(note.status === "ISSUED" || deliveryProof.notSigned(deliveryProof.proofOf(note)))) return { skipped: "not waiting for the client" };
  const told = { entityRef: ref(id), eventKey: events.REFUSED, requestId };
  if (await repo.refusalTold(client, told)) return { skipped: "told already" };
  await emitEvent(client, {
    eventTypeKey: events.REFUSED, moduleKey: events.MODULE, entityRef: ref(id), actorUserId: null, priority: "HIGH",
    payload: { signature_request_id: requestId, reason },
  });
  return tellAsked(client, {
    note, requestId, eventTypeKey: events.REFUSED, priority: "HIGH",
    title: `${note.client_name || "The client"} refused delivery note ${note.ref}`,
    body: reason ? `Reason: ${reason}` : null,
    about: { client: note.client_name, reason },
  });
}

/** The client signed it online: the goods are delivered. `closedBy` is whoever of ours gave the last signature: they know. */
async function clientSigned(client, { id, requestId, closedBy = null }) {
  const note = await repo.getFull(client, id);
  if (!note || note.status !== "DELIVERED") return { skipped: "not signed" };
  return tellAsked(client, {
    note, requestId, except: closedBy, eventTypeKey: events.DELIVERED,
    title: `${note.client_name || "The client"} signed delivery note ${note.ref}`,
    body: note.reservations ? `They wrote: ${note.reservations}` : `Received by ${note.received_by_name}.`,
    about: { client: note.client_name, by: note.received_by_name, reason: note.reservations || null },
  });
}

/** The client's answer, to whoever sent it, the officer of the file and the client's salesperson (SIG-25). */
async function tellAsked(client, { note, requestId, except = null, ...said }) {
  return answer.tell(client, {
    people: await repo.toTell(client, { id: note.delivery_note_id, requestId, except }), requestId, ...said,
    entityRef: ref(note.delivery_note_id), url: `/operations/delivery-notes/${note.delivery_note_id}`,
  });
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
    // Nobody is left deciding on a note that is gone, nor signing it.
    await approval.close(client, before);
    await signature.endRequests(client, { id, actor });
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
  // Said without its proof, it is refused with what to say (assertProven).
  if (target === "DELIVERED") return confirmDelivery(client, { id, receivedByName, reservations: reason, actor });
  if (target === "CANCELLED") return cancel(client, { id, reason, actor });
  throw new AppError("BAD_STATE", `Cannot move a delivery note to "${target}".`, 422);
}

module.exports = {
  create, update, issue, confirmDelivery, addSignedCopy, deliveredOnline, clientRefused, clientSigned, cancel, correct, transition, signature,
  unlock: approval.unlock, letThrough,
  submitForApproval: approval.submit, withdrawApproval: approval.withdraw, withdrawApprovalsOnFile: approval.withdrawOnFile,
  get, list, listPaged, summary, availableContainers, progress, allDelivered, prefill,
};
