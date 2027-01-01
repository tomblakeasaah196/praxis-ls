/**
 * Goods Received Note (MOD-61, KB §8.5) — records physical receipt against a PO.
 * An order is received in as many deliveries as it takes, before or after it is
 * paid (BIL-13): each takes what is still to come and never more, and the last
 * one makes the order Received (purchase_order.service `recordReceipt`). It books
 * nothing: the bill does. The three-way-match flag is set later when the supplier
 * invoice reconciles PR↔PO↔GRN↔invoice. All SQL is in the repo.
 *
 * 10720: the GRN now carries RECEIVED LINES (ordered / received / condition), a
 * document number of its own (sequence MOD-33 "GRN", never the SIN counter), and
 * is captured to the vault as GOODS_RECEIVED — so a partial delivery is recorded
 * and printed, and the match can compare quantities, not just totals.
 */
"use strict";

const repo = require("./goods_received.repo");
const events = require("./goods_received.events");
const poService = require("../purchase_order/purchase_order.service");
const { lockPO } = require("../purchase_order/purchase_order.repo");
const { OPEN } = require("../purchase_order/purchase_order.rules");
const { finder, goodsOf } = require("../order-goods");
const numbering = require("../../../services/documents/numbering.service");
const documents = require("../../../services/documents/document.service");
const factPapers = require("../../vault/document_signature/fact-papers");
const { atomically } = require("../../../shared/db/tx");
const { sameList } = require("../../../shared/db/query-helpers");
const { emitEvent, audit } = require("../../../shared/events/emit");
const { deliveryProof } = require("@praxis/shared");
const { AppError } = require("../../../utils/errors");

const ref = (id) => "goods_received_note:" + id;

async function replaceLines(client, grnId, lines) {
  await repo.deleteLines(client, grnId);
  for (const l of lines || []) {
    if (!l || !l.label && !l.dictionary_item_id) continue;
    /// eslint-disable-next-line no-await-in-loop
    await repo.insertLine(client, {
      grn_id: grnId,
      dictionary_item_id: l.dictionary_item_id || null,
      label: l.label || "Item",
      ordered: l.ordered !== undefined ? Number(l.ordered) || 0 : 0,
      received: l.received !== undefined ? Number(l.received) || 0 : (l.ordered !== undefined ? Number(l.ordered) || 0 : 0),
      condition: l.condition || null,
    });
  }
}

/** The note as a receipt shows it: its number, and what stands behind it. */
function shownNote(note) {
  if (!note) return null;
  const proof = deliveryProof.proofOf(note);
  return {
    delivery_note_id: note.delivery_note_id, ref: note.doc_number, status: note.status, received_at: note.received_at || null,
    proof, accepted: deliveryProof.proves(proof),
  };
}

/**
 * Goods delivered straight to a client never pass through our hands: the note
 * the client signed is the proof they arrived (BIL-10). It is a note of the
 * order's own file, and one they signed or answered for. Our word alone is not
 * a proof, so that one is refused.
 */
async function assertDeliveryNote(client, { po, deliveryNoteId }) {
  const note = await repo.deliveryNote(client, deliveryNoteId);
  if (!note || !po.dossier_id || note.dossier_id !== po.dossier_id) {
    throw new AppError("NOT_FOUND", "That delivery note is not on this order's operations file.", 404);
  }
  if (!shownNote(note).accepted) {
    throw new AppError("DELIVERY_NOTE_NOT_SIGNED",
      "The client has not signed this delivery note. Add the signed copy or their message to it first, then choose it here.",
      422, { status: note.status, note: note.doc_number });
  }
}

/** The notes of the order's file, for the receipt to point to, each with whether it may. */
async function deliveryNotes(client, { poId }) {
  const po = await repo.poStatus(client, poId);
  if (!po) throw new AppError("NOT_FOUND", "Purchase order not found", 404);
  return po.dossier_id ? (await repo.deliveryNotesOf(client, po.dossier_id)).map(shownNote) : [];
}

/**
 * What this delivery brings, checked against what is still to come of the order:
 * each line is one of the order's, and no more of it than was ordered. No line
 * given means the rest of the order came. An order with no lines of its own has
 * nothing to compare, so it takes what is written.
 */
