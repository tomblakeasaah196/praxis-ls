"use strict";

/**
 * What was billed, wherever the app says it, against a REAL database (owner,
 * 30/12/2026).
 *
 * An invoice billed and then credited in full read 0 on Invoices, By File, and
 * its whole amount on All Invoices, on the Control Tower, on the client's page
 * and on the service's: each added the invoices up and left out the credit notes
 * posted since. They all say the same amount now, whatever was credited:
 *
 *   - an invoice credited in part, then in full;
 *   - a credit note on no invoice, a gesture on the client's account;
 *   - the figure follows what the reader narrowed the list to;
 *   - a paper counts in the year it is dated, not the year it was typed in.
 *
 * Needs DATABASE_URL + TEST_ENTITY_ID. One transaction, rolled back at the end.
 */

const { clientPapers } = require("./helpers/client-papers");
const { ownerFile } = require("./helpers/owner-file");

const hasDb = !!process.env.DATABASE_URL && !!process.env.TEST_ENTITY_ID;
const describeIf = hasDb ? describe : describe.skip;

describeIf("what was billed (real Postgres)", () => {
  const bench = clientPapers();
  const { isolated, ENTITY, actor, today } = bench;
  const owner = ownerFile(bench);
  const { TOTAL } = owner;
  let c;
  let svc;
  let fee;
  let service;

  beforeAll(async () => {
    const on = await bench.open();
    ({ c, svc, fee } = on);
    await owner.open(on);
    service = await bench.service("SEA_FREIGHT_IMPORT");
  }, 60000);
  afterAll(bench.close);

  const byFile = require("../../src/modules/finance/final_invoice/final_invoice.by-file");
  const dashboard = require("../../src/modules/dashboard/dashboard/dashboard.repo");
  const catalog = require("../../src/modules/dashboard/kpi_catalog");
  const party = require("../../src/modules/master/party-360.service");
  const services = require("../../src/modules/operations/service_type/service_type.repo");

  const allInvoices = async (q) => (await svc.invoices.listPaged(c, q)).figures.billed;
  /** Both of the Control Tower's: the band's tile, and the older key the page still reads. */
  const tower = async () => {
    const { revenue_final_ttc: page } = await dashboard.kpis(c);
    expect((await catalog.valuesFor(c, ["revenue"])).revenue).toEqual(page);
    return page;
  };
  const serviceTotal = async () => Number(((await services.moneyRollup(c, service)).billed.find((b) => b.currency === "XAF") || {}).billed_ttc || 0);
  /** What a file adds to the totals that count every file, and its own amount on the others. */
  async function said(file, before) {
    const page = await party.clientDossier(c, { partyId: file.clientId, canSeeFinancials: true });
    const onService = (await services.dossiersFor(c, service, { limit: 200 })).find((d) => d.dossier_id === file.dossierId);
    return {
      list: await allInvoices({ client_id: file.clientId }),
      byFile: (await byFile.totals(c, { client_id: file.clientId })).billed,
      tower: (await tower()) - before.tower,
      thisYear: page.kpis.ytd_revenue,
      file: Number(page.dossiers.find((d) => d.dossier_id === file.dossierId).value),
      serviceFile: Number(onService.billed_ttc),
      service: (await serviceTotal()) - before.service,
    };
  }
  const everywhere = (n) => ({ list: n, byFile: n, tower: n, thisYear: n, file: n, serviceFile: n, service: n });
  const before = async () => ({ tower: await tower(), service: await serviceTotal() });

  it("is the invoice less what was credited, the same on every screen", isolated(async () => {
    const start = await before();
    const file = await owner.acceptedFile();
    expect(await said(file, start)).toEqual(everywhere(0));

    const id = await owner.bill(file);
    expect(await said(file, start)).toEqual(everywhere(TOTAL));

    // Half the fees given back, with their VAT.
    await owner.credit(id, owner.lines({ disbursement: 0, services: 1000000 }));
    expect(await said(file, start)).toEqual(everywhere(TOTAL - 1192500));

    // Then all that was left of it.
    await owner.credit(id, owner.lines({ services: 1000000 }));
    expect(await said(file, start)).toEqual(everywhere(0));
  }));

  it("counts a credit note still in draft for nothing", isolated(async () => {
    const start = await before();
    const file = await owner.acceptedFile();
    const id = await owner.bill(file);
    await svc.credits.createDraft(c, { entityId: ENTITY, reversesInvoiceId: id, lines: [{ dictionary_item_id: fee, label: "Clearance", amount: 5000 }], actor });
    expect(await said(file, start)).toEqual(everywhere(TOTAL));
  }));

  it("takes off a credit note on no invoice too", isolated(async () => {
    const start = await before();
    const file = await owner.acceptedFile();
    await owner.bill(file);
    const note = await svc.credits.createDraft(c, { entityId: ENTITY, clientId: file.clientId, dossierId: file.dossierId, lines: [{ dictionary_item_id: fee, label: "A gesture", amount: 100000 }], actor });
    await svc.credits.post(c, { creditNoteId: note.invoice_id, entryDate: today, actor });
    expect(await said(file, start)).toEqual(everywhere(TOTAL - 119250));
  }));

  it("follows what the list of invoices is narrowed to", isolated(async () => {
    const [mine, other] = [await owner.acceptedFile(), await owner.acceptedFile()];
    const id = await owner.bill(mine);
    await owner.bill(other);
    await owner.credit(id, owner.lines({ disbursement: 0 }));
    const left = TOTAL - 2385000;
    const { doc_number: number } = await bench.one("SELECT doc_number FROM invoice WHERE invoice_id = $1", [id]);
    const { name } = await bench.one("SELECT name FROM client_master WHERE client_id = $1", [mine.clientId]);

    expect(await allInvoices({ client_id: mine.clientId })).toBe(left);
    expect(await allInvoices({ q: number })).toBe(left); // the credit note has a number of its own
    expect(await allInvoices({ q: name })).toBe(left);
    expect(await allInvoices({ q: mine.ref })).toBe(left);
    expect(await allInvoices({ client_id: mine.clientId, posted: 1 })).toBe(left);
    expect(await allInvoices({ client_id: mine.clientId, status: "DRAFT" })).toBe(0);
    expect(await allInvoices({ client_id: mine.clientId, status: "POSTED_LOCKED" })).toBe(left);
    // Past the last page, and with a page of one: the figure is of them all.
    expect(await allInvoices({ client_id: mine.clientId, limit: 1, offset: 5 })).toBe(left);
  }));

  it("counts a client's year by the date each paper carries", isolated(async () => {
    const file = await owner.acceptedFile();
    const id = await owner.bill(file);
    const note = await owner.credit(id, owner.lines({ disbursement: 0 }));
    const year = async () => (await party.clientDossier(c, { partyId: file.clientId })).kpis.ytd_revenue;
    const dated = (invoiceId, back) => c.query("UPDATE invoice SET issued_on = CURRENT_DATE - ($2 || ' years')::interval WHERE invoice_id = $1", [invoiceId, back]);
    expect(await year()).toBe(TOTAL - 2385000);
    // Billed last year, credited this year: this year has only the credit.
    await dated(id, 1);
    expect(await year()).toBe(-2385000);
    await dated(note, 1);
    expect(await year()).toBe(0);
  }));
});
