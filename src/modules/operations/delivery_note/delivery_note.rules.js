/**
 * Delivery note (MOD-32) — pure lifecycle. No SQL, no HTTP.
 *
 * WHY THIS FILE EXISTS. The legacy bordereau had no lifecycle: the PHP endpoint
 * INSERTed a row and the operator hit Print. The printed page has a "Received By
 * (Client) — Name, Signature & Stamp" box on it, and nothing ever captured what
 * was written there. So the states below are not decoration — DELIVERED is the
 * moment the document stops being a printout and becomes evidence, and
 * `assertCanDeliver` is the reason.
 *
 * Same split as transit_order.rules.js and quotation.rules.js: pure functions,
 * testable without a database, so the service reads as a sequence of decisions.
 */
"use strict";

const { containerNumber, marks, deliveryProof } = require("@praxis/shared");
const { AppError } = require("../../../utils/errors");

/**
 * DRAFT      being prepared; no number burned yet.
 * ISSUED     numbered and printed, goods on their way out.
 * DELIVERED  signed for at the far end. The evidentiary state.
 * CANCELLED  withdrawn.
 *
 * DELIVERED IS TERMINAL, and that is the point. Once a client has signed for
 * goods, what they signed is a fact — it does not get edited afterwards.
 */
const NEXT = {
  DRAFT: ["ISSUED", "CANCELLED"],
  ISSUED: ["DELIVERED", "CANCELLED"],
  DELIVERED: [],
  CANCELLED: [],
};

/** What a locked note says to somebody who tries to change it, or to open it again. */
const LOCKED = {
  approved: "This delivery note is approved, so it is locked. Unlock it first, and say why.",
  signed: "The client has signed this delivery note, so it is locked. Unlock it to correct it as a new version.",
  delivered: "This delivery note is delivered, so it is locked. Unlock it to correct it as a new version.",
  open: "This delivery note is not locked: it can be changed as it is.",
  meanwhile: "Somebody else opened this delivery note in the meantime, so your correction is not saved. Reload the page to see it as it is now, then make your correction.",
  numbered: "This delivery note has its number, so its file and its company no longer change. For another file, cancel this note and write a new one.",
};

/** Why a note in each of these states is not corrected as a new version. */
const NOT_CORRECTED = {
  DRAFT: LOCKED.meanwhile,
  ISSUED: "The client has not signed this delivery note yet. Use Request Unlock to correct it.",
  CANCELLED: "This delivery note was cancelled. Prepare a new one.",
};

function assertTransition(from, to) {
  const allowed = NEXT[from];
  if (!allowed) throw new AppError("BAD_STATE", `Unknown delivery note state "${from}"`, 422);
  if (!allowed.includes(to)) {
    throw new AppError(
      "BAD_STATE",
      allowed.length
        ? `Cannot move delivery note ${from} -> ${to}. From ${from} it can only go to: ${allowed.join(", ")}.`
        : `A ${from} delivery note is final and cannot be moved to ${to}.`,
      422,
    );
  }
  return true;
}

/**
 * What an ISSUE requires.
 *
 * Checked here rather than with NOT NULL columns because a DRAFT is explicitly
 * allowed to be incomplete — that is what a draft is for. Returns everything
 * that is missing rather than throwing on the first, so the operator fixes the
 * form once instead of three times.
 *
 * `address` is on this list on purpose: a proof-of-delivery with no delivery
 * address proves nothing, which is the G23 finding. `city_zone` does not
 * substitute — "Bonabéri" does not identify a gate.
 */
function issueBlockers(dn, { lines = [], containers = [] } = {}) {
  const missing = [];
  if (!dn.dossier_id) missing.push("operations file");
  if (!dn.consignee || !String(dn.consignee).trim()) missing.push("consignee");
  if (!dn.address || !String(dn.address).trim()) missing.push("delivery address");
  if (!lines.length && !containers.length) missing.push("something to deliver (cargo lines or containers)");
  return missing;
}

function assertCanIssue(dn, ctx) {
  const missing = issueBlockers(dn, ctx);
  if (missing.length) {
    throw new AppError(
      "INCOMPLETE",
      `A delivery note cannot be issued without: ${missing.join(", ")}.`,
      422,
      { missing },
    );
  }
  return true;
}