function delivered(items, lines) {
  if (!items.length) return lines;
  const open = items.filter((i) => i.to_come > 0);
  if (!open.length) throw new AppError("ALL_RECEIVED", "Everything on this purchase order has already arrived.", 422);
  if (!lines.length) return open.map((i) => ({ ...i, received: i.to_come }));
  const find = finder(items);
  const by = new Map();
  for (const l of lines) {
    const key = find(l);
    const came = l.received === undefined || l.received === null ? null : Number(l.received);
    if (!key) {
      if (!came) continue;
      throw new AppError("NOT_ON_ORDER", `${l.label || "This item"} is not on the purchase order. Write it in the note, or order it.`, 422, { label: l.label || null });
    }
    const own = items.filter((i) => i.key === key);
    const toCome = own.reduce((sum, i) => sum + i.to_come, 0);
    const at = by.get(key) || { ...own[0], ordered: own.reduce((sum, i) => sum + i.ordered, 0), to_come: toCome, received: 0, condition: null };
    at.received += came === null ? toCome : came;
    at.condition = [at.condition, l.condition].filter(Boolean).join(", ") || null;
    by.set(key, at);
  }
  const out = [...by.values()];
  const over = out.find((l) => l.received > l.to_come + 1e-9);
  if (over) {
    throw new AppError("OVER_RECEIVED", `Only ${over.to_come} of ${over.label} is still to come on this order. Write what came beyond it in the note.`, 422, { label: over.label, to_come: over.to_come });
  }
  if (!out.some((l) => l.received > 0)) throw new AppError("NOTHING_RECEIVED", "Enter what arrived on at least one line.", 422);
  return out;
}

async function record(client, { poId, receivedBy = null, supplierInvoiceRef = null, entityId = null, date = null, lines: said = [], note = null, deliveryNoteId = null, actor = {} }) {
  await client.query("BEGIN");
  try {
    // Held until the end: two deliveries recorded at once each see the other.
    const po = await lockPO(client, poId);
    if (!po) throw new AppError("NOT_FOUND", "Purchase order not found", 404);
    if (!OPEN.includes(po.status)) {
      throw new AppError("PO_NOT_RECEIVABLE",
        po.status === "CLOSED" ? "This purchase order is closed, so nothing more can be received on it. Make another order for the rest."
          : "Only an approved purchase order can be received.",
        422, { status: po.status });
    }
    if (deliveryNoteId) await assertDeliveryNote(client, { po, deliveryNoteId });
    const lines = delivered((await goodsOf(client, [poId])).get(poId).items, said || []);
    const grn = await repo.insertGRN(client, { delivery_note_id: deliveryNoteId, po_id: poId, received_by: receivedBy || actor.user_id || null, supplier_invoice_ref: supplierInvoiceRef, three_way_matched: false, received_on: date || null, note });
    await replaceLines(client, grn.grn_id, lines);
    // 10721: the entity defaults to the PO's own — a GRN without one can no
    // longer slip through and print a truncated UUID instead of a number.
    const effEntity = entityId || po.entity_id || null;
    if (effEntity) {
      const { number } = await numbering.allocate(client, { moduleKey: events.NUMBERING_KEY, entityId: effEntity, date: date || null });
      await repo.update(client, grn.grn_id, { doc_number: number, entity_id: effEntity });
    }
    await poService.recordReceipt(client, { po, actor });
    // Captured under its own doc type so the vault row, the template and the
    // RBAC gate all agree (document_vault.types asserts the code).
    await documents.capture(client, { entityRef: ref(grn.grn_id), docType: "GOODS_RECEIVED", status: "VERIFIED" });
    await emitEvent(client, { eventTypeKey: events.CREATED, moduleKey: events.MODULE, entityRef: ref(grn.grn_id), actorUserId: actor.user_id || null });
    await audit(client, { actorUserId: actor.user_id || null, action: events.CREATED, moduleKey: events.MODULE, entityRef: ref(grn.grn_id), after: grn });
    await factPapers.ask(client, { docType: "GOODS_RECEIVED", id: grn.grn_id, actor });
    await client.query("COMMIT");
    return get(client, grn.grn_id);
  } catch (err) { await client.query("ROLLBACK"); throw err; }
}

async function get(client, id) {
  const grn = await repo.getGRN(client, id);
  if (!grn) return null;
  grn.lines = await repo.listLines(client, id);
  grn.wms_inbound = await repo.wmsInboundForGRN(client, id);
  grn.delivery_note = grn.delivery_note_id ? shownNote(await repo.deliveryNote(client, grn.delivery_note_id)) : null;
  return grn;
}
async function list(client, q) {
  const receipts = await repo.listGRN(client, q);
  return sameList(receipts, receipts.map((r) => ({ ...r, delivery_note: shownNote(r.delivery_note) })));
}

