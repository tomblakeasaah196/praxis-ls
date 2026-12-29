/**
 * The Delivery Summary of one file (DEL-10): every container, the note it left
 * on, the day it was received and who signed, once the client has signed for
 * all of them. The screen's folding list and the printed page
 * (templates/delivery-summary-document.js) both read this, so they cannot
 * disagree.
 *
 * Nothing is stored. It is read back from the signed notes, whose containers
 * are their own snapshots, and a note opened again to be corrected takes the
 * summary away until it is signed again.
 */
"use strict";

const { deliveryProof } = require("@praxis/shared");
const { AppError } = require("../../../utils/errors");
const repo = require("./delivery_note.repo");
const rules = require("./delivery_note.rules");
const fileFacts = require("../_shared/file-facts");

/** The signed notes of a file, oldest first, each with what it carried. */
async function signedNotes(client, dossierId) {
  const notes = [];
  // One after the other: a pooled connection runs one query at a time.
  for (const n of await repo.signedOnDossier(client, dossierId)) {
    const boxes = await repo.listContainers(client, n.delivery_note_id);
    const lines = await repo.listLines(client, n.delivery_note_id);
    notes.push({
      delivery_note_id: n.delivery_note_id,
      number: n.doc_number || null,
      received_at: n.received_at || null,
      received_by_name: n.received_by_name || null,
      reservations: n.reservations || null,
      proof: deliveryProof.proofOf(n),
      containers: boxes.map((c) => ({
        container_no: c.container_no || null,
        seal_no: c.seal_no || null,
        container_type: rules.boxType(c.type_code, c.type_extra),
        qty: Number(c.qty) || 1,
        redelivery_reason: c.redelivery_reason || null,
      })),
      lines: lines.map((l) => ({ label: l.label, qty: Number(l.qty) })),
    });
  }
  return notes;
}

/** The counts, and whether the summary can be made: the file moves containers and none is left. */
async function standing(client, dossierId) {
  const p = rules.deliveryProgress(await repo.progressForDossier(client, dossierId));
  const captures = await repo.capturesContainers(client, dossierId);
  return { ready: captures && p.complete, captures, total: p.total, delivered: p.delivered };
}

/** What the file's page shows: null until no container is left. */
async function forFile(client, dossierId) {
  const at = await standing(client, dossierId);
  if (!at.ready) return null;
  return { total: at.total, delivered: at.delivered, notes: await signedNotes(client, dossierId) };
}

/** `{ entity_id, data }` for the printed page, or null when there is no such file. */
async function data(client, dossierId) {
  const file = await repo.fileOfSummary(client, dossierId);
  if (!file) return null;
  const at = await standing(client, dossierId);
  if (!at.captures) {
    throw new AppError("NO_CONTAINERS_ON_FILE", "This file moves no containers, so it has no delivery summary.", 409);
  }
  if (!at.ready) {
    throw new AppError(
      "CONTAINERS_LEFT",
      `Containers left: ${at.total - at.delivered}. The delivery summary is ready once the client has signed for every container.`,
      409,
      { left: at.total - at.delivered },
    );
  }
  const notes = await signedNotes(client, dossierId);
  const facts = await fileFacts.forDocument(client, { dossierId, what: "delivery summary" });
  const days = notes.map((n) => n.received_at).filter(Boolean);
  return {
    entity_id: file.entity_id || null,
    data: {
      number: file.ref || null,
      shipment: facts.shipment,
      party: { name: file.client_name || "" },
      transport_ref: facts.value("TRANSPORT_REF"),
      transport_ref_label: facts.label("TRANSPORT_REF"),
      first_on: days[0] || null,
      last_on: days[days.length - 1] || null,
      total: at.total,
      delivered: at.delivered,
      notes,
      currency: null,
    },
  };
}

module.exports = { data, forFile };