/**
 * The steps that still hold the goods (16701, owner decision of 31/12/2026): those
 * its file must finish before they leave, less the ones the CEO let this note
 * through without. A step reopened since is not one of them: it stops it again.
 */
function stepsLeft(dn, left = []) {
  const without = dn.let_through_at ? dn.let_through_steps || [] : [];
  return left.filter((step) => !without.includes(step.code));
}

/** Refused, with what is left to do in the reader's language and where to do it. The CEO reads how to let it through. */
function assertStepsDone(dn, left, { french = false, ceo = false } = {}) {
  if (!left.length) return true;
  const names = left.map((s) => (french ? s.label_fr : s.label_en || s.label_fr)).join(", ");
  throw new AppError(
    "STEPS_NOT_DONE",
    ceo
      ? `These steps come before the goods leave and are not done yet: ${names}. Finish them on the operations file, or open the delivery note and press Let It Through.`
      : `These steps come before the goods leave and are not done yet: ${names}. Finish them on the operations file, or ask the CEO to let this delivery note through.`,
    422,
    { steps: left, link: `/operations/files/${dn.dossier_id}?tab=milestones` },
  );
}

/** Only the CEO lets a note leave before its file's steps are done, and says why. */
function assertMayLetThrough({ actor, reason }) {
  if (!actor || actor.is_ceo !== true) {
    throw new AppError("CEO_ONLY", "Only the CEO can let a delivery note through before the steps of its file are done.", 403);
  }
  if (!String(reason || "").trim()) {
    throw new AppError("VALIDATION_ERROR", "Say why the goods may leave now.", 422, { reason: ["Say why the goods may leave now."] });
  }
  return true;
}

/**
 * Confirming a delivery requires a NAME. Not a checkbox, not a timestamp we
 * generate — the name of the human who signed for the goods.
 *
 * This is the entire value of the document. A note marked delivered with nobody
 * named is exactly as useless as the legacy printout, and it is worse than
 * useless if anyone believes it, because it looks like a record.
 */
/** A clock a few minutes fast is not a delivery in the future. */
const CLOCK_SLACK_MS = 10 * 60 * 1000;

function assertCanDeliver({ receivedByName, receivedAt = null, now = Date.now() }) {
  if (!receivedByName || !String(receivedByName).trim()) {
    throw new AppError(
      "NO_RECIPIENT",
      "Record who received the goods: a delivery note without a name is not proof of anything.",
      422,
      { received_by_name: ["required to confirm a delivery"] },
    );
  }
  if (receivedAt && new Date(receivedAt).getTime() > now + CLOCK_SLACK_MS) {
    throw new AppError(
      "VALIDATION_ERROR",
      "The goods cannot have been received in the future. Check the date and the time.",
      422,
      { received_at: ["in the future"] },
    );
  }
  return true;
}

/** And how we know (BIL-10): their signed copy, their message, or why there is neither. */
function assertProven({ proof = null, signatureVaultId = null, messageVaultId = null, reason = null }) {
  const missing = deliveryProof.missing({ proof, signature_vault_id: signatureVaultId, message_vault_id: messageVaultId, reason });
  const [first] = Object.values(missing);
  if (first) {
    throw new AppError("DELIVERY_PROOF_MISSING", first, 422, Object.fromEntries(Object.entries(missing).map(([field, message]) => [field, [message]])));
  }
  return true;
}

/**
 * The day the goods were received is never before the day the note was issued:
 * the driver leaves with it. Days are `YYYY-MM-DD`, in the company's own time
 * zone.
 */
function assertReceivedOn(day, { issued = null }) {
  if (!issued || day >= issued) return true;
  const message = "The goods cannot have been received before the day this note was issued.";
  throw new AppError("VALIDATION_ERROR", message, 422, { received_at: [message] });
}

/**
 * Only a note nobody has approved yet may change, as with the transit order
 * (owner decision, 26/12/2026). An address corrected while the driver is on the
 * road is a correction like another: the note is opened again, with a reason,
 * and the paper the client signs says where the goods really went.
 */
