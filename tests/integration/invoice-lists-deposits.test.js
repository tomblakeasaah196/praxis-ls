"use strict";

/**
 * The deposits a final invoice takes off, against a REAL database (BIL-02, D9).
 *
 * The invoice took them off in one figure and kept no trace of which ones: its
 * paper quoted no number, and nobody could tell which payments were counted. It
 * now keeps each, with what it took of it, and lists them above what is left.
 *
 * Everything happens inside one transaction that is rolled back. Needs
 * DATABASE_URL and TEST_ENTITY_ID.
 */

const { clientPapers } = require("./helpers/client-papers");
const { explained } = require("./helpers/settled-file");
const { summary, text } = require("../helpers/printed-paper");

const hasDb = !!process.env.DATABASE_URL && !!process.env.TEST_ENTITY_ID;
const d = hasDb ? describe : describe.skip;

d("the deposits a final invoice takes off (real Postgres)", () => {
  const bench = clientPapers();
  const { actor, today, isolated, one, newFile, templates, page } = bench;
  let c;
  let svc;

  beforeAll(async () => ({ c, svc } = await bench.open()), 60000);
  afterAll(bench.close);

  // Each under the number of the deposit invoice it was paid on (deposit-invoices.test.js).
  const deposit = async (file, amount) =>
    one("SELECT a.advance_id, di.doc_number FROM advance a JOIN deposit_invoice di ON di.deposit_invoice_id = a.deposit_invoice_id WHERE a.advance_id = $1", [await bench.advanced(file, amount)]);
  const draft = (file, amount) => bench.draftInvoice(file, { unit_price: amount });
  const post = async (id) => {
    await svc.invoices.submit(c, { invoiceId: await explained(c, id), entryDate: today, actor });
    return one("SELECT * FROM invoice WHERE invoice_id = $1", [id]);
  };
  const listed = async (id) => (await templates.loadRecord(c, "FINAL_INVOICE", id)).data.deposits;

  test("each with its number and what the invoice took of it; a larger one goes on to the next invoice", isolated(async () => {
    const file = await newFile("SEA_FREIGHT_IMPORT", {});
    const [first, second] = [await deposit(file, 300000), await deposit(file, 500000)];
    expect(first.doc_number).toBeTruthy();

    const id = await draft(file, 600000);
    // Said before it is posted, on the window that submits it.
    const total = (await svc.invoices.previewTotals(c, { invoiceId: id })).totals.total;
    const rest = total - 300000;
    expect((await svc.invoices.previewTotals(c, { invoiceId: id })).deposits.map((x) => [x.number, x.amount])).toEqual([[first.doc_number, 300000], [second.doc_number, rest]]);

    const invoice = await post(id);
    expect((await listed(id)).map((x) => [x.number, x.amount, x.vat])).toEqual([[first.doc_number, 300000, 0], [second.doc_number, rest, 0]]);
    expect(Number(invoice.advance_applied)).toBe(total);
    const paper = text((await page("FINAL_INVOICE", id, "en")).html);
    for (const { doc_number: number } of [first, second]) expect(paper).toContain(number);

    const next = await draft(file, 600000);
    const after = await post(next);
    expect((await listed(next)).map((x) => [x.number, x.amount])).toEqual([[second.doc_number, 500000 - rest]]);
    // What an invoice took adds up to what it says it took, and never past the deposit.
    const { rows } = await c.query("SELECT invoice_id, SUM(amount)::float AS taken FROM invoice_advance WHERE invoice_id = ANY($1) GROUP BY 1", [[id, next]]);
    expect(Object.fromEntries(rows.map((r) => [r.invoice_id, r.taken]))).toEqual({ [id]: Number(invoice.advance_applied), [next]: Number(after.advance_applied) });
    expect(Number((await one("SELECT applied_amount FROM advance WHERE advance_id = $1", [second.advance_id])).applied_amount)).toBe(500000);
  }));

  test("an invoice posted before keeps its one line, and one with no deposit lists none", isolated(async () => {
    const file = await newFile("SEA_FREIGHT_IMPORT", {});
    await deposit(file, 200000);
    const id = await draft(file, 600000);
    await post(id);
    await c.query("DELETE FROM invoice_advance WHERE invoice_id = $1", [id]);
    expect(await listed(id)).toBeUndefined();
    expect(summary((await page("FINAL_INVOICE", id, "en")).html).map(([label]) => label).join()).toMatch(/Advance Received \(/);

    const none = await draft(file, 100000);
    await post(none);
    expect(await listed(none)).toBeUndefined();
  }));
});
