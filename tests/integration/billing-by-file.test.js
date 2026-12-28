"use strict";

/**
 * Billing › Invoices › By File, against a REAL database (BIL-01): what each
 * operations file was quoted, billed, received and has left to pay.
 *
 * Three lists had each a part of the answer: the invoices, the deposits and the
 * receipts. Nobody could say on one line what a file still owes, or what its
 * client paid ahead.
 *
 * Every row adds up, whatever happened on the file: billed less received is
 * what is left less what was paid ahead.
 *
 * Everything happens inside one transaction that is rolled back. Needs
 * DATABASE_URL and TEST_ENTITY_ID.
 */

const { clientPapers } = require("./helpers/client-papers");

const hasDb = !!process.env.DATABASE_URL && !!process.env.TEST_ENTITY_ID;
const d = hasDb ? describe : describe.skip;

d("what each file was billed, received and has left (real Postgres)", () => {
  const bench = clientPapers();
  const { ENTITY, actor, today, isolated, one, newFile } = bench;
  let c;
  let byFile;

  beforeAll(async () => {
    ({ c } = await bench.open());
    byFile = require("../../src/modules/finance/final_invoice/final_invoice.by-file");
  }, 60000);
  afterAll(bench.close);

  const rowOf = async (file, query = {}) => {
    const { rows, total } = await byFile.listPaged(c, { dossier_id: file.dossierId, ...query });
    expect(total).toBe(rows.length);
    const [row] = rows;
    if (row) expect(row.billed - row.received).toBe(row.left_to_pay - row.paid_ahead);
    return row;
  };
  const figures = async (file) => {
    const { quoted, billed, received, left_to_pay: left, paid_ahead: ahead } = await rowOf(file);
    return { quoted, billed, received, left, ahead };
  };
  const accepted = async (file, over = {}) => {
    const id = await bench.quote({ client_id: file.clientId, dossier_id: file.dossierId, ...over });
    await c.query("UPDATE quotation SET status = 'ACCEPTED', answered_at = now() WHERE quotation_id = $1", [id]);
    return one("SELECT * FROM quotation WHERE quotation_id = $1", [id]);
  };

  test("from the accepted quotation to the credit note, and every row adds up", isolated(async () => {
    const file = await newFile("SEA_FREIGHT_IMPORT", {});
    expect(await rowOf(file)).toBeUndefined(); // no money on it yet

    const quotation = await accepted(file);
    const quoted = Number(quotation.total_ttc);
    expect(await figures(file)).toEqual({ quoted, billed: 0, received: 0, left: 0, ahead: 0 });

    await bench.advanced(file, 300000);
    expect(await figures(file)).toEqual({ quoted, billed: 0, received: 300000, left: 0, ahead: 300000 });

    // A draft bills nothing yet.
    const first = await bench.draftInvoice(file);
    expect((await figures(file)).billed).toBe(0);

    // The first invoice is paid by the deposit, the second takes what is left of it.
    await submitted(first);
    expect(await figures(file)).toEqual({ quoted, billed: 119250, received: 300000, left: 0, ahead: 180750 });
    const second = await posted(file, 400000);
    expect(await figures(file)).toEqual({ quoted, billed: 596250, received: 300000, left: 296250, ahead: 0 });

    await bench.receive(file.clientId, 100000);
    expect(await figures(file)).toEqual({ quoted, billed: 596250, received: 400000, left: 196250, ahead: 0 });

    await bench.credited(second);
    expect(await figures(file)).toEqual({ quoted, billed: 584325, received: 400000, left: 184325, ahead: 0 });
  }));

  test("an invoice credited after it was paid leaves the client paid ahead", isolated(async () => {
    const file = await newFile("SEA_FREIGHT_IMPORT", {});
    const id = await bench.invoiced(file);
    await bench.receive(file.clientId, 119250);
    await bench.credited(id);
    expect(await figures(file)).toEqual({ quoted: null, billed: 107325, received: 119250, left: 0, ahead: 11925 });
  }));

  test("a quotation in another currency counts in francs, at the rate its client accepted", isolated(async () => {
    const file = await newFile("SEA_FREIGHT_IMPORT", {});
    const { quotation_id: id } = await accepted(file, { currency: "EUR" });
    await c.query("UPDATE quotation SET total_ttc = 1000, fx_rate = NULL WHERE quotation_id = $1", [id]);
    expect((await rowOf(file)).quoted).toBe(655957); // the legal parity
    await c.query("UPDATE quotation SET fx_rate = 660 WHERE quotation_id = $1", [id]);
    expect((await rowOf(file)).quoted).toBe(660000);

    // One nobody fixed a rate for says its own amount, never a wrong one in francs.
    await c.query("UPDATE quotation SET currency = 'USD', fx_rate = NULL WHERE quotation_id = $1", [id]);
    const row = await rowOf(file);
    expect(row.quoted).toBeNull();
    expect(row.quotations).toEqual([expect.objectContaining({ quotation_id: id, currency: "USD", total_ttc: 1000 })]);
  }));

  test("a version that was replaced, and one the client has not accepted, are not counted", isolated(async () => {
    const file = await newFile("SEA_FREIGHT_IMPORT", {});
    const { quotation_id: old } = await accepted(file);
    await c.query("UPDATE quotation SET superseded_at = now() WHERE quotation_id = $1", [old]);
    await bench.quote({ client_id: file.clientId, dossier_id: file.dossierId });
    expect(await rowOf(file)).toBeUndefined();
  }));

  test("it is searched by file and by client, and narrowed to what somebody is looking for", isolated(async () => {
    const quoted = await newFile("SEA_FREIGHT_IMPORT", {});
    const owing = await newFile("SEA_FREIGHT_IMPORT", {});
    const ahead = await newFile("SEA_FREIGHT_IMPORT", {});
    await accepted(quoted);
    await bench.invoiced(owing);
    await bench.advanced(ahead, 50000);
    const has = async (show) => {
      const { rows } = await byFile.listPaged(c, { show, limit: 200 });
      return [quoted, owing, ahead].map((f) => rows.some((r) => r.dossier_id === f.dossierId));
    };
    expect(await has("left")).toEqual([false, true, false]);
    expect(await has("not_billed")).toEqual([true, false, true]);
    expect(await has("paid_ahead")).toEqual([false, false, true]);
    expect(await has()).toEqual([true, true, true]);

    expect((await byFile.listPaged(c, { q: owing.ref })).rows.map((r) => r.dossier_id)).toEqual([owing.dossierId]);
    const { name } = await one("SELECT name FROM client_master WHERE client_id = $1", [ahead.clientId]);
    expect((await byFile.listPaged(c, { q: name })).rows.map((r) => r.dossier_id)).toEqual([ahead.dossierId]);
  }));

  test("the totals are those of every file the filter keeps, not of one page", isolated(async () => {
    const one1 = await newFile("SEA_FREIGHT_IMPORT", {});
    const { clientId } = one1;
    const two = await newFile("SEA_FREIGHT_IMPORT", {}, clientId);
    await bench.invoiced(one1);
    await bench.advanced(two, 50000);
    expect(await byFile.totals(c, { client_id: clientId, limit: 1 })).toEqual({ files: 2, billed: 119250, received: 50000, left_to_pay: 119250, paid_ahead: 50000 });
    expect(await byFile.totals(c, { client_id: clientId, show: "left" })).toEqual({ files: 1, billed: 119250, received: 0, left_to_pay: 119250, paid_ahead: 0 });
  }));

  test("a file still being filled in is not a file yet", isolated(async () => {
    const file = await newFile("SEA_FREIGHT_IMPORT", {});
    await bench.advanced(file, 50000);
    await c.query("UPDATE dossier SET status = 'DRAFT', ref = 'DRAFT-' || ref WHERE dossier_id = $1", [file.dossierId]);
    expect(await rowOf(file)).toBeUndefined();
  }));

  const submitted = async (id) => {
    const { explained } = require("./helpers/settled-file");
    await require("../../src/modules/finance/final_invoice/final_invoice.service").submit(c, { invoiceId: await explained(c, id), entryDate: today, actor });
    return id;
  };

  /** A posted invoice of one line at this price before VAT, beyond the quotation, with its reason. */
  async function posted(file, unitPrice) {
    const invoices = require("../../src/modules/finance/final_invoice/final_invoice.service");
    const { invoice_id: id } = await invoices.createDraft(c, {
      entityId: ENTITY, clientId: file.clientId, dossierId: file.dossierId, lines: [bench.line({ unit_price: unitPrice })],
      pricingOverride: { reason: "A second clearance the client asked for." }, approves: true, actor,
    });
    return submitted(id);
  }
});