function assertEditable(dn) {
  if (dn.status === "CANCELLED") throw new AppError("LOCKED", `A ${dn.status} delivery note cannot be edited.`, 422);
  if (dn.status === "DELIVERED") {
    throw new AppError("LOCKED", deliveryProof.notSigned(deliveryProof.proofOf(dn)) ? LOCKED.delivered : LOCKED.signed, 422, { status: dn.status });
  }
  if (dn.status !== "DRAFT" || dn.approval_state === "APPROVED") {
    throw new AppError("LOCKED", LOCKED.approved, 422, { status: dn.status });
  }
  return true;
}

/** A correction was written on an approved note. Is it still one? A colleague
 *  may have opened it while the form was filled in. */
function assertStillLocked(dn) {
  if (dn.status === "CANCELLED") return assertEditable(dn);
  if (dn.status === "DRAFT" && !["PENDING", "APPROVED"].includes(dn.approval_state)) {
    throw new AppError("PAPER_NOT_LOCKED", LOCKED.meanwhile, 422, { status: dn.status });
  }
  return true;
}

/** A numbered note stays on its file and its company: a wrong file is a wrong
 *  note, which is cancelled, and another is written. */
function assertSameFile(dn, patch = {}) {
  if (!dn.doc_number) return true;
  const moved = ["dossier_id", "entity_id"].filter((k) => patch[k] !== undefined && patch[k] !== dn[k]);
  if (moved.length) throw new AppError("LOCKED", LOCKED.numbered, 422, { fields: moved });
  return true;
}

/**
 * A container typed on the note is a whole number: four letters, seven digits.
 * The note's own form refuses the same, before it is saved.
 *
 * @param held the numbers this note has today: saving it again never asks about them
 */
function assertWholeNumbers(rows, held = []) {
  rows.forEach((r, i) => {
    if (!r.container_no || containerNumber.mayBeWritten(r.container_no, held)) return;
    throw new AppError("VALIDATION_ERROR", containerNumber.NOT_A_NUMBER, 422, {
      [`containers.${i}.container_no`]: [containerNumber.NOT_A_NUMBER],
    });
  });
}

/**
 * Normalise the container selection.
 *
 * Accepts either a pick from the file (`{ dossier_container_unit_id, … }`) or a
 * hand-typed box (`{ container_no }`), because a container that never made it
 * onto the file still gets delivered and refusing it would push people straight
 * back to the legacy paste box.
 *
 * De-duplicates on the unit id and on the container number, since picking the
 * same box twice is a UI slip rather than an intent to deliver it twice.
 */
function normaliseContainers(rows) {
  if (rows === null || rows === undefined) return [];
  if (!Array.isArray(rows)) throw new AppError("VALIDATION_ERROR", "containers must be a list", 422);

  const out = [];
  const seenUnits = new Set();
  const seenLines = new Set();
  const seenNumbers = new Set();

  rows.forEach((raw, i) => {
    if (!raw) return;
    const unitId = raw.dossier_container_unit_id || null;
    // 10708 — the GROUPED shape: a container line from a file with no per-box
    // numbers yet. A row is identified by unit, by line, or by a typed number.
    const lineId = raw.dossier_container_line_id || null;
    // Without the spaces and dashes people type: "MSKU 123456-5" is one number.
    const no = containerNumber.clean(raw.container_no) || null;

    if (!unitId && !lineId && !no) {
      throw new AppError("VALIDATION_ERROR", `Container ${i + 1} needs a number.`, 422, {
        [`containers.${i}.container_no`]: ["a container needs a number (or pick one from the file)"],
      });
    }
    if (unitId && seenUnits.has(unitId)) return;
    if (lineId && seenLines.has(lineId)) return;
    if (!unitId && !lineId && no && seenNumbers.has(no)) return;
    if (unitId) seenUnits.add(unitId);
    if (lineId) seenLines.add(lineId);
    if (no) seenNumbers.add(no);

    const given = raw.qty !== null && raw.qty !== undefined;
    const qty = Number(raw.qty);
    out.push({
      dossier_container_unit_id: unitId,
      dossier_container_line_id: lineId,
      container_type_code: raw.container_type_code ? String(raw.container_type_code).trim().slice(0, 60) : null,
      // How many boxes of the type this note hands over: a whole number, at
      // least one. Null on a grouped row that does not say: all that are left.
      qty: lineId && !given ? null : (qty >= 1 ? Math.floor(qty) : 1),
      container_no: no,
      seal_no: raw.seal_no ? String(raw.seal_no).trim() : null,
      gross_weight_kg: raw.gross_weight_kg === null || raw.gross_weight_kg === undefined
        ? null
        : Number(raw.gross_weight_kg),
      notes: raw.notes ? String(raw.notes).slice(0, 500) : null,
      // Why this box is going out again when a signed note already covers it.
      // Carried through normalisation; the SERVICE decides whether it was
      // required, because only the database knows what has been delivered.
      redelivery_reason: raw.redelivery_reason ? String(raw.redelivery_reason).trim().slice(0, 500) : null,
      seq: out.length,
    });
  });

  return out;
}

