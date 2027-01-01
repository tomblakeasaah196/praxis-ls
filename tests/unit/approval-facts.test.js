"use strict";
/**
 * INV-05: an approval row says whose money record it waits on, how much and of
 * what day. An invoice has no number until it is approved, so the list said
 * "Invoice" and nothing else.
 */
const facts = require("../../src/modules/workflow/approval-facts");
const { billTotalSql } = require("../../src/shared/finance/invoice-owed.sql");
const { buildCatalogue, checkSql, checkTables } = require("../../scripts/db/check-query-columns");

const A = "91ccc9ef-0000-4000-8000-000000000001";
const B = "91ccc9ef-0000-4000-8000-000000000002";
const selects = (client) => client.query.mock.calls.filter(([sql]) => /^SELECT/.test(sql));
const db = (rowsOf) => ({ query: jest.fn(async (sql, params) => ({ rows: /^SELECT/.test(sql) ? rowsOf(sql, params) : [] })) });

describe("what is read", () => {
  const cat = buildCatalogue();
  it.each(Object.keys(facts.FACTS))("%s reads only tables and columns that exist", (type) => {
    const sql = facts.buildSql(type).replace(/\bdossier_visible\b/g, "dossier").replace("ANY($1::uuid[])", "$1");
    expect(checkSql(sql, cat)).toEqual([]);
    expect(checkTables(sql, cat)).toEqual([]);
  });

  it("never reads a file still in draft, and never the pay of anybody", () => {
    for (const type of Object.keys(facts.FACTS)) expect([type, /\b(FROM|JOIN)\s+dossier\b(?!_)/i.test(facts.buildSql(type))]).toEqual([type, false]);
    expect(facts.FACTS.payroll_run.amount).toBeUndefined();
    expect(facts.FACTS.salary_advance_request.amount).toBeUndefined();
  });

  it("reads the operations file of an invoice and of a supplier's bill, never one still in draft (E2E-102)", () => {
    for (const type of ["invoice", "supplier_invoice"]) {
      expect(facts.buildSql(type)).toMatch(/\bd\.ref AS "file"/);
      expect(facts.buildSql(type)).toMatch(/JOIN dossier_visible d ON d\.dossier_id = t\.dossier_id/);
    }
  });

  // Whoever approves it read the reason on the invoice's own page alone (BIL-17).
  it("reads why an invoice differs from the quotation, and nothing when nobody had to say", () => {
    expect(facts.buildSql("invoice")).toContain(`NULLIF(btrim(t.pricing_override_reason), '') AS "off_quotation"`);
  });

  it("names a costing by its client and its file, or by who asked and the request while there is no file (E2E-112)", () => {
    const sql = facts.buildSql("costing");
    expect(sql).toMatch(/JOIN dossier_visible d ON d\.dossier_id = t\.dossier_id/);
    expect(sql).toContain('COALESCE(d.ref, q.public_ref) AS "file"');
    // The file's client, the client who asked, the company as it was typed, then the prospect.
    expect(sql.match(/c\.name|qc\.name|q\.requester_company|l\.company_name|l\.contact_name|q\.requester_name/g).slice(0, 6))
      .toEqual(["c.name", "qc.name", "q.requester_company", "l.company_name", "l.contact_name", "q.requester_name"]);
  });

  it("never takes the 0 an invoice or a bill holds until it is posted for its amount", () => {
    expect(facts.buildSql("invoice")).toContain('NULLIF(t.total_ttc, 0) AS "amount"');
    const bill = facts.buildSql("supplier_invoice");
    expect(bill).toContain(`${billTotalSql("t")} AS "amount"`);
  });

  it("covers the records of money that wait for a decision", () => {
    expect(Object.keys(facts.FACTS)).toEqual(expect.arrayContaining([
      "invoice", "supplier_invoice", "costing", "purchase_order", "purchase_request", "cash_request", "regie_advance",
      "treasury_transfer", "reconciliation", "cash_count", "tax_declaration", "dossier_reconciliation", "payroll_run",
    ]));
  });
});

describe("factsFor", () => {
  it("asks once for all the invoices, whatever name they go by, and leaves out what is empty", async () => {
    const c = db((sql, [ids]) => ids.map((id) => ({ id, kind: "FINAL", number: null, who: "Probe SARL", amount: "1250000.00", currency: "XAF", on: "2026-12-24" })));
    const out = await facts.factsFor(c, [`invoice:${A}`, `final_invoice:${B}`, `invoice:${A}`, "leave_allowance:x", "invoice:PR-1", null]);
    expect(selects(c)).toHaveLength(1);
    expect(selects(c)[0][1]).toEqual([[A, B]]);
    expect(Object.keys(out)).toEqual([`invoice:${A}`, `final_invoice:${B}`]);
    expect(out[`invoice:${A}`]).toEqual({ kind: "FINAL", who: "Probe SARL", amount: "1250000.00", currency: "XAF", on: "2026-12-24" });
  });

  it("a kind that cannot be read costs its own rows their facts, not the list", async () => {
    const c = db((sql, [ids]) => {
      if (/FROM supplier_invoice/.test(sql)) throw new Error("no");
      return ids.map((id) => ({ id, who: "Probe SARL" }));
    });
    const out = await facts.factsFor(c, [`supplier_invoice:${A}`, `invoice:${B}`]);
    expect(out).toEqual({ [`invoice:${B}`]: { who: "Probe SARL" } });
    expect(c.query.mock.calls.some(([sql]) => /ROLLBACK TO SAVEPOINT/.test(sql))).toBe(true);
  });
});

describe("withFacts", () => {
  const c = () => db((sql, [ids]) => ids.map((id) => ({ id, who: "Probe SARL" })));
  const row = (over) => ({ entity_ref: `invoice:${A}`, module_key: "MOD-51", ...over });

  it("puts the facts on the row, and touches nothing else of it", async () => {
    const [out] = await facts.withFacts(c(), [row({ amount_xaf: "5" })], { userId: "u1" });
    expect(out).toEqual({ ...row({ amount_xaf: "5" }), entity_facts: { who: "Probe SARL" } });
  });

  it("does not name the client on a row open to anyone, unless it was given to this person", async () => {
    const open = row({ module_key: null });
    expect(await facts.withFacts(c(), [open], { userId: "u1" })).toEqual([open]);
    expect((await facts.withFacts(c(), [{ ...open, assigned_user_id: "u1" }], { userId: "u1" }))[0].entity_facts).toBeTruthy();
    expect((await facts.withFacts(c(), [open], { isCeo: true }))[0].entity_facts).toBeTruthy();
  });
});
