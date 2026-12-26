/**
 * What an invoice still owes has one definition (E2E-77): its total less the
 * money received, the advance deducted and the credit notes.
 *
 * Ten readers each worked it out as the total less the money received, so with
 * an advance deducted or a credit note posted, the ledger said settled while
 * the reminders and the client's page went on asking for the full amount. The
 * figures themselves are proven on a real database
 * (tests/integration/party-own-accounts.test.js); this keeps a new reader from
 * working out its own.
 */
const fs = require("fs");
const path = require("path");
const owed = require("../../src/shared/finance/invoice-owed.sql");

const SRC = path.join(__dirname, "..", "..", "src");
const DEFINITION = path.join("shared", "finance", "invoice-owed.sql.js");

function walk(dir, out = []) {
  for (const name of fs.readdirSync(dir)) {
    const p = path.join(dir, name);
    if (fs.statSync(p).isDirectory()) walk(p, out);
    else if (name.endsWith(".js")) out.push(p);
  }
  return out;
}

describe("what is still owed", () => {
  it("counts the money received, the advance deducted and the credit notes, never below zero", () => {
    const sql = owed.owedSql("inv");
    expect(sql).toMatch(/^GREATEST\(inv\.total_ttc - /);
    expect(sql).toContain("owed_pa.invoice_id = inv.invoice_id");
    expect(sql).toContain("inv.advance_applied");
    expect(sql).toContain("owed_cn.reverses_invoice_id = inv.invoice_id");
    expect(sql).toContain(`owed_cn.status IN ${owed.POSTED_SQL}`);
  });

  it("a supplier is owed their bill less the tax withheld from it", () => {
    expect(owed.supplierOwedSql("si")).toBe("GREATEST((si.amount_ttc - COALESCE(si.wht_total, 0)) - COALESCE(si.amount_paid, 0), 0)");
  });

  it("a bill that waits comes to its lines and VAT, and to nothing rather than 0 with no line yet", () => {
    const sql = owed.billTotalSql("si");
    expect(sql).toMatch(/^CASE WHEN si\.status IN \('DRAFT','MATCHED'\) THEN NULLIF\(\(COALESCE\(si\.vat_total, 0\) \+ /);
    expect(sql).toContain("bill_l.supplier_invoice_id = si.supplier_invoice_id");
    expect(sql).toMatch(/ELSE si\.amount_ttc END$/);
  });

  it("refuses an alias that is not a plain name", () => {
    for (const bad of ["i; DROP TABLE invoice", "", "i.x"]) {
      expect(() => owed.owedSql(bad)).toThrow(/bad alias/);
      expect(() => owed.supplierOwedSql(bad)).toThrow(/bad alias/);
      expect(() => owed.billTotalSql(bad)).toThrow(/bad alias/);
      expect(() => owed.invoiceDateSql(bad)).toThrow(/bad alias/);
    }
  });

  // A sum over one RECEIPT says what is left of the receipt, not of an invoice (INV-09).
  const own = /\b(total_ttc|amount_ttc)\s*-\s|SUM\((\w+\.)?amount\)[^;]{0,60}\bFROM payment_allocation\b(?![^;]{0,90}\bWHERE \w+\.receipt_id = )/;

  it.each([
    ["SELECT SUM(pa.amount) FROM payment_allocation pa WHERE pa.invoice_id = i.invoice_id", true],
    ["SELECT SUM(pa.amount) FROM payment_allocation pa JOIN payment_receipt r ON r.receipt_id = pa.receipt_id WHERE pa.invoice_id = i.invoice_id", true],
    ["i.total_ttc - COALESCE(p.paid, 0)", true],
    ["SELECT SUM(pa.amount) FROM payment_allocation pa WHERE pa.receipt_id = r.receipt_id", false],
  ])("knows a second definition when it sees one: %s", (sql, caught) => {
    expect(own.test(sql)).toBe(caught);
  });

  it("nothing else subtracts payments from an invoice or a supplier's bill", () => {
    const found = walk(SRC)
      .filter((p) => !p.endsWith(DEFINITION))
      .filter((p) => own.test(fs.readFileSync(p, "utf8")))
      .map((p) => path.relative(SRC, p).split(path.sep).join("/"));
    expect(found).toEqual([]);
  });
});
