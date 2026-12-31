"use strict";

/**
 * What the page of one purchase order needs from the server (APP-51): whose
 * turn it is, what may be done next, and why it was refused. Against REAL
 * Postgres.
 *
 * Before: an order its approval chain refused stayed Issued. Nobody could
 * correct it, nothing said it was refused, and whoever holds the approve right
 * could then approve it as if the refusal had never happened. And an order
 * reopened, changed and issued again kept printing the supplier and the net to
 * pay of the first time.
 *
 * One transaction, rolled back. Needs DATABASE_URL and TEST_ENTITY_ID.
 */

const { clientPapers } = require("./helpers/client-papers");
const chains = require("./helpers/approval-chain");
const lastApprover = require("./helpers/last-approver");

const hasDb = !!process.env.DATABASE_URL && !!process.env.TEST_ENTITY_ID;
const d = hasDb ? describe : describe.skip;

d("the page of one purchase order (real Postgres)", () => {
  const bench = clientPapers();
  const { isolated, one, tag, ENTITY, today } = bench;
  const boss = lastApprover(() => c, bench);
  const { refused, passed } = boss;
  const { chainOn, waiting, answer } = chains(() => c, () => boss.person);
  let c;
  let orders;
  let receipts;
  let ops;
  let supplier;
  let other;

  const ref = (id) => `purchase_order:${id}`;
  const read = (id) => orders.get(c, id);
  const move = (id, to, more = {}) => orders.transition(c, { poId: id, to, entityId: ENTITY, date: today, actor: ops, ...more });
  const newSupplier = async (name, address) => (await one(
    `INSERT INTO supplier_master (name, address, registration_status, verification_status, avl_status)
     VALUES ($1, $2, 'ACTIVE', 'VERIFIED', 'APPROVED') RETURNING supplier_id`, [`${name} ${tag}`, address],
  )).supplier_id;
  async function drafted(more = {}) {
    const po = await orders.createDraft(c, {
      supplierId: supplier, currency: "XAF", noRequestReason: "URGENT", adv_paid: 0, air_rate: 0,
      items: [{ label: "Tyres", qty: 2, unit_price: 50000 }], actor: ops, ...more,
    });
    return po.po_id;
  }
  async function issued() {
    const id = await drafted();
    await move(id, "ISSUED_LOCKED");
    return id;
  }

  beforeAll(async () => {
    ({ c } = await bench.open());
    const at = (p) => require(`../../src/modules/${p}`);
    orders = at("procurement/purchase_order/purchase_order.service");
    receipts = at("procurement/goods_received/goods_received.service");
    jest.spyOn(at("notification/notification.service"), "notify").mockResolvedValue({ sent: true });
    // Approving is signing; that check has its own suite (approver-signs).
    jest.spyOn(at("vault/document_signature/signing-proof.service"), "settle")
      .mockResolvedValue({ assurance: "AES_PASSKEY", otpChallengeId: null, passkeyCredentialId: "integration-test" });
    await boss.hired();
    ops = await boss.colleague("ops");
    supplier = await newSupplier("Example Supplies", "1 First Street");
    other = await newSupplier("Second Supplies", null);
  }, 60000);
  afterAll(bench.close);

  test("refused by its approval chain, it is a draft again and says who refused it and why", isolated(async () => {
    await chainOn("po.issued");
    const id = await issued();
    await answer(ref(id), "reject", "The price is not the one agreed");

    const back = await read(id);
    expect(back).toMatchObject({ status: "DRAFT", refusal: { by: `Boss ${tag}`, note: "The price is not the one agreed" } });
    expect(back.refusal.at).toBeTruthy();
    expect(await waiting(ref(id))).toBeUndefined();
    // Nobody approves over a refusal: it is corrected and issued again first.
    await refused(() => move(id, "APPROVED_LOCKED", { actor: boss.person }), { code: "BAD_STATE" });

    await passed(ref(id));
    await orders.updateDraft(c, { poId: id, items: [{ label: "Tyres", qty: 2, unit_price: 45000 }], actor: ops });
    await move(id, "ISSUED_LOCKED");
    // The same paper, asked again, with nothing left of the refusal.
    expect(await read(id)).toMatchObject({ status: "ISSUED_LOCKED", refusal: null });
    expect(await waiting(ref(id))).toBeTruthy();
  }));

  test("it takes its number when it is approved, and keeps it for life (D1)", isolated(async () => {
    const sendable = require("../../src/modules/documents/template/template.sendable");
    const { loadRecord } = require("../../src/modules/documents/template/template.service");
    const sent = async (id) => sendable.refusal(c, { docType: "PURCHASE_ORDER", recordId: id, rec: await loadRecord(c, "PURCHASE_ORDER", id) });
    await chainOn("po.issued");
    const id = await issued();
    // It waits for its approval under the name of its supplier, for the company it was issued for.
    expect(await read(id)).toMatchObject({ status: "ISSUED_LOCKED", doc_number: null, issues_for: { entity_id: ENTITY } });
    expect(await sent(id)).toMatchObject({ code: "ORDER_NOT_ISSUED" });
    await answer(ref(id), "reject", "Too many");
    expect((await read(id)).doc_number).toBeNull();
    await passed(ref(id));
    await move(id, "ISSUED_LOCKED");
    await answer(ref(id), "approve");
    const { doc_number: number, entity_id: company } = await read(id);
    expect(number).toMatch(/PO/);
    expect(company).toBe(ENTITY);
    expect(await sent(id)).toBeNull();

    // Unlocked, corrected and approved again, it is the same paper.
    await orders.unlockTransition(c, { poId: id, action: "REQUEST_UNLOCK", reason: "Wrong price", actor: ops });
    await orders.unlockTransition(c, { poId: id, action: "UNLOCK", actor: boss.person });
    expect((await read(id)).doc_number).toBe(number);
    await passed(ref(id));
    await move(id, "ISSUED_LOCKED");
    await answer(ref(id), "approve");
    expect(await read(id)).toMatchObject({ status: "APPROVED_LOCKED", doc_number: number });
  }));

  test("one numbered when it was issued, before that rule, keeps its number", isolated(async () => {
    const id = await issued();
    await c.query("UPDATE purchase_order SET doc_number = $2 WHERE po_id = $1", [id, `PO-OLD-${tag}`]);
    await move(id, "APPROVED_LOCKED", { actor: boss.person });
    expect((await read(id)).doc_number).toBe(`PO-OLD-${tag}`);
  }));

  test("with no chain it is refused on its own page, with a reason", isolated(async () => {
    const id = await issued();
    await refused(() => move(id, "DRAFT", { actor: boss.person }), { code: "REASON_REQUIRED" });
    await refused(() => move(id, "DRAFT", { actor: boss.person, reason: "  " }), { code: "REASON_REQUIRED" });
    await move(id, "DRAFT", { actor: boss.person, reason: "Wrong quantity" });
    expect(await read(id)).toMatchObject({ status: "DRAFT", refusal: { by: `Boss ${tag}`, note: "Wrong quantity" } });
    expect(await waiting(ref(id))).toBeUndefined();
    const trail = await one("SELECT after_json FROM immutable_ledger WHERE entity_ref = $1 AND action = 'purchase_order.rejected'", [ref(id)]);
    expect(trail.after_json).toMatchObject({ status: "DRAFT", reason: "Wrong quantity" });
  }));

  test("while a chain decides it, nobody refuses it past the chain", isolated(async () => {
    await chainOn("po.issued");
    const id = await issued();
    await refused(() => move(id, "DRAFT", { actor: boss.person, reason: "No" }), { code: "APPROVAL_PENDING" });
    expect((await read(id)).status).toBe("ISSUED_LOCKED");
  }));

  test("it says what may be done next, and nothing the server would refuse", isolated(async () => {
    const id = await drafted();
    const next = async () => {
      const { allowed_transitions: moves, allowed_unlock: unlock } = await read(id);
      return [moves, unlock];
    };
    expect(await next()).toEqual([["ISSUED_LOCKED", "CANCELLED"], []]);
    await move(id, "ISSUED_LOCKED");
    expect(await next()).toEqual([["APPROVED_LOCKED", "DRAFT", "CANCELLED"], []]);
    await move(id, "APPROVED_LOCKED", { actor: boss.person });
    expect(await next()).toEqual([["CLOSED", "CANCELLED"], ["REQUEST_UNLOCK"]]);
    await orders.unlockTransition(c, { poId: id, action: "REQUEST_UNLOCK", reason: "Wrong price", actor: ops });
    expect(await next()).toEqual([[], ["UNLOCK", "DENY_UNLOCK"]]);
    // Only the answer to the request moves it from here.
    await refused(() => move(id, "APPROVED_LOCKED", { actor: boss.person }), { code: "BAD_STATE" });
    await refused(() => move(id, "DRAFT", { actor: boss.person, reason: "No" }), { code: "BAD_STATE" });
    await orders.unlockTransition(c, { poId: id, action: "DENY_UNLOCK", actor: boss.person });
    // Goods came: what arrived is neither cancelled nor written again.
    await receipts.record(c, { poId: id, date: today, lines: [{ label: "Tyres", received: 1 }], actor: ops });
    expect(await next()).toEqual([["CLOSED"], []]);
  }));

  test("a chain that waits is the only way to approve or refuse it", isolated(async () => {
    await chainOn("po.issued");
    const id = await issued();
    expect((await read(id)).allowed_transitions).toEqual(["CANCELLED"]);
  }));

  test("issued again, it prints the supplier and the net to pay of today", isolated(async () => {
    const id = await issued();
    expect(await read(id)).toMatchObject({ supplier_name: `Example Supplies ${tag}`, supplier_address: "1 First Street", net_payable: "100000.00" });
    await move(id, "DRAFT", { actor: boss.person, reason: "Another supplier" });
    await orders.updateDraft(c, { poId: id, patch: { supplier_id: other }, items: [{ label: "Tyres", qty: 2, unit_price: 40000 }], actor: ops });
    await move(id, "ISSUED_LOCKED");
    // The second supplier has no address: the first one's is not theirs.
    expect(await read(id)).toMatchObject({ supplier_name: `Second Supplies ${tag}`, supplier_address: null, net_payable: "80000.00" });
  }));

  test("it is issued for the company of its file when nobody names one", isolated(async () => {
    const { dossierId, ref: fileRef } = await bench.newFile("SEA_FREIGHT_IMPORT", {});
    const id = await drafted({ dossierId });
    const company = await one("SELECT entity_id, legal_name AS name FROM corporate_entity WHERE entity_id = $1", [ENTITY]);
    expect(await read(id)).toMatchObject({ dossier_ref: fileRef, issues_for: { entity_id: ENTITY, name: company.name } });
    await move(id, "ISSUED_LOCKED", { entityId: null });
    expect(await read(id)).toMatchObject({ status: "ISSUED_LOCKED", entity_id: ENTITY, issues_for: { entity_id: ENTITY } });
  }));

  test("a new order names its supplier before it is issued", isolated(async () => {
    expect((await read(await drafted())).supplier).toMatchObject({ supplier_id: supplier, name: `Example Supplies ${tag}` });
  }));
});