/**
 * Refuse a re-delivery that nobody has explained.
 *
 * A box on another ISSUED note is a split load and passes silently. A box on a
 * DELIVERED note has been signed for by a named human, and handing it over
 * again is either a genuine return or — far more often — somebody picking the
 * wrong row. The reason is what tells those apart six months later, so it is
 * required, and it prints on the note.
 *
 * Refused per container and named by number, not as one blanket 422: an
 * operator re-delivering one box out of nine needs to know which.
 *
 * @param {object[]} rows      normalised container rows
 * @param {Map}      delivered unit id → { doc_number, received_at }
 */
function assertRedeliveryExplained(rows, delivered) {
  if (!delivered || !delivered.size) return true;
  const unexplained = rows.filter(
    (r) => r.dossier_container_unit_id
      && delivered.has(r.dossier_container_unit_id)
      && !r.redelivery_reason,
  );
  if (!unexplained.length) return true;

  const detail = {};
  for (const r of unexplained) {
    const on = delivered.get(r.dossier_container_unit_id);
    detail[r.container_no || r.dossier_container_unit_id] =
      `already signed for on ${on.doc_number || "another note"}`;
  }
  throw new AppError(
    "ALREADY_DELIVERED",
    unexplained.length === 1
      ? `Container ${unexplained[0].container_no || "selected"} has already been signed for. Say why it is going out again, or remove it.`
      : `${unexplained.length} of these containers have already been signed for. Say why each is going out again, or remove them.`,
    422,
    { containers: detail },
  );
}

/**
 * The lifecycle in words, FR and EN.
 *
 * A PAIR, never a pre-joined string — the same rule the transit order's
 * `statusWords` carries, and for the same reason: the printed note is
 * monolingual, and a projection that hands the renderer "Émis / Issued" as one
 * value has already made a decision `cfg.language` cannot undo.
 */
const STATUS_WORDS = {
  DRAFT: { fr: "Brouillon", en: "Draft" },
  ISSUED: { fr: "Émis", en: "Issued" },
  DELIVERED: { fr: "Livré", en: "Delivered" },
  CANCELLED: { fr: "Annulé", en: "Cancelled" },
};
const NOT_SIGNED = { fr: "Livré, non signé", en: "Delivered, not signed" };
const statusWords = (status, proof = null) => (deliveryProof.notSigned(proof) ? NOT_SIGNED : STATUS_WORDS[String(status || "").toUpperCase()])
  || { fr: String(status || ""), en: String(status || "") };

/** What a box is, as a person and the document say it ("40'HC"), never our own code for it. */
const boxType = (code, extra) => (code ? marks.marksTokenFor({ code, extra: extra || {} }) : null);

/* ── Partial deliveries ─────────────────────────────────────────────────── */

