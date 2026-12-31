"use strict";

/**
 * The pro forma of an accepted quotation, against a REAL database (BIL-01, D9).
 *
 * An accepted quotation did not print as a pro forma: to be paid before the final
 * invoice, staff wrote one elsewhere. It now prints as one, whichever way the
 * client said yes, with its own lines and number and the deposit staff ask for.
 * Nothing is booked and nothing is sent by itself.
 *
 * Everything happens inside one transaction that is rolled back. Needs
 * DATABASE_URL and TEST_ENTITY_ID.
 */

const { clientPapers } = require("./helpers/client-papers");
const { box, priceRows } = require("../helpers/printed-paper");

const hasDb = !!process.env.DATABASE_URL && !!process.env.TEST_ENTITY_ID;
const d = hasDb ? describe : describe.skip;

d("the pro forma of an accepted quotation (real Postgres)", () => {
  const bench = clientPapers();
  const { actor, tag, templates, isolated, one, newFile, quote, send, page } = bench;
  const proForma = require("../../src/modules/commercial/quotation/quotation.pro-forma");
  const view = require("../../src/modules/documents/template/template.view");
  let c;
  let svc;
  let fee;
  let duties;

  beforeAll(async () => {
    ({ c, svc, fee } = await bench.open());
    ({ dictionary_item_id: duties } = await one(
      `INSERT INTO dictionary_item (code, label_en, label_fr, direction, category, subcategory, unit_of_measure, is_disbursement, is_billable, is_active, currency)
       VALUES ($1, 'Customs Duties', 'Droits de douane', 'DISBURSEMENT', 'disbursement', 'CUSTOMS', 'UNIT', true, true, true, 'XAF') RETURNING dictionary_item_id`, [`#P${tag}`]));
  }, 60000);
  afterAll(bench.close);

  /** 8,000,000 of disbursements, 2,000,000 of services with their VAT: 10,385,000. */
  async function offer(over = {}) {
    const file = await newFile("SEA_FREIGHT_IMPORT", {});
    const { id: vat } = await one(
      `SELECT tc.tax_code_id AS id FROM tax_code tc JOIN tax_jurisdiction j ON j.jurisdiction_id = tc.jurisdiction_id
        WHERE j.country_code = 'CM' AND tc.code = 'TVA_STD' AND tc.effective_to IS NULL`);
    const lines = [
      { dictionary_item_id: duties, label: "Customs Duties", qty: 1, unit_price: 8000000, unit_cost: 8000000, is_disbursement: true },
      { dictionary_item_id: fee, label: "Clearance", qty: 1, unit_price: 2000000, unit_cost: 0, tax_code_id: vat },
    ];
    const id = await quote({ client_id: file.clientId, dossier_id: file.dossierId, lines, ...over });
    await send(id);
    return { ...file, id };
  }
  async function accepted(over) {
    const file = await offer(over);
    await svc.quotations.accept(c, { id: file.id, actor });
    return file;
  }
  const entries = async () => Number((await one("SELECT count(*) AS n FROM journal_entry")).n);

  test("the quotation's lines, total and number, with what is asked now", isolated(async () => {
    const file = await accepted();
    const before = await entries();
    const q = await proForma.ask(c, { id: file.id, basis: "PERCENT", value: 50, actor });
    expect(q.deposit_asked).toMatchObject({ basis: "PERCENT", percent: 50, amount: 5192500, left: 5192500, disbursements: 8000000 });

    const [offered, paper] = [await page("QUOTATION", file.id), await page("PRO_FORMA", file.id)];
    expect(priceRows(paper.html)).toEqual(priceRows(offered.html));
    expect(paper.data).toMatchObject({ number: offered.data.number, totals: offered.data.totals, file_ref: file.ref });
    expect(paper.data.number).toBeTruthy();
    expect(paper.box("To Pay Now (FCFA)") || paper.box("To Pay Now (XAF)")).toMatch(/^5.192.500$/);
    expect(paper.signed).toBeNull();
    // A paper to pay on is not an entry in the books.
    expect(await entries()).toBe(before);
  }));

  test("every way of asking, and the refusals", isolated(async () => {
    const { id } = await accepted();
    const ask = async (basis, value) => (await proForma.ask(c, { id, basis, value, actor })).deposit_asked.amount;
    expect(await ask("AMOUNT", 9000000)).toBe(9000000);
    expect(await ask("DISBURSEMENTS")).toBe(8000000);
    expect(await ask("TOTAL")).toBe(10385000);
    expect(await ask("TO_DISCUSS")).toBeNull();
    await expect(ask("AMOUNT", 10385001)).rejects.toMatchObject({ code: "DEPOSIT_REFUSED", status: 422 });
    // What was refused changed nothing.
    expect(await one("SELECT deposit_basis, deposit_value FROM quotation WHERE quotation_id = $1", [id])).toEqual({ deposit_basis: "TO_DISCUSS", deposit_value: null });
  }));

  test("only once the client has accepted, and still after the invoice draft is made", isolated(async () => {
    const { id } = await offer();
    const no = { code: "QUOTATION_NOT_ACCEPTED", status: 409 };
    await expect(proForma.ask(c, { id, basis: "TOTAL", actor })).rejects.toMatchObject(no);
    await expect(templates.loadRecord(c, "PRO_FORMA", id)).rejects.toMatchObject(no);
    expect((await svc.quotations.get(c, id)).deposit_asked).toBeNull();
    await svc.quotations.accept(c, { id, actor });
    // Nobody chose: it prints, and says the deposit is to be discussed.
    expect(box((await page("PRO_FORMA", id)).html, "Deposit")).toBe("To be discussed");
    await svc.quotations.convert(c, { id, actor });
    expect((await proForma.ask(c, { id, basis: "TOTAL", actor })).deposit_asked.amount).toBe(10385000);
  }));

  test("its date is the day the choice last changed; the same choice again keeps it", isolated(async () => {
    const { id } = await accepted();
    const dated = async () => (await templates.loadRecord(c, "PRO_FORMA", id)).data.date;
    await proForma.ask(c, { id, basis: "PERCENT", value: 30, actor });
    await c.query("UPDATE quotation SET deposit_asked_at = '2026-12-01T09:00:00Z' WHERE quotation_id = $1", [id]);
    await proForma.ask(c, { id, basis: "PERCENT", value: 30, actor });
    expect(new Date(await dated()).toISOString()).toBe("2026-12-01T09:00:00.000Z");
    await proForma.ask(c, { id, basis: "PERCENT", value: 40, actor });
    expect(new Date(await dated()).toISOString()).not.toBe("2026-12-01T09:00:00.000Z");
  }));

  test("the list opens with the one accepted last, whenever its quotation was made", isolated(async () => {
    const [older, newer] = [await accepted(), await accepted()];
    const said = (id, day) => c.query("UPDATE quotation SET answered_at = $2 WHERE quotation_id = $1", [id, `${day}T09:00:00Z`]);
    const opens = async () => (await proForma.listPaged(c, { limit: 200 })).rows.map((r) => r.quotation_id).filter((id) => [older.id, newer.id].includes(id));
    await said(older.id, "2026-12-20");
    await said(newer.id, "2026-12-10");
    expect(await opens()).toEqual([older.id, newer.id]);
    await said(newer.id, "2026-12-24");
    expect(await opens()).toEqual([newer.id, older.id]);
  }));

  test("the client as they are today pays, in the quotation's language, and the page beside it says so", isolated(async () => {
    const { id, clientId } = await accepted({ language: "FR" });
    await c.query("UPDATE client_master SET name = 'Example Imports SARL', niu = 'P000000000001A' WHERE client_id = $1", [clientId]);
    const { data } = await templates.loadRecord(c, "PRO_FORMA", id);
    expect(data.party).toEqual({ name: "Example Imports SARL", lines: ["NIU P000000000001A"] });
    await proForma.ask(c, { id, basis: "TOTAL", actor });
    const beside = await view.summary(c, { docType: "PRO_FORMA", recordId: id, language: "en" });
    expect(beside).toMatchObject({ language: "fr", language_fixed: true, draft: false, unsendable: null, module_key: "MOD-27", party: "Example Imports SARL" });
    expect(beside.facts.find((f) => f.key === "deposit")).toMatchObject({ value: 10385000, kind: "money" });
    expect((await templates.records(c, "PRO_FORMA")).map((r) => r.id)).toContain(id);
  }));

  test("its client is offered as the one to send it to", isolated(async () => {
    const { id, clientId } = await accepted();
    await c.query("UPDATE client_master SET email = 'accounts@client.test' WHERE client_id = $1", [clientId]);
    const { counterpartyFor } = require("../../src/modules/vault/signature_request/signature_request.candidates");
    const who = await counterpartyFor(c, { docType: "PRO_FORMA", entityRef: `pro_forma:${id}` });
    expect(who).toMatchObject({ party_id: clientId });
    expect(who.signatories.map((s) => s.email)).toContain("accounts@client.test");
  }));
});
