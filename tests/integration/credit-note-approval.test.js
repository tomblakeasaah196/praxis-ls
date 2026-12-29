"use strict";

/**
 * A credit note has no effect until it is approved, and whoever approves it
 * signs it (SIG-08, owner decisions of 29/12/2026: "build an approval chain for
 * all of them so they get submitted and are approved too"; "a credit note, bank
 * letter or reminder has no effect until it is approved").
 *
 * One person with the right to approve invoices numbered it, put it in the
 * books and took it off what the client owes, on their own and unsigned.
 *
 * One transaction, rolled back. Needs DATABASE_URL and TEST_ENTITY_ID.
 */

const { clientPapers } = require("./helpers/client-papers");
const chains = require("./helpers/approval-chain");
const lastApprover = require("./helpers/last-approver");
const { ownerFile } = require("./helpers/owner-file");

const hasDb = !!process.env.DATABASE_URL && !!process.env.TEST_ENTITY_ID;
const d = hasDb ? describe : describe.skip;
const EVENT = "credit_note.submitted";

d("a credit note is approved before it counts (real Postgres)", () => {
  const bench = clientPapers();
  const { isolated, one, ENTITY, today, credited } = bench;
  const owner = ownerFile(bench);
  const boss = lastApprover(() => c, bench);
  const { chainOn, waiting } = chains(() => c, () => boss.person);
  const ref = (id) => `credit_note:${id}`;
  let c;
  let credits;
  let workflow;
  let view;
  let ops;

  /** Decide it, as the boss signing with their password when one is asked. */
  const decide = async (id, action, more = {}) => {
    const out = await workflow.actApproval(c, {
      approvalTaskId: (await waiting(ref(id))).approval_task_id, action, actor: { ...boss.person, is_ceo: true }, ...more,
    });
    await boss.passed(ref(id));
    return out;
  };
  const owed = async (invoiceId) => Number((await one(
    `SELECT ${require("../../src/shared/finance/invoice-owed.sql").owedSql("i")} AS owed FROM invoice i WHERE i.invoice_id = $1`, [invoiceId])).owed);
  const entries = async () => Number((await one("SELECT count(*)::int AS n FROM journal_entry")).n);
  const paper = (id) => view.summary(c, { docType: "CREDIT_NOTE", recordId: id });

  /** A draft against a posted invoice, and that invoice. */
  async function drafted(amount = 10000) {
    const invoiceId = await bench.invoiced(await bench.newFile("SEA_FREIGHT_IMPORT", {}));
    const fee = (await one("SELECT dictionary_item_id FROM invoice_line WHERE invoice_id = $1", [invoiceId])).dictionary_item_id;
    const note = await credits.createDraft(c, { entityId: ENTITY, reversesInvoiceId: invoiceId, lines: [{ dictionary_item_id: fee, label: "Billed too much", amount }], actor: ops });
    return { id: note.invoice_id, invoiceId };
  }

  beforeAll(async () => {
    const on = await bench.open();
    ({ c } = on);
    await owner.open(on);
    const at = (p) => require(`../../src/modules/${p}`);
    credits = at("finance/credit_note/credit_note.service");
    workflow = at("workflow/workflow.service");
    view = at("documents/template/template.view");
    jest.spyOn(at("notification/notification.service"), "notify").mockResolvedValue({ sent: true });
    await boss.hired();
    ops = await boss.colleague("ops");
  }, 60000);
  afterAll(bench.close);

  test("the client's deposit goes back to them when it is approved, not when it is submitted (INV-30)", isolated(async () => {
    await chainOn(EVENT);
    const file = await owner.acceptedFile();
    await owner.pay(file, 9000000);
    const invoiceId = await owner.bill(file);
    const note = await credits.createDraft(c, {
      entityId: ENTITY, reversesInvoiceId: invoiceId, actor: ops,
      lines: owner.lines().map((l) => ({ dictionary_item_id: l.dictionary_item_id, label: l.label, amount: l.unit_price })),
    });
    await credits.submit(c, { creditNoteId: note.invoice_id, entryDate: today, actor: ops });
    expect(await owner.accounts(file.clientId)).toEqual({ owes: owner.TOTAL - 9000000, held: 0 });

    await decide(note.invoice_id, "approve", await boss.confirms());
    expect(await owner.accounts(file.clientId)).toEqual({ owes: 0, held: 9000000 });
  }));

  test("submitted, it takes nothing off the invoice; approved, it is posted, numbered and signed", isolated(async () => {
    await chainOn(EVENT);
    const { id, invoiceId } = await drafted();
    const [before, booked] = [await owed(invoiceId), await entries()];

    // Posting it by hand would be one person doing what the chain asks of its approver.
    expect((await credits.previewTotals(c, { creditNoteId: id })).needs_approval).toBe(true);
    await boss.refused(() => credits.post(c, { creditNoteId: id, entryDate: today, actor: ops }), { code: "NEEDS_APPROVAL", status: 409 });

    await credits.submit(c, { creditNoteId: id, entryDate: today, actor: ops });
    expect(await credits.get(c, id)).toMatchObject({ status: "SUBMITTED_FOR_APPROVAL", doc_number: null, entry_id: null });
    expect([await owed(invoiceId), await entries()]).toEqual([before, booked]);
    expect(await paper(id)).toMatchObject({ draft: true, to_sign: false, approval: { state: "WAITING" } });
    expect((await paper(id)).unsendable).toBeTruthy();
    expect(boss.hasCode(await boss.printed("CREDIT_NOTE", id))).toBe(false);
    await boss.refused(() => credits.updateDraft(c, { creditNoteId: id, lines: [], actor: ops }), { code: "LOCKED" });

    await boss.refused(() => decide(id, "approve"), { code: "SIGNING_PROOF_REQUIRED", status: 428, details: { doc_type: "CREDIT_NOTE", entity_ref: ref(id) } });
    const out = await decide(id, "approve", await boss.confirms());
    expect(out.dispatch.result.signed).toBe(true);
    const posted = await credits.get(c, id);
    expect(posted).toMatchObject({ status: "POSTED_LOCKED", doc_number: expect.any(String) });
    // 10,000 with its VAT, off what the client owes.
    expect(await owed(invoiceId)).toBe(before - 11925);
    const { said } = await boss.assertCode("CREDIT_NOTE", id);
    expect(said).toMatchObject({ number: posted.doc_number, original_ref: posted.original_number });
    expect((await paper(id)).approval).toBeNull();
    // Decided once: nothing waits, and it is not posted a second time.
    expect(await waiting(ref(id))).toBeUndefined();
    expect(await credits.postApproved(c, { id, actor: boss.person })).toBeNull();
    expect(await entries()).toBe(booked + 1);
  }));

  test("refused, it is a draft again with the reason on its page, and is submitted again", isolated(async () => {
    await chainOn(EVENT);
    const { id, invoiceId } = await drafted();
    const before = await owed(invoiceId);
    await credits.submit(c, { creditNoteId: id, entryDate: today, actor: ops });
    await decide(id, "reject", { note: "The wrong charge" });
    expect((await credits.get(c, id)).status).toBe("DRAFT");
    expect((await paper(id)).approval).toMatchObject({ state: "REFUSED", note: "The wrong charge", by: `Boss ${bench.tag}` });
    expect(await owed(invoiceId)).toBe(before);

    await credits.updateDraft(c, { creditNoteId: id, lines: [{ label: "Less", dictionary_item_id: (await one("SELECT dictionary_item_id FROM invoice_line WHERE invoice_id = $1", [id])).dictionary_item_id, amount: 5000 }], actor: ops });
    await credits.submit(c, { creditNoteId: id, entryDate: today, actor: ops });
    await decide(id, "approve", await boss.confirms());
    expect((await credits.get(c, id)).status).toBe("POSTED_LOCKED");
  }));

  test("what posting would refuse is refused before anybody is asked", isolated(async () => {
    await chainOn(EVENT);
    const { id } = await drafted(900000);
    await boss.refused(() => credits.submit(c, { creditNoteId: id, entryDate: today, actor: ops }), { code: "CREDIT_ABOVE_INVOICE" });
    expect(await waiting(ref(id))).toBeUndefined();
    const fine = await drafted();
    await boss.refused(() => credits.submit(c, { creditNoteId: fine.id, entryDate: "2035-06-15", actor: ops }), { status: 422 });
    expect((await credits.get(c, fine.id)).status).toBe("DRAFT");
  }));

  test("two for the whole of one invoice: the second cannot be approved, and still waits", isolated(async () => {
    await chainOn(EVENT);
    const first = await drafted(100000);
    const { dictionary_item_id: fee } = await one("SELECT dictionary_item_id FROM invoice_line WHERE invoice_id = $1", [first.id]);
    const { invoice_id: second } = await credits.createDraft(c, { entityId: ENTITY, reversesInvoiceId: first.invoiceId, lines: [{ dictionary_item_id: fee, label: "Again", amount: 100000 }], actor: ops });
    for (const id of [first.id, second]) await credits.submit(c, { creditNoteId: id, entryDate: today, actor: ops });
    await decide(first.id, "approve", await boss.confirms());
    await boss.refused(async () => decide(second, "approve", await boss.confirms()), { code: "CREDIT_ABOVE_INVOICE" });
    expect(await waiting(ref(second))).toBeTruthy();
    expect((await credits.get(c, second)).status).toBe("SUBMITTED_FOR_APPROVAL");
  }));

  test("a company that asks nobody posts it by hand as before, and it is signed on its own page", isolated(async () => {
    const { id } = await drafted();
    expect((await credits.previewTotals(c, { creditNoteId: id })).needs_approval).toBe(false);
    await boss.refused(() => credits.submit(c, { creditNoteId: id, entryDate: today, actor: ops }), { code: "NOBODY_APPROVES" });
    await credits.post(c, { creditNoteId: id, entryDate: today, actor: ops });
    expect(await paper(id)).toMatchObject({ approval: null, to_sign: true });
    // One posted before this is the same: its page offers Sign.
    expect((await paper(await credited(await bench.invoiced(await bench.newFile("SEA_FREIGHT_IMPORT", {}))))).to_sign).toBe(true);
  }));
});
