"use strict";

/**
 * Whoever approves a paper last signs it (SIG-08, owner decision of 29/12/2026:
 * "approving every submitted document should get the signature, more like the
 * final approver in case there are several approvers in the chain").
 *
 * Approving an invoice, a purchase order or a purchase request signed nothing,
 * and no screen let anybody sign one, so those papers never printed a code.
 *
 * One transaction, rolled back. Needs DATABASE_URL and TEST_ENTITY_ID.
 */

const { clientPapers } = require("./helpers/client-papers");
const chains = require("./helpers/approval-chain");
const lastApprover = require("./helpers/last-approver");

const hasDb = !!process.env.DATABASE_URL && !!process.env.TEST_ENTITY_ID;
const d = hasDb ? describe : describe.skip;
const dayFirst = (iso) => iso.split("-").reverse().join("/");

d("the last approver signs what they approve (real Postgres)", () => {
  const bench = clientPapers();
  const { isolated, one, tag, ENTITY, today } = bench;
  const boss = lastApprover(() => c, bench);
  const { PASSWORD, hasCode, printed, refused, signed, assertCode } = boss;
  const person = { boss: boss.person };
  const { chainOn, waiting } = chains(() => c, () => person.boss);
  let c;
  let orders;
  let requests;
  let workflow;
  let proofs;
  let signatures;
  let supplier;

  /** Press Approve, as the boss or as `who`, with this password when one is given. */
  async function approve(entityRef, { password = null, who = person.boss } = {}) {
    const { approval_task_id: approvalTaskId } = await waiting(entityRef);
    const req = { body: password ? { proof: { password } } : {}, user: { user_id: who.user_id }, identityDb: (fn) => fn(c) };
    return workflow.actApproval(c, { approvalTaskId, action: "approve", actor: { ...who, is_ceo: true }, proof: await proofs.fromRequest(req) });
  }

  beforeAll(async () => {
    ({ c } = await bench.open());
    const at = (p) => require(`../../src/modules/${p}`);
    orders = at("procurement/purchase_order/purchase_order.service");
    requests = at("procurement/purchase_request/purchase_request.service");
    workflow = at("workflow/workflow.service");
    proofs = at("vault/document_signature/signing-proof.service");
    signatures = at("vault/document_signature/document_signature.service");
    jest.spyOn(at("notification/notification.service"), "notify").mockResolvedValue({ sent: true });

    await boss.hired();
    for (const who of ["ops", "first"]) person[who] = await boss.colleague(who);
    ({ supplier_id: supplier } = await one("INSERT INTO supplier_master (name, registration_status, verification_status, avl_status) VALUES ($1, 'ACTIVE', 'VERIFIED', 'APPROVED') RETURNING supplier_id", [`Example Supplies ${tag}`]));
    for (const key of ["invoice.issued", "po.issued", "pr.submitted"]) await chainOn(key);
  }, 60000);
  afterAll(bench.close);

  const issued = async () => {
    const po = await orders.createDraft(c, { supplierId: supplier, currency: "XAF", noRequestReason: "URGENT", items: [{ label: "Tyres", qty: 2, unit_price: 50000 }], actor: person.ops });
    await orders.transition(c, { poId: po.po_id, to: "ISSUED_LOCKED", entityId: ENTITY, date: today, actor: person.ops });
    return po.po_id;
  };

  test("a purchase order", isolated(async () => {
    const id = await issued();
    const ref = `purchase_order:${id}`;
    // Not approved yet: no code on it.
    expect(hasCode(await printed("PURCHASE_ORDER", id))).toBe(false);
    // Without a confirmation nothing happens: it still waits.
    await refused(() => approve(ref), { code: "SIGNING_PROOF_REQUIRED", status: 428, details: { doc_type: "PURCHASE_ORDER", entity_ref: ref } });
    expect(await waiting(ref)).toBeTruthy();
    expect((await orders.get(c, id)).status).toBe("ISSUED_LOCKED");

    const out = await approve(ref, { password: PASSWORD });
    expect(out.dispatch.result.signed).toBe(true);
    expect((await orders.get(c, id)).status).toBe("APPROVED_LOCKED");
    const { said } = await assertCode("PURCHASE_ORDER", id);
    expect(said).toMatchObject({ number: out.dispatch.result.doc_number, date: dayFirst(today) });
  }));

  test("a purchase request, an internal paper", isolated(async () => {
    const pr = await requests.createDraft(c, { justification: "Before the high season", lines: [], actor: person.ops });
    const ref = `purchase_request:${pr.pr_id}`;
    // No screen says for which company it is.
    await requests.transition(c, { id: pr.pr_id, to: "SUBMITTED", date: today, actor: person.ops });
    await refused(() => approve(ref), { code: "SIGNING_PROOF_REQUIRED" });
    expect((await approve(ref, { password: PASSWORD })).dispatch.result.signed).toBe(true);
    expect((await requests.get(c, pr.pr_id)).status).toBe("APPROVED");
    const { said } = await assertCode("PURCHASE_REQUEST", pr.pr_id);
    // Who asked, and why, stay inside: the check page is public.
    expect(said).toEqual({ number: expect.stringMatching(/PR/), date: dayFirst(today), line_count: "0", total: "0 XAF" });
  }));

  test("an invoice, on the number it takes when it is posted", isolated(async () => {
    const id = await bench.draftInvoice(await bench.newFile("SEA_FREIGHT_IMPORT", {}));
    const invoices = require("../../src/modules/finance/final_invoice/final_invoice.service");
    await invoices.submit(c, { invoiceId: id, entryDate: today, actor: person.ops });
    await refused(() => approve(`invoice:${id}`), { code: "SIGNING_PROOF_REQUIRED", details: { doc_type: "FINAL_INVOICE" } });
    expect((await invoices.get(c, id)).status).toBe("SUBMITTED_FOR_APPROVAL");
    expect((await approve(`invoice:${id}`, { password: PASSWORD })).dispatch.result.signed).toBe(true);
    const { doc_number: number, status } = await invoices.get(c, id);
    expect(status).toBe("POSTED_LOCKED");
    expect((await assertCode("FINAL_INVOICE", id)).said.number).toBe(number);
  }));

  test("of two approvers, only the last one signs", isolated(async () => {
    await c.query(
      `INSERT INTO workflow_step (workflow_id, step_seq, step_kind)
       SELECT w.workflow_id, 2, 'APPROVE' FROM workflow w JOIN event_type e USING (event_type_id) WHERE w.is_active AND e.key = 'po.issued'`,
    );
    const id = await issued();
    const ref = `purchase_order:${id}`;
    expect(await approve(ref, { who: person.first })).toMatchObject({ advanced: true });
    expect(await signed(ref)).toEqual([]);
    await approve(ref, { password: PASSWORD });
    await assertCode("PURCHASE_ORDER", id);
  }));

  test("a company that does not sign in the app approves as before, and prints no code", isolated(async () => {
    await c.query("UPDATE feature_state SET state = 'off' WHERE feature_key = 'signatures'");
    const id = await issued();
    await approve(`purchase_order:${id}`);
    expect((await orders.get(c, id)).status).toBe("APPROVED_LOCKED");
    expect(await signed(`purchase_order:${id}`)).toEqual([]);
    expect(hasCode(await printed("PURCHASE_ORDER", id))).toBe(false);
  }));

  test("one approved before this is signed on its own page, once", isolated(async () => {
    const toSign = async (id) => (await require("../../src/modules/documents/template/template.view").summary(c, { docType: "PURCHASE_ORDER", recordId: id })).to_sign;
    await c.query("UPDATE feature_state SET state = 'off' WHERE feature_key = 'signatures'");
    const id = await issued();
    await approve(`purchase_order:${id}`);
    expect(await toSign(id)).toBe(false);
    await c.query("UPDATE feature_state SET state = 'on' WHERE feature_key = 'signatures'");
    expect(await toSign(await issued())).toBe(false);
    expect(await toSign(id)).toBe(true);

    const paper = { docType: "PURCHASE_ORDER", entityRef: `purchase_order:${id}`, actor: { ...person.boss, is_ceo: true } };
    const settled = await proofs.settle(c, { ...paper, proof: await proofs.fromRequest({ body: { proof: { password: PASSWORD } }, user: person.boss, identityDb: (fn) => fn(c) }) });
    await signatures.signInternal(c, { ...paper, settled, signReason: "REVIEWED_ACCEPTED" });
    expect(await toSign(id)).toBe(false);
    await assertCode("PURCHASE_ORDER", id);
  }));

  test("with no chain, whoever approves on the order itself signs it", isolated(async () => {
    await c.query("UPDATE workflow SET is_active = false");
    const id = await issued();
    const press = async (password) => {
      const req = { body: password ? { proof: { password } } : {}, user: { user_id: person.boss.user_id }, identityDb: (fn) => fn(c) };
      return orders.transition(c, { poId: id, to: "APPROVED_LOCKED", actor: person.boss, proof: await proofs.fromRequest(req) });
    };
    await refused(() => press(null), { code: "SIGNING_PROOF_REQUIRED" });
    await press(PASSWORD);
    await assertCode("PURCHASE_ORDER", id);
  }));
});