/**
 * The file's delivery position, from the repo's rollup rows.
 *
 * PURE, and here rather than in the repo, because three surfaces need the same
 * answer and must not each do their own arithmetic: the operations file ("4 of
 * 12 still to go"), the container picker (which boxes to offer), and the
 * printed note itself ("delivery 3 · 4 remaining"). A second implementation of
 * this is how the sheet a client signs comes to disagree with the screen the
 * operator is looking at.
 *
 * ── The three states ───────────────────────────────────────────────────────
 *   delivered    a signed note covers it
 *   in_transit   a note covers it and is out with a driver, not yet signed
 *   outstanding  no live note covers it — the number that means "still to go"
 *
 * `outstanding` is NOT `total - delivered`. A box on an issued note is neither
 * delivered nor still to be sent; counting it as outstanding is what puts a
 * second truck on the road for a container that is already on the first.
 *
 * A grouped line contributes the part of its quantity that has NOT been
 * itemised — the boxes broken out of it report individually, and counting both
 * would double the file.
 */
function deliveryProgress({ units = [], lines = [] } = {}) {
  let delivered = 0;
  let inTransit = 0;
  let total = 0;

  const boxes = units.map((u) => {
    const state = u.is_delivered ? "DELIVERED" : (u.is_issued ? "IN_TRANSIT" : "OUTSTANDING");
    total += 1;
    if (state === "DELIVERED") delivered += 1;
    else if (state === "IN_TRANSIT") inTransit += 1;
    return {
      kind: "unit",
      id: u.id,
      container_no: u.container_no || null,
      seal_no: u.seal_no || null,
      container_type_code: u.container_type_code || null,
      container_type: boxType(u.container_type_code, u.type_extra),
      state,
      delivered_on_note: u.delivered_on_note || null,
      delivered_at: u.delivered_at || null,
      issued_on_note: u.issued_on_note || null,
    };
  });

  const groups = [];
  for (const l of lines) {
    // Only the un-itemised part of the line is this row's to account for.
    const open = Math.max(0, Number(l.qty || 0) - Number(l.itemised || 0));
    if (open <= 0) continue;
    const deliveredQty = Math.min(open, Number(l.delivered_qty || 0));
    const issuedQty = Math.min(open - deliveredQty, Number(l.issued_qty || 0));
    total += open;
    delivered += deliveredQty;
    inTransit += issuedQty;
    groups.push({
      kind: "line",
      id: l.id,
      container_type_code: l.container_type_code || null,
      container_type: boxType(l.container_type_code, l.type_extra),
      qty: open,
      delivered_qty: deliveredQty,
      in_transit_qty: issuedQty,
      outstanding_qty: open - deliveredQty - issuedQty,
    });
  }

  const outstanding = Math.max(0, total - delivered - inTransit);
  return {
    total,
    delivered,
    in_transit: inTransit,
    outstanding,
    // Stated rather than left for a caller to compute from `outstanding === 0`,
    // which is true of a file with no containers at all.
    complete: total > 0 && outstanding === 0 && inTransit === 0,
    containerised: total > 0,
    boxes,
    groups,
  };
}

/**
 * Which delivery this note is, and what it leaves behind.
 *
 * Printed on the sheet so the client's gatekeeper knows more is coming and the
 * driver knows this is not the last run. `sequence` counts the LIVE notes on
 * the file in issue order, so a cancelled note does not leave a hole in the
 * numbering the client can see.
 *
 * Returns null for a file with no containers — a non-containerised delivery
 * note says nothing about container counts, which is the honest answer rather
 * than "0 of 0".
 */
function deliveryPosition(progress, { sequence = null, ofNotes = null } = {}) {
  if (!progress || !progress.containerised) return null;
  return {
    sequence,
    of_notes: ofNotes,
    total: progress.total,
    delivered: progress.delivered,
    in_transit: progress.in_transit,
    outstanding: progress.outstanding,
  };
}

module.exports = {
  NEXT,
  STATUS_WORDS,
  statusWords,
  deliveryProgress,
  deliveryPosition,
  assertRedeliveryExplained,
  LOCKED,
  NOT_CORRECTED,
  assertTransition,
  issueBlockers,
  assertCanIssue,
  stepsLeft,
  assertStepsDone,
  assertMayLetThrough,
  assertCanDeliver,
  assertProven,
  assertReceivedOn,
  assertEditable,
  assertStillLocked,
  assertSameFile,
  normaliseContainers,
  assertWholeNumbers,
  boxType,
};
