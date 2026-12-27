"use strict";

/**
 * A client of two of our companies pays each invoice to the company that issued
 * it, against a REAL Postgres (POR-18).
 *
 *   - the billing page names every company with an invoice open, each with its
 *     own account, in the invoice's currency when it has one;
 *   - a company with no account, or only a closed one, shows none: never
 *     another company's;
 *   - one proof of payment is for one company, and nothing is kept of a refused
 *     one.
 *
 * Everything happens inside one transaction that is rolled back. Runs only with
 * DATABASE_URL (search_path = the tenant schema); skipped otherwise, like every
 * suite here.
 */

const { nested } = require("./helpers/nested-transaction");

const d = process.env.DATABASE_URL ? describe : describe.skip;

d("a client pays each invoice to the company that issued it (real Postgres)", () => {
  const tag = `${Date.now()}`.slice(-7);
  let pool;
  let raw;
  let c;
  let clientId;
  const company = {};
  const invoice = {};
  const portal = require("../../src/modules/portal/portal_client.service");

  const one = async (sql, params) => (await c.query(sql, params)).rows[0];
  const open = async (code, country) => {
    company[code] = (await one(
      "INSERT INTO corporate_entity (code, doc_prefix, legal_name, country_code) VALUES ($1::text, $1::text, $2, $3) RETURNING entity_id",
      [`${code}${tag}`, `Company ${code}`, country],
    )).entity_id;
  };
  const account = (code, currency, number, { main = false, active = true } = {}) => c.query(
    `INSERT INTO treasury_account (entity_id, kind, label, coa_code, currency, bank_name, account_number, is_primary, is_active)
     VALUES ($1, 'BANK', $2, (SELECT code FROM chart_of_accounts WHERE code LIKE '521%' ORDER BY code LIMIT 1), $3, 'A Bank', $2, $4, $5)`,
    [company[code], number, currency, main, active],
  );
  const bill = async (key, code, currency, dueOn) => {
    invoice[key] = (await one(
      `INSERT INTO invoice (entity_id, client_id, type, status, doc_number, issued_on, payment_due_on, service_ht, total_ttc, currency)
       VALUES ($1, $2, 'FINAL', 'POSTED_LOCKED', $3, '2026-12-01', $4, 1000, 1000, $5) RETURNING invoice_id`,
      [company[code], clientId, `${key}-${tag}`, dueOn, currency],
    )).invoice_id;
  };
  const paysInto = async () => {
    const page = await portal.billing(c, { clientId });
    return Object.fromEntries(page.pay_to.map((p) => [
      p.name, Object.fromEntries(p.accounts.map((a) => [[...a.currencies].sort().join(), a.account && a.account.account_number])),
    ]));
  };

  beforeAll(async () => {
    require("../../src/shared/db/pg-date-types").applyDateTypeParsers();
    const { Pool } = require("pg");
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2 });
    raw = await pool.connect();
    await raw.query("BEGIN");
    c = nested(raw);
    await open("NORTH", "FR");
    await open("SOUTH", "CM");
    await open("BARE", "CM");
    clientId = (await one("INSERT INTO client_master (name, country_code) VALUES ($1, 'CM') RETURNING client_id", [`Client of both ${tag}`])).client_id;
    await account("NORTH", "EUR", "NORTH-EUR", { main: true });
    await account("SOUTH", "XAF", "SOUTH-XAF", { main: true });
    await bill("N1", "NORTH", "EUR", "2027-01-10");
    await bill("S1", "SOUTH", "XAF", "2027-01-20");
  }, 60000);

  afterAll(async () => {
    if (raw) {
      await raw.query("ROLLBACK");
      raw.release();
    }
    if (pool) await pool.end();
  });

  test("each company its own account, and each invoice says whose it is", async () => {
    expect(await paysInto()).toEqual({ "Company NORTH": { EUR: "NORTH-EUR" }, "Company SOUTH": { XAF: "SOUTH-XAF" } });
    const { invoices } = await portal.billing(c, { clientId });
    expect(invoices.find((i) => i.invoice_id === invoice.N1)).toMatchObject({ entity_id: company.NORTH, entity_name: "Company NORTH" });
  });

  test("two currencies: the account of the invoice's own, once the company has one", async () => {
    await bill("S2", "SOUTH", "EUR", "2027-01-25");
    expect((await paysInto())["Company SOUTH"]).toEqual({ "EUR,XAF": "SOUTH-XAF" });
    // A closed one does not count.
    await account("SOUTH", "EUR", "SOUTH-EUR-CLOSED", { active: false });
    expect((await paysInto())["Company SOUTH"]).toEqual({ "EUR,XAF": "SOUTH-XAF" });
    await account("SOUTH", "EUR", "SOUTH-EUR");
    expect((await paysInto())["Company SOUTH"]).toEqual({ XAF: "SOUTH-XAF", EUR: "SOUTH-EUR" });
    // The page of that one invoice says the same.
    const page = await portal.invoice(c, { clientId, invoiceId: invoice.S2 });
    expect(page.how_to_pay.account_number).toBe("SOUTH-EUR");
  });

  test("a company with no account shows none, and a closed one is not an account", async () => {
    await bill("B1", "BARE", "XAF", "2027-01-30");
    expect((await paysInto())["Company BARE"]).toEqual({ XAF: null });
    await account("BARE", "XAF", "BARE-CLOSED", { main: true, active: false });
    expect((await paysInto())["Company BARE"]).toEqual({ XAF: null });
  });

  test("one proof is for one company, and a refused one leaves nothing behind", async () => {
    const proof = (...keys) => portal.submitProof(c, {
      clientId, email: `payer-${tag}@example.test`, amount: 1000 * keys.length, currency: "EUR", method: "BANK", paidOn: "2026-12-20",
      allocations: keys.map((k) => ({ invoice_id: invoice[k], amount: 1000 })),
      file: { buffer: Buffer.from("%PDF-1.4"), mimetype: "application/pdf", originalname: "receipt.pdf" }, slug: "citenant",
    });
    await expect(proof("N1", "S2")).rejects.toMatchObject({ code: "ONE_COMPANY", status: 422 });
    expect((await one("SELECT count(*)::int AS n FROM payment_proof WHERE client_id = $1", [clientId])).n).toBe(0);
  });
});
