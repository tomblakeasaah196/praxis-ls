/**
 * What a delivery note prints (templates/delivery-note-document.js).
 *
 * The containers come from `delivery_note_container`, the note's own snapshot,
 * and NOT from the file's live boxes. That is the whole point of snapshotting
 * them when they are picked: a note signed in March must reprint in September
 * showing what was actually handed over, even if the file was corrected since.
 *
 * ── WHAT A SIGNATURE COVERS ────────────────────────────────────────────────
 *
 * canonical.js hashes `number`, `date`, `dossier_ref`, `party` and the lines'
 * labels and quantities. Changing how one of those is written makes every
 * signed note read as amended; everything else here only prints.
 *
 * `reservations` is deliberately NOT also given as `reserves`, which the hash
 * would read. They are written once, at DELIVERED, and a delivered note cannot
 * be edited, so nothing can change them under a signature. Feeding them to the
 * hash would flip a note we countersigned at ISSUE to "amended" the moment the
 * client writes in the box at the gate: the document completing its life, not
 * somebody tampering with it. The containers are out of it for the same reason
 * and safe the same way: frozen at ISSUE, and only a numbered note is signed.
 */
"use strict";

const { logger } = require("../../../config/logger");
const repo = require("./delivery_note.repo");
const rules = require("./delivery_note.rules");
const { deliveryProof } = require("@praxis/shared");
const fileFacts = require("../_shared/file-facts");
const { timezoneOf } = require("../../dashboard/workspace/workspace.time");

/** A weight in kilos, or null: nothing weighs nothing, so a 0 is one nobody took. */
const kg = (v) => Number(v) || null;

/** "Quai 4, Bonabéri, Douala": the town is added only where the address does not already say it. */
function whereTo({ address, city_zone: town }) {
  const [street, place] = [address, town].map((v) => String(v || "").trim());
  return (street.toLowerCase().includes(place.toLowerCase()) ? [street || place] : [street, place]).filter(Boolean).join(", ") || null;
}

/**
 * Where this delivery sits on its file, and whether the file moves containers
 * at all. Read from the file's OTHER notes by the same rollup the screen uses,
 * never stored, so the sheet and the screen cannot disagree.
 *
 * Best-effort: a note still prints for a file whose progress cannot be worked
 * out, as a plain delivery note of packages, which is the shape that loses
 * nothing (a container list with no container would print an empty table).
 */
async function onTheFile(client, dn) {
  if (!dn.dossier_id) return { position: null, containerised: false };
  try {
    const progress = rules.deliveryProgress(await repo.progressForDossier(client, dn.dossier_id));
    const seq = await repo.sequenceOnDossier(client, { dossierId: dn.dossier_id, noteId: dn.delivery_note_id });
    return {
      position: rules.deliveryPosition(progress, seq),
      containerised: await repo.capturesContainers(client, dn.dossier_id),
    };
  } catch (err) {
    logger.warn({ err: err && err.message, delivery_note_id: dn.delivery_note_id },
      "[documents] delivery note printed without its position on the file");
    return { position: null, containerised: false };
  }
}

/** The day of an instant, in the company's own time zone. */
async function dayIn(client) {
  const timeZone = await timezoneOf(client);
  return (at) => new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(at));
}

/**
 * No day was planned, so delivering wrote the day the goods were received
 * (delivery_note.service.js): confirmed by us it is the day typed, signed online
 * it is the company's own. Any other day is somebody's choice, and a change.
 */
async function filledByTheDelivery(client, dn) {
  if (dn.status !== "DELIVERED" || !dn.delivery_date || !dn.received_at) return [];
  const written = String(dn.delivery_date).slice(0, 10);
  const received = [new Date(dn.received_at).toISOString().slice(0, 10), (await dayIn(client))(dn.received_at)];
  return received.includes(written) ? ["delivery_date"] : [];
}

/** `{ entity_id, data }` of one note, or null when there is none. */
async function data(client, id) {
  const { rows } = await client.query(
    `SELECT dn.*, d.ref AS dossier_ref, cm.name AS client_name, au.full_name AS issued_by_name
       FROM delivery_note dn
       LEFT JOIN dossier d ON d.dossier_id = dn.dossier_id
       LEFT JOIN client_master cm ON cm.client_id = d.client_id
       LEFT JOIN person_seen au ON au.user_id = dn.issued_by
      WHERE dn.delivery_note_id = $1`,
    [id],
  );
  const dn = rows[0];
  if (!dn) return null;
  const lines = await repo.listLines(client, id);
  const boxes = await repo.listContainers(client, id);
  const file = await fileFacts.forDocument(client, { snapshot: dn.shipment_details_snapshot, dossierId: dn.dossier_id, issued: Boolean(dn.issued_at), what: "delivery note" });
  const { position, containerised } = await onTheFile(client, dn);
  const proof = deliveryProof.proofOf(dn);

  return {
    entity_id: dn.entity_id || null,
    data: {
      // A draft has no number yet: it prints "Draft", never a slice of its id.
      number: dn.doc_number || null,
      date: dn.created_at,
      issued_date: dn.issued_at || null,
      delivery_date: dn.delivery_date,
      // What the delivery itself wrote, for whoever signed before it (services/signatures/canonical.js).
      filled_in: await filledByTheDelivery(client, dn),
      dossier_ref: dn.dossier_ref || null,
      status: dn.status,
      status_words: rules.statusWords(dn.status, proof),
      // How we know it was delivered: its page says so when nobody has signed (BIL-10).
      proof,
      cancel_reason: dn.cancel_reason || null,
      position,
      containerised,
      party: {
        name: dn.consignee || dn.client_name || "",
        // The address is the point of the document; a city alone is routing.
        lines: [dn.address, dn.city_zone, dn.contact_person, dn.phone, dn.gate_note].filter(Boolean),
      },
      // Where the goods go, without the person who takes them: the email's own
      // line. A town already written in the address is not said again.
      delivery_address: whereTo(dn),
      client_name: dn.client_name || null,
      shipment: file.shipment,
      transport_ref: file.value("TRANSPORT_REF"),
      transport_ref_label: file.label("TRANSPORT_REF"),
      /*
       * What a PACKAGE note needs on its lines. By air or by road they are the
       * document: the weight checked at the counter, and the marks that name a
       * carton the way a number names a box.
       */
      lines: lines.map((l) => ({
        label: l.label,
        qty: Number(l.qty),
        gross_weight_kg: kg(l.gross_weight_kg),
        marks: l.marks || null,
      })),
      // 10708: a box by its number and seal, or a GROUPED line ("3 x 40HC").
      containers: boxes.map((c) => ({
        container_no: c.container_no,
        seal_no: c.seal_no,
        // "40'HC", as Marks & Numbers says it on the same page.
        container_type: rules.boxType(c.type_code, c.type_extra),
        qty: Number(c.qty) || 1,
        gross_weight_kg: kg(c.gross_weight_kg),
        // Why a box already signed for is going out again: the note is the only
        // place a reader will ever look for it.
        redelivery_reason: c.redelivery_reason || null,
      })),
      reservations: dn.reservations || null,
      received_by_name: dn.received_by_name || null,
      received_at: dn.received_at || null,
      issued_by_name: dn.issued_by_name || null,
      currency: null,
    },
  };
}

module.exports = { data, whereTo, dayIn };
