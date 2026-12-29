"use strict";

/**
 * A deposit invoice, a cash advance and a procedure are signed on their own page
 * (SIG-08, owner decision D5: any kind of paper, internal ones too, carries the
 * check code once it is signed; a draft never does). Each had a box for our
 * signature, and none could be signed.
 *
 * One transaction, rolled back. Needs DATABASE_URL and TEST_ENTITY_ID.
 */

const { clientPapers } = require("./helpers/client-papers");
const lastApprover = require("./helpers/last-approver");

const hasDb = !!process.env.DATABASE_URL && !!process.env.TEST_ENTITY_ID;
const d = hasDb ? describe : describe.skip;

d("the papers signed on their own page (real Postgres)", () => {
  const bench = clientPapers();
  const { isolated, one, ENTITY, today } = bench;
  const boss = lastApprover(() => c, bench);
  const { hasCode, printed, refused, assertCode } = boss;
  const at = (p) => require(`../../src/modules/${p}`);
  let c;
  let sops;
  let deposits;

  /** Their page offers Sign, they press it and confirm with their password. */
  async function sign(docType, id) {
    const { ref, to_sign: offered } = await at("documents/template/template.view").summary(c, { docType, recordId: id });
    expect(offered).toBe(true);
    expect(hasCode(await printed(docType, id))).toBe(false);
    const { proof } = await boss.confirms();
    const settled = await at("vault/document_signature/signing-proof.service").settle(c, { actor: boss.person, docType, entityRef: ref, proof });
    await at("vault/document_signature/document_signature.service").signInternal(c, {
      entityRef: ref, docType, presetCode: "STAMP", actor: boss.person, language: "en", settled, signReason: "REVIEWED_ACCEPTED",
    });
    expect((await at("documents/template/template.view").summary(c, { docType, recordId: id })).to_sign).toBe(false);
    return assertCode(docType, id);
  }

  beforeAll(async () => {
    ({ c } = await bench.open());
    sops = at("hr/sop_onboarding/sop_onboarding.service");
    deposits = at("finance/deposit_invoice/deposit_invoice.service");
    await boss.hired();
  }, 60000);
  afterAll(bench.close);

  test("a deposit invoice: paid later, it is the same paper; cancelled, it no longer is", isolated(async () => {
    const file = await bench.newFile("SEA_FREIGHT_IMPORT", {});
    const { deposit_invoice_id: id } = await deposits.issue(c, { dossierId: file.dossierId, amount: 500000, actor: boss.person });
    const { said } = await sign("DEPOSIT_INVOICE", id);
    // The check page is public: the client is not named there.
    expect(Object.keys(said)).not.toContain("party");

    await isolated(async () => {
      await at("finance/proforma/proforma.service").recordPayment(c, {
        entityId: ENTITY, ...file, amount: 500000, entryDate: today, sourceDocRef: "slip", depositInvoiceId: id, actor: bench.actor });
      await assertCode("DEPOSIT_INVOICE", id);
      expect(await printed("DEPOSIT_INVOICE", id)).toMatch(/PAID/);
    })();

    await deposits.cancel(c, { id, reason: "Asked twice", actor: boss.person });
    expect((await boss.signed(`deposit_invoice:${id}`))[0].status).toBe("AMENDED");
    expect(await printed("DEPOSIT_INVOICE", id)).toMatch(/CANCELLED/);
  }));

  test("a cash advance: what comes back later does not change what was signed", isolated(async () => {
    const { regie_advance_id: id } = await one(
      "INSERT INTO regie_advance (holder_user_id, amount, issued_on, state, doc_number, entity_id) VALUES ($1, 150000, $2, 'ISSUED', $3, $4) RETURNING regie_advance_id",
      [(await boss.colleague("holder")).user_id, today, `REG-${bench.tag}`, ENTITY]);
    await sign("REGIE_ADVANCE", id);
    await c.query("UPDATE regie_advance SET justified_amount = 100000, state = 'PARTIALLY_JUSTIFIED' WHERE regie_advance_id = $1", [id]);
    await assertCode("REGIE_ADVANCE", id);
  }));

  test("a procedure: signed, its words change in the next version, which is signed again", isolated(async () => {
    const actor = boss.person;
    const { sop_document_id: id } = await sops.create(c, { data: { title: "Gate Checks", body_md: "## Steps\nStop the truck.", scope: "COMPANY", effective_on: "2026-01-01" }, actor });
    await sign("SOP_DOCUMENT", id);

    expect((await sops.get(c, id)).signed).toBe(true);
    await refused(() => sops.update(c, { id, patch: { body_md: "## Steps\nLet it in." }, actor }), { code: "PAPER_SIGNED", message: expect.stringContaining("New Version") });
    await refused(() => sops.draft(c, { id, input: { replace: true }, actor }), { code: "PAPER_SIGNED" });
    // When it is looked at again is a date in a diary, not what it says.
    await sops.update(c, { id, patch: { review_on: "2027-06-01" }, actor });
    await assertCode("SOP_DOCUMENT", id);

    const next = await sops.newVersion(c, { id, actor });
    expect(next.signed).toBe(false);
    await sops.update(c, { id: next.sop_document_id, patch: { body_md: "## Steps\nLet it in." }, actor });
    await sign("SOP_DOCUMENT", next.sop_document_id);
  }));

  test("a procedure with no words, or replaced, is not offered to anybody to sign", isolated(async () => {
    const { sop_document_id: id } = await sops.create(c, { data: { title: "Not Written Yet", scope: "COMPANY" }, actor: boss.person });
    const offered = async () => (await at("documents/template/template.view").summary(c, { docType: "SOP_DOCUMENT", recordId: id })).to_sign;
    expect(await offered()).toBe(false);
    await sops.update(c, { id, patch: { body_md: "Stop the truck." }, actor: boss.person });
    expect(await offered()).toBe(true);
    await sops.newVersion(c, { id, actor: boss.person });
    expect(await offered()).toBe(false);
  }));
});
