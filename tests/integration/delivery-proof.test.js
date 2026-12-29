"use strict";

/**
 * How we know the client has the goods (BIL-10, owner decision, 29/12/2026):
 * their signature, online or on the note; their message; or nothing yet, and
 * why. A goods receipt points to a note the client signed or answered for, and
 * to no other.
 *
 * One transaction, rolled back. Needs DATABASE_URL and TEST_ENTITY_ID.
 */

const { clientPapers } = require("./helpers/client-papers");
const lastApprover = require("./helpers/last-approver");

const hasDb = !!process.env.DATABASE_URL && !!process.env.TEST_ENTITY_ID;
const d = hasDb ? describe : describe.skip;

d("how a delivery is known, and what a goods receipt may point to (real Postgres)", () => {
  const bench = clientPapers();
  const { isolated, one, actor, ENTITY, today } = bench;
  let c;
  const boss = lastApprover(() => c, bench);
  const { refused } = boss;
  let notes;
  let receipts;

  const scan = async (note, name = "scan.pdf") => (await one(
    "INSERT INTO document_vault (storage_path, original_name, entity_ref) VALUES ('pending://x', $1, $2) RETURNING doc_id",
    [name, `delivery_note:${note}`],
  )).doc_id;
  /** A note on its way to the client. */
  async function onItsWay(dossierId) {
    const { delivery_note_id: id } = await notes.create(c, { dossierId, address: "Gate 4", lines: [{ label: "Crates", qty: 2 }], actor });
    await c.query("UPDATE delivery_note SET approval_state = 'APPROVED' WHERE delivery_note_id = $1", [id]);
    await notes.issue(c, { id, actor });
    return id;
  }
  const deliver = (id, how) => notes.confirmDelivery(c, { id, receivedByName: "Awa Njoya", actor, ...how });
  const order = async (dossierId) => (await one(
    "INSERT INTO purchase_order (status, entity_id, dossier_id) VALUES ('APPROVED_LOCKED', $1, $2) RETURNING po_id", [ENTITY, dossierId])).po_id;
  const receive = (poId, deliveryNoteId = null) =>
    receipts.record(c, { poId, entityId: ENTITY, date: today, lines: [{ label: "Crates", ordered: 2, received: 2 }], deliveryNoteId, actor });
  const file = async () => (await bench.newFile("SEA_FREIGHT_IMPORT", {})).dossierId;

  beforeAll(async () => {
    ({ c } = await bench.open());
    notes = require("../../src/modules/operations/delivery_note/delivery_note.service");
    receipts = require("../../src/modules/procurement/goods_received/goods_received.service");
  }, 60000);
  afterAll(bench.close);

  test("a delivery is not confirmed without its proof, or the reason there is none", isolated(async () => {
    const id = await onItsWay(await file());
    await refused(() => deliver(id, {}), { code: "DELIVERY_PROOF_MISSING", details: { proof: expect.any(Array) } });
    await refused(() => deliver(id, { proof: "SIGNED_COPY" }), { code: "DELIVERY_PROOF_MISSING", details: { signature_vault_id: expect.any(Array) } });
    await refused(() => deliver(id, { proof: "CLIENT_MESSAGE", reason: "They wrote to us" }), { code: "DELIVERY_PROOF_MISSING", details: { message_vault_id: expect.any(Array) } });
    await refused(() => deliver(id, { proof: "NONE", reason: "  " }), { code: "DELIVERY_PROOF_MISSING", details: { reason: expect.any(Array) } });
    // A file of another record proves nothing about this one.
    const elsewhere = await scan("00000000-0000-4000-8000-000000000001");
    await refused(() => deliver(id, { proof: "SIGNED_COPY", signatureVaultId: elsewhere }), { code: "NOT_FOUND" });
    expect((await notes.get(c, id)).status).toBe("ISSUED");
  }));

  test("signed on paper: the receipt points to the note and opens it", isolated(async () => {
    const dossierId = await file();
    const id = await onItsWay(dossierId);
    expect(await deliver(id, { proof: "SIGNED_COPY", signatureVaultId: await scan(id) })).toMatchObject({ status: "DELIVERED", proof: "SIGNED" });
    const receipt = await receive(await order(dossierId), id);
    expect(receipt.delivery_note).toMatchObject({ delivery_note_id: id, ref: expect.any(String), proof: "SIGNED" });
    // The goods never came to us, so there is nothing to put in the warehouse.
    await refused(() => receipts.sendToWarehouse(c, { id: receipt.grn_id, actor }), { code: "DELIVERED_TO_CLIENT" });
  }));

  test("confirmed by the client's message: it reads as not signed, and the receipt takes it", isolated(async () => {
    const dossierId = await file();
    const id = await onItsWay(dossierId);
    const message = await scan(id, "message.png");
    expect(await deliver(id, { proof: "CLIENT_MESSAGE", messageVaultId: message, reason: "They confirmed by email" }))
      .toMatchObject({ status: "DELIVERED", proof: "MESSAGE", proof_vault_id: message, proof_reason: "They confirmed by email" });
    expect((await bench.page("DELIVERY_NOTE", id)).html).toMatch(/Delivered, not signed/i);
    expect((await receive(await order(dossierId), id)).delivery_note).toMatchObject({ proof: "MESSAGE" });
  }));

  test("a reason alone is not a proof: refused, until the signed copy is added", isolated(async () => {
    const dossierId = await file();
    const id = await onItsWay(dossierId);
    const po = await order(dossierId);
    // On its way, nobody has it yet.
    await refused(() => receive(po, id), { code: "DELIVERY_NOTE_NOT_SIGNED" });
    expect(await deliver(id, { proof: "NONE", reason: "The driver has the signed copy" })).toMatchObject({ status: "DELIVERED", proof: "NONE" });
    await refused(() => receive(po, id), { code: "DELIVERY_NOTE_NOT_SIGNED" });
    expect(await receipts.deliveryNotes(c, { poId: po })).toMatchObject([{ delivery_note_id: id, accepted: false }]);

    const receipt = await receive(po);
    const copy = await scan(id);
    const signed = await notes.addSignedCopy(c, { id, signatureVaultId: copy, receivedByName: "Paul Eko", actor });
    expect(signed).toMatchObject({ proof: "SIGNED", signature_vault_id: copy, received_by_name: "Paul Eko", proof_reason: "The driver has the signed copy" });
    await refused(() => notes.addSignedCopy(c, { id, signatureVaultId: copy, actor }), { code: "ALREADY_SIGNED" });
    expect((await bench.page("DELIVERY_NOTE", id)).html).not.toMatch(/not signed/i);

    // Recorded before the copy came back, the receipt takes it afterwards.
    expect(await receipts.linkDeliveryNote(c, { id: receipt.grn_id, deliveryNoteId: id, actor })).toMatchObject({ delivery_note: { delivery_note_id: id } });
    expect(await receipts.linkDeliveryNote(c, { id: receipt.grn_id, deliveryNoteId: null, actor })).toMatchObject({ delivery_note: null });
  }));

  test("the client signs online after somebody said it was delivered: the signature counts, the day stays", isolated(async () => {
    const id = await onItsWay(await file());
    await deliver(id, { proof: "NONE", reason: "They sign tomorrow", receivedAt: null });
    const before = await notes.get(c, id);
    const { request_id: requestId } = await one(
      "INSERT INTO signature_request (entity_ref, doc_type, content_hash, allowed_presets, created_by) VALUES ($1, 'DELIVERY_NOTE', 'x', '{STAMP}', $2) RETURNING request_id",
      [`delivery_note:${id}`, (await boss.colleague("asked")).user_id]);
    await notes.deliveredOnline(c, { id, requestId, signedByName: "Awa Njoya", signedAt: new Date(), reservations: "One crate wet" });
    expect(await notes.get(c, id)).toMatchObject({ proof: "SIGNED", reservations: "One crate wet", received_at: before.received_at });
    // Signed, it is settled: another answer changes nothing.
    expect(await notes.deliveredOnline(c, { id, requestId, signedByName: "Somebody Else", signedAt: new Date() })).toBeNull();
  }));

  test("a note of another file, or an order with no file, is refused", isolated(async () => {
    const theirs = await onItsWay(await file());
    await deliver(theirs, { proof: "SIGNED_COPY", signatureVaultId: await scan(theirs) });
    await refused(async () => receive(await order(await file()), theirs), { code: "NOT_FOUND" });
    await refused(async () => receive(await order(null), theirs), { code: "NOT_FOUND" });
  }));

  test("one delivered before this, with no copy, reads as before and is refused until the copy is added", isolated(async () => {
    const dossierId = await file();
    const id = await onItsWay(dossierId);
    await c.query("UPDATE delivery_note SET status = 'DELIVERED', received_by_name = 'Awa Njoya', received_at = now() WHERE delivery_note_id = $1", [id]);
    expect(await notes.get(c, id)).toMatchObject({ status: "DELIVERED", proof: null });
    expect((await bench.page("DELIVERY_NOTE", id)).html).not.toMatch(/not signed/i);
    const po = await order(dossierId);
    await refused(() => receive(po, id), { code: "DELIVERY_NOTE_NOT_SIGNED" });
    await notes.addSignedCopy(c, { id, signatureVaultId: await scan(id), actor });
    expect((await receive(po, id)).delivery_note).toMatchObject({ proof: "SIGNED" });
  }));
});
