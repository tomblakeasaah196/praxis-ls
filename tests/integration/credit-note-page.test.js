"use strict";

/**
 * What the page of one credit note, and the list it opens from, need from the
 * server (APP-51). Against REAL Postgres.
 *
 * Before: one credit note read by its address did not say why its approver sent
 * it back, nor that its refund was asked already; its list could not be searched.
 *
 * One transaction, rolled back. Needs DATABASE_URL and TEST_ENTITY_ID.
 */

const { clientPapers } = require("./helpers/client-papers");
const chains = require("./helpers/approval-chain");
const lastApprover = require("./helpers/last-approver");

const hasDb = !!process.env.DATABASE_URL && !!process.env.TEST_ENTITY_ID;
const d = hasDb ? describe : describe.skip;

d("the page of one credit note (real Postgres)", () => {
  const bench = clientPapers();
  const { isolated, one, today, actor, ENTITY } = bench;
  const boss = lastApprover(() => c, bench);
  const { chainOn, answer } = chains(() => c, () => boss.person);
  let c;
  let svc;
  let page;

  const draftOn = async (invoiceId, amount = 10000) => {
    const { dictionary_item_id: fee } = await one("SELECT dictionary_item_id FROM invoice_line WHERE invoice_id = $1", [invoiceId]);
    return (await svc.credits.createDraft(c, { entityId: ENTITY, reversesInvoiceId: invoiceId, lines: [{ dictionary_item_id: fee, label: "Billed too much", amount }], actor })).invoice_id;
  };
  const number = async (id) => (await one("SELECT doc_number FROM invoice WHERE invoice_id = $1", [id])).doc_number;

  beforeAll(async () => {
    ({ c, svc } = await bench.open());
    page = require("../../src/modules/finance/credit_note/credit_note.page");
    jest.spyOn(require("../../src/modules/notification/notification.service"), "notify").mockResolvedValue({ sent: true });
    await boss.hired();
  }, 60000);
  afterAll(bench.close);

  test("a draft says what it credits, for whom, and whether somebody approves it", isolated(async () => {
    const file = await bench.newFile("SEA_FREIGHT_IMPORT", {});
    const invoice = await bench.invoiced(file);
    const id = await draftOn(invoice);
    const read = await page.get(c, id);
    expect(read).toMatchObject({
      invoice_id: id, status: "DRAFT", original_number: await number(invoice), client_name: expect.any(String), company_name: expect.any(String), dossier_ref: file.ref,
      refundable: 0, refusal: null, needs_approval: false, refund_requests: [],
    });
    expect(Number(read.lines_ht)).toBe(10000);
    expect(read.lines).toHaveLength(1);
    await chainOn("credit_note.submitted");
    expect((await page.get(c, id)).needs_approval).toBe(true);
    // An invoice is no credit note.
    expect(await page.get(c, invoice)).toBeNull();
  }));

  test("sent back by its approver, it says who refused it and why, until it is sent again", isolated(async () => {
    await chainOn("credit_note.submitted");
    const id = await draftOn(await bench.invoiced(await bench.newFile("SEA_FREIGHT_IMPORT", {})));
    await svc.credits.submit(c, { creditNoteId: id, entryDate: today, actor });
    expect(await page.get(c, id)).toMatchObject({ status: "SUBMITTED_FOR_APPROVAL", refusal: null, needs_approval: null });
    await answer(`credit_note:${id}`, "reject", "Credit the handling, not the clearance");
    expect(await page.get(c, id)).toMatchObject({ status: "DRAFT", refusal: { note: "Credit the handling, not the clearance" } });
    await svc.credits.submit(c, { creditNoteId: id, entryDate: today, actor });
    expect((await page.get(c, id)).refusal).toBeNull();
  }));

  test("posted, it says what can be refunded, then the payment request that asks for it", isolated(async () => {
    const file = await bench.newFile("SEA_FREIGHT_IMPORT", {});
    const invoice = await bench.invoiced(file);
    // Paid in full, then credited: that money is the client's.
    await bench.receive(file.clientId, Number((await one("SELECT total_ttc FROM invoice WHERE invoice_id = $1", [invoice])).total_ttc));
    const id = await bench.credited(invoice);
    expect(await page.get(c, id)).toMatchObject({ status: "POSTED_LOCKED", refundable: 11925, refund_requests: [] });

    const asked = await require("../../src/modules/costing/cash_request/cash_request.service").requestPayment(c, { sourceKind: "CLIENT_REFUND", sourceId: id, actor });
    const after = await page.get(c, id);
    expect(after.refundable).toBe(0);
    expect(after.refund_requests).toEqual([expect.objectContaining({ cash_request_id: asked.cash_request_id })]);
  }));

  test("its list is searched, and its totals count every status, whichever is pressed", isolated(async () => {
    const file = await bench.newFile("SEA_FREIGHT_IMPORT", {});
    await c.query("UPDATE client_master SET name = $2 WHERE client_id = $1", [file.clientId, `Société Créditée ${bench.tag}`]);
    const invoice = await bench.invoiced(file);
    const posted = await bench.credited(invoice);
    const draft = await draftOn(invoice);
    await chainOn("credit_note.submitted");
    const waiting = await draftOn(invoice);
    await svc.credits.submit(c, { creditNoteId: waiting, entryDate: today, actor });

    const list = (q = {}) => svc.credits.list(c, { client_id: file.clientId, ...q });
    for (const [status, own] of [["DRAFT", draft], ["SUBMITTED_FOR_APPROVAL", waiting], ["POSTED_LOCKED", posted]]) {
      const shown = await list({ status });
      expect(shown._figures).toMatchObject({ all: 3, draft: 1, submitted_for_approval: 1, posted_locked: 1 });
      expect(shown.map((r) => r.invoice_id)).toEqual([own]);
    }
    for (const q of [(await number(posted)).toLowerCase()]) expect((await list({ q })).map((r) => r.invoice_id)).toEqual([posted]);
    for (const q of [`societe creditee ${bench.tag}`, file.ref, await number(invoice)]) expect(await list({ q })).toHaveLength(3);
    expect(await list({ q: "nothing like this" })).toEqual([]);
  }));
});
