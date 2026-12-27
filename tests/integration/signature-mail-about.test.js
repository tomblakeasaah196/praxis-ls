"use strict";

/**
 * What a signing email says about the paper: its number, the company that asks
 * and the client's own name, which decides the greeting.
 *
 * The lookup answers nothing when it fails, so the email still leaves. That
 * hid two faults for months: a purchase order was read by a column that does
 * not exist, and an invoice by a reference nothing uses. Neither email ever
 * showed the number. So every lookup is run here on the real tables.
 *
 * Runs only with DATABASE_URL pointing at a provisioned tenant; self-skips
 * otherwise.
 */

const crypto = require("crypto");
const mail = require("../../src/modules/vault/signature_request/signature_request.mail");
const { COUNTERPARTY_SQL } = require("../../src/modules/vault/signature_request/signature_request.candidates");
const { isSignable } = require("../../src/services/signatures/canonical");

const d = process.env.DATABASE_URL ? describe : describe.skip;

d("what a signing email knows about the paper", () => {
  let pool;
  beforeAll(() => { pool = new (require("pg").Pool)({ connectionString: process.env.DATABASE_URL, max: 1 }); });
  afterAll(() => pool.end());

  test.each(mail.ABOUT_KINDS)("%s is read without an error", async (kind) => {
    const failed = [];
    const client = { query: (text, values) => pool.query(text, values).catch((e) => { failed.push(e.message); throw e; }) };
    await mail.aboutDocument(client, `${kind}:${crypto.randomUUID()}`);
    expect(failed).toEqual([]);
  });

  test("the names of the client on the paper come with it", async () => {
    const c = await pool.connect();
    try {
      await c.query("BEGIN");
      const { rows: [client] } = await c.query("INSERT INTO client_master (name, legal_name) VALUES ('Example Products', 'Example Products SARL') RETURNING client_id");
      const { rows: [q] } = await c.query("INSERT INTO quotation (client_id, doc_number) VALUES ($1, 'QUO-TEST-1') RETURNING quotation_id", [client.client_id]);
      const about = await mail.aboutDocument(c, `quotation:${q.quotation_id}`);
      expect(about.number).toBe("QUO-TEST-1");
      expect(about.theirs).toEqual(expect.arrayContaining(["Example Products", "Example Products SARL"]));
    } finally {
      await c.query("ROLLBACK");
      c.release();
    }
  });
});

// The same list tells the window that sends a paper by email who the client's people are, so it
// also holds papers nobody signs: the estimate of extra charges.
test("every paper a client or a supplier signs by link is known to its email", () => {
  const signed = [...COUNTERPARTY_SQL.keys()].filter(isSignable);
  expect(signed).toEqual(expect.arrayContaining(["TRANSIT_ORDER", "DELIVERY_NOTE", "FINAL_INVOICE", "QUOTATION", "EMPLOYMENT_CONTRACT"]));
  expect(signed.map((t) => t.toLowerCase()).filter((k) => !mail.ABOUT_KINDS.includes(k))).toEqual([]);
});
