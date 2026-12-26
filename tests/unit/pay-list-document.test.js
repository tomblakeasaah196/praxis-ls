"use strict";
/** The pay list Finance pays from (PAY-11): who, how, how much, in the reader's language. */

const k = require("../../src/services/documents/templates/kit");
const doc = require("../../src/services/documents/templates/pay-list-document");
const posting = require("../../src/modules/hr/payroll/payroll.posting");
const { text, box, summary, signers } = require("../helpers/printed-paper");

const ENTITY = { legal_name: "Example Logistics SARL" };
const print = (over = {}, language = "en") => doc.build({ ...doc.sampleData, month: posting.monthLabel("2026-07", language), ...over }, k.mergeCfg({}, { language }), ENTITY, null);
const rows = (html) => [...html.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)].map(([, row]) => [...row.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map(([, cell]) => text(cell))).filter((r) => r.length);

describe("the pay list", () => {
  test("lists the staff under the way they are paid, each way with what it must come to", () => {
    expect(rows(print())).toEqual([
      ["Bank Transfer", "968 000"],
      ["Jean Mballa EMP-0012", "Example Bank", "10005 00123 01234567890 45", "Jean Mballa", "448 000"],
      ["Awa Mbarga EMP-0007", "Example Bank", "10005 00123 09876543210 12", "Awa Mbarga", "520 000"],
      ["Mobile Money", "200 000"],
      ["Paul Essomba EMP-0021", "MTN", "+237 600 000 000", "Paul Essomba", "200 000"],
      ["Court attachment, Jean Mballa", "40 000"],
    ]);
  });

  test("ends on everything there is to pay: the staff, and what was withheld for others", () => {
    expect(summary(print())).toEqual([["Staff", "1 168 000"], ["Withheld for Others", "40 000"], ["Total to Pay (XAF)", "1 208 000"]]);
    // Nothing withheld: one figure, and no table for it.
    const plain = print({ others: [], others_total: 0 });
    expect(summary(plain)).toEqual([["Total to Pay (XAF)", "1 168 000"]]);
    expect(text(plain)).not.toContain("Withheld");
  });

  test("whoever has no account, or no way of being paid, is said and never left blank", () => {
    const html = print({
      rows: [
        { employee_name: "Awa Mbarga", payment_method: "BANK_TRANSFER", net_pay: 90000, missing: true },
        { employee_name: "Luc Essomba", payment_method: null, net_pay: 80000, missing: true },
      ],
    });
    expect(rows(html)).toEqual(expect.arrayContaining([
      ["Awa Mbarga", "", "Not on the employee page", "", "90 000"], ["Way of Paying Missing", "80 000"], ["Luc Essomba", "", "Not on the employee page", "", "80 000"],
    ]));
  });

  test("thirty people stand on one page, sixty go on under a heading that says which pay list it is", () => {
    const people = (n) => print({ rows: Array.from({ length: n }, (_, i) => ({ ...doc.sampleData.rows[i % 3], employee_name: `Person ${i}` })) });
    expect(people(30).split('class="sheet"')).toHaveLength(2);
    const long = people(60);
    expect(long.split('class="sheet"').length).toBeGreaterThan(2);
    expect(text(long)).toContain("Page 2 / ");
    for (let i = 0; i < 60; i += 1) expect(long).toContain(`Person ${i}<`);
  });

  test("says whether the payroll was already paid, and leaves no place to sign", () => {
    expect(box(print(), "Status")).toBe("Validated, to Pay");
    expect(box(print({ status: "DISBURSED" }), "Status")).toBe("Paid");
    expect(signers(print())).toEqual([]);
  });

  test("is in the reader's language, what a court attached included", () => {
    const fr = text(print({}, "fr"));
    for (const words of ["Liste de paie", "juillet 2026", "Validée, à payer", "Virement bancaire", "Saisie-arrêt, Jean Mballa", "Total à payer (XAF)"]) expect(fr).toContain(words);
    expect(fr).not.toMatch(/Pay List|Bank Transfer|Court attachment|Withheld/i);
    // A deduction somebody named keeps the name they gave it.
    expect(rows(print({ others: [{ label: "Union dues", amount: 40000 }] }, "fr")).at(-1)).toEqual(["Union dues", "40 000"]);
  });
});
