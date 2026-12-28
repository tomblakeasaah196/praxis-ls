"use strict";

/**
 * The bank account printed on an invoice, against a REAL database.
 *
 * It was the company's main account whatever the invoice's currency, and a
 * closed one could print. It is now the one the client portal shows
 * (entity-letterhead.accountToPay): open, in the invoice's currency first, of
 * the company that bills. An invoice keeps it the day it is issued, so opening
 * or closing an account never changes one a client holds; one issued before
 * invoices kept it reads as it always did.
 *
 * Everything happens inside one transaction that is rolled back. Runs only with
 * DATABASE_URL and TEST_ENTITY_ID, like every suite in this directory.
 */

const { clientPapers } = require("./helpers/client-papers");
const { box } = require("../helpers/printed-paper");

const hasDb = !!process.env.DATABASE_URL && !!process.env.TEST_ENTITY_ID;
const d = hasDb ? describe : describe.skip;

d("the bank account on an invoice (real Postgres)", () => {
  const bench = clientPapers();
  const { ENTITY, actor, today, templates, isolated, one, newFile, draftInvoice } = bench;
  let c;
  let svc;

  beforeAll(async () => { ({ c, svc } = await bench.open()); }, 60000);
  afterAll(bench.close);

  /** The company's accounts for one case: only these. */
  async function accounts(entityId, list) {
    await c.query("UPDATE treasury_account SET is_active = false, is_primary = false, account_number = NULL, iban = NULL WHERE entity_id = $1", [entityId]);
    for (const { name, currency = "XAF", main = false, open = true } of list) await addAccount(entityId, { name, currency, main, open });
  }
  async function addAccount(entityId, { name, currency, main, open }) {
    const { id } = await one(
      `INSERT INTO treasury_account (entity_id, category_id, label, kind, currency, coa_code, bank_name, account_number, is_primary, is_active)
       SELECT $1, category_id, $2, 'BANK', $3, coa_code, $2, 'N-' || $2, $4, $5
         FROM treasury_account WHERE entity_id = $6 ORDER BY created_at DESC LIMIT 1 RETURNING treasury_account_id AS id`,
      [entityId, name, currency, main, open, ENTITY],
    );
    return id;
  }

  const newInvoice = async (currency = "XAF") => {
    const id = await draftInvoice(await newFile("SEA_FREIGHT_IMPORT", {}));
    await c.query("UPDATE invoice SET currency = $2 WHERE invoice_id = $1", [id, currency]);
    return id;
  };
  const issue = async (id) => { await svc.invoices.submit(c, { invoiceId: id, entryDate: today, actor }); return id; };
  /** The bank the invoice prints, as whoever opens its PDF reads it. */
  const bankOn = async (id) => box((await templates.drawSheet(c, { docType: "FINAL_INVOICE", recordId: id, language: "en" })).html, "Bank");

  test("in francs and in euros: an open account of the currency, on the draft and once issued", isolated(async () => {
    await accounts(ENTITY, [{ name: "Franc Bank", main: true }, { name: "Euro Bank", currency: "EUR" }]);
    const [francs, euros] = [await newInvoice(), await newInvoice("EUR")];
    expect([await bankOn(francs), await bankOn(euros)]).toEqual(["Franc Bank", "Euro Bank"]);
    await issue(francs);
    expect(await bankOn(francs)).toBe("Franc Bank");
  }));

  test("never a closed account, nor another company's: with none open, no bank details", isolated(async () => {
    await accounts(ENTITY, [{ name: "Closed Bank", main: true, open: false }]);
    const other = await one("INSERT INTO corporate_entity (code, legal_name, country_code) VALUES ('OTHER-PAY', 'Other Company', 'CM') RETURNING entity_id AS id");
    await addAccount(other.id, { name: "Other Company Bank", currency: "XAF", main: true, open: true });
    const id = await newInvoice();
    expect(await bankOn(id)).toBeUndefined();
    await issue(id);
    expect(await bankOn(id)).toBeUndefined();
    // Opened after it was issued: the paper the client holds has none, and stays so.
    await addAccount(ENTITY, { name: "New Bank", currency: "XAF", main: true, open: true });
    expect(await bankOn(id)).toBeUndefined();
    expect(await bankOn(await newInvoice())).toBe("New Bank");
  }));

  test("an issued invoice keeps the account it printed; a draft follows the company", isolated(async () => {
    await accounts(ENTITY, [{ name: "First Bank", main: true }]);
    const issued = await issue(await newInvoice());
    const draft = await newInvoice();
    await c.query("UPDATE treasury_account SET is_active = false, is_primary = false WHERE entity_id = $1", [ENTITY]);
    await addAccount(ENTITY, { name: "Second Bank", currency: "XAF", main: true, open: true });
    expect([await bankOn(issued), await bankOn(draft)]).toEqual(["First Bank", "Second Bank"]);
  }));

  test("one issued before invoices kept it reads as it always did", isolated(async () => {
    await accounts(ENTITY, [{ name: "Main Bank", main: true }]);
    const id = await issue(await newInvoice());
    await c.query("UPDATE invoice SET pay_to_account = NULL WHERE invoice_id = $1", [id]);
    await c.query("UPDATE treasury_account SET is_active = false WHERE bank_name = 'Main Bank'");
    expect(await bankOn(id)).toBe("Main Bank");
  }));
});