/**
 * The delivery note, given after the receipt was recorded: the signed copy often
 * comes back days later. Null takes it off. The receipt's paper does not print
 * it, so one already signed can still be given its note.
 */
async function linkDeliveryNote(client, { id, deliveryNoteId = null, actor = {} }) {
  await atomically(client, async () => {
    const before = await repo.lockGRN(client, id);
    if (!before) throw new AppError("NOT_FOUND", "Goods received note not found", 404);
    if (deliveryNoteId) {
      if (before.wms_inbound_id) {
        throw new AppError("ALREADY_SENT", "These goods were sent to our warehouse, so they were not delivered straight to the client.", 409);
      }
      await assertDeliveryNote(client, { po: (await repo.poStatus(client, before.po_id)) || {}, deliveryNoteId });
    }
    const after = await repo.update(client, id, { delivery_note_id: deliveryNoteId });
    await audit(client, { actorUserId: actor.user_id || null, action: events.DELIVERY_NOTE, moduleKey: events.MODULE, entityRef: ref(id), before, after });
  });
  return get(client, id);
}
const markMatched = (client, id, matched) => repo.update(client, id, { three_way_matched: matched === true });
const listLines = (client, id) => repo.listLines(client, id);

/**
 * Hand a procurement GRN to the warehouse (10721, the full bridge the user
 * chose): creates the WMS inbound (grn_inbound, QA HOLD) carrying the received
 * lines, and links it back on goods_received_note.wms_inbound_id. One GRN is
 * sent once; the warehouse operator then QA's and putaways the inbound as
 * usual. The lines copy item labels / quantities / conditions — the WMS
 * resolves inventory items during QA.
 */
async function sendToWarehouse(client, { id, actor = {} }) {
  const grn = await repo.getGRN(client, id);
  if (!grn) throw new AppError("NOT_FOUND", "Goods received note not found", 404);
  if (grn.wms_inbound_id) throw new AppError("ALREADY_SENT", "This GRN has already been sent to the warehouse", 409);
  if (grn.delivery_note_id) {
    throw new AppError("DELIVERED_TO_CLIENT", "These goods were delivered straight to the client, so there is nothing to put in the warehouse.", 409);
  }
  const po = await repo.poStatus(client, grn.po_id);
  const lines = await repo.listLines(client, id);
  if (!lines.length) throw new AppError("NO_LINES", "A GRN needs received lines before it can be sent to the warehouse", 422);

  await client.query("BEGIN");
  try {
    const dossierId = po && po.dossier_id ? po.dossier_id : null;
    const { rows } = await client.query(
      `INSERT INTO grn_inbound (dossier_id, po_id, source_grn_id, qa_status, doc_number)
       VALUES ($1, $2, $3, 'HOLD', $4) RETURNING *`,
      [dossierId, grn.po_id, id, await require("../../wms/inbound/inbound.service").nextNumber(client, dossierId)],
    );
    const inbound = rows[0];
    for (const [i, l] of lines.entries()) {
      /// eslint-disable-next-line no-await-in-loop
      await client.query(
        `INSERT INTO grn_line (grn_inbound_id, item, ordered, received, condition, line_no)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [inbound.grn_inbound_id, l.label, l.ordered, l.received, l.condition, i + 1],
      );
    }
    const updated = await repo.update(client, id, { wms_inbound_id: inbound.grn_inbound_id });
    await emitEvent(client, { eventTypeKey: "goods_received.sent_to_warehouse", moduleKey: events.MODULE, entityRef: ref(id), actorUserId: actor.user_id || null, payload: { wms_inbound_id: inbound.grn_inbound_id, line_count: lines.length } });
    await audit(client, { actorUserId: actor.user_id || null, action: "goods_received.sent_to_warehouse", moduleKey: events.MODULE, entityRef: ref(id), after: { wms_inbound_id: inbound.grn_inbound_id, line_count: lines.length } });
    await client.query("COMMIT");
    return { ...updated, wms_inbound: inbound, line_count: lines.length };
  } catch (err) { await client.query("ROLLBACK"); throw err; }
}

module.exports = { record, deliveryNotes, linkDeliveryNote, get, list, markMatched, listLines, sendToWarehouse };
