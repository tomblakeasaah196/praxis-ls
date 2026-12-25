"use strict";
/**
 * What the money papers say under their total.
 *
 *   · an invoice whose client had paid an advance says what was deducted and
 *     what is left to pay (INV-08), on the page and in the email that carries it;
 *   · a supplier's bill comes from the supplier, to us, and reads in the order
 *     it is paid: with VAT, less the tax withheld, what they receive (INV-06);
 *   · nothing prints as "-0" (E2E-101).
 */
const registry = require("../../src/services/documents/templates/registry");
const kit = require("../../src/services/documents/templates/kit");
const canonical = require("../../src/services/signatures/canonical");
const { facts } = require("../../src/services/documents/templates/document-facts");

const ENTITY = { legal_name: "Tenant SARL", address: "Douala", niu: "M0" };
const text = (html) => html.replace(/<style>[\s\S]*?<\/style>/g, "").replace(/<[^>]*>/g, " ").replace(/&amp;/g, "&").replace(/[\s\u00a0\u202f]+/g, " ").trim();
const page = (docType, language, over = {}) => {
  const tpl = registry.get(docType);
  return tpl.build({ ...tpl.sampleData, ...over }, { ...kit.defaults(), language }, ENTITY, null);
};
/** The rows under the lines, as [words, amount]. */
const rows = (html) => {
  const block = html.slice(html.indexOf('class="totals"'));
  return [...block.slice(0, block.indexOf("</table>")).matchAll(/<tr[^>]*><td>([\s\S]*?)<\/td><td[^>]*>([\s\S]*?)<\/td>/g)].map((m) => [text(m[1]), text(m[2])]);
};

const FEE = { label: "File Opening", qty: 1, unit: 269262, amount: 269262, tax: 19.25, tax_rate: 19.25 };
const BILLED = { lines: [FEE], totals: { service_ht: 269262, disbursement_total: 0, vat_total: 51833, total_ttc: 321095 } };

describe("an invoice after an advance", () => {
  test.each([
    ["en", ["Advance received", "-50 000 XAF"], ["Left to pay", "271 095 XAF"]],
    ["fr", ["Avance reçue", "-50 000 XAF"], ["Reste à payer", "271 095 XAF"]],
  ])("says what was deducted and what is left, under the total (%s)", (language, taken, left) => {
    const all = rows(page("FINAL_INVOICE", language, { ...BILLED, advance_received: 50000 }));
    expect(all.slice(-3)).toEqual([[language === "en" ? "Total" : "Total TTC", "321 095 XAF"], taken, left]);
  });

  test("an advance that covers it all leaves 0, and no advance leaves no such row", () => {
    expect(rows(page("FINAL_INVOICE", "en", { ...BILLED, advance_received: 321095 })).pop()).toEqual(["Left to pay", "0 XAF"]);
    for (const none of [0, null, undefined]) {
      expect(rows(page("FINAL_INVOICE", "en", { ...BILLED, advance_received: none })).pop()).toEqual(["Total", "321 095 XAF"]);
    }
  });

  test("the email that carries it says so too, and says nothing of an advance there was not", () => {
    const { sampleData } = registry.get("FINAL_INVOICE");
    const body = (language, advance) => text(registry.emailCopy("FINAL_INVOICE", { ...sampleData, ...BILLED, advance_received: advance }, { language, entity: ENTITY }).body);
    expect(body("en", 50000)).toContain("for 321 095 XAF, due on 26/08/2026. Your advance of 50 000 XAF is deducted, which leaves 271 095 XAF to pay.");
    expect(body("fr", 50000)).toContain("Votre avance de 50 000 XAF est déduite : il reste 271 095 XAF à payer.");
    expect(body("en", 0)).not.toMatch(/advance|\{|\[/);
  });

  test("the signed record does not move", () => {
    const { sampleData } = registry.get("FINAL_INVOICE");
    const hash = (advance) => canonical.hash("FINAL_INVOICE", { ...sampleData, ...BILLED, advance_received: advance });
    expect(hash(50000)).toBe(hash(undefined));
  });
});

describe("a supplier's bill", () => {
  const BILL = {
    lines: [{ label: "Lift off", qty: 1, unit: 150000, amount: 150000, vat_amount: 28875 }],
    totals: { service_ht: 150000, vat_total: 28875, wht_total: 3300, total_ttc: 178875, net_payable: 175575 },
  };

  test.each([
    ["en", [["Subtotal", "150 000 XAF"], ["VAT", "28 875 XAF"], ["Total", "178 875 XAF"], ["Tax withheld", "-3 300 XAF"], ["Amount to pay", "175 575 XAF"]]],
    ["fr", [["Total HT", "150 000 XAF"], ["TVA", "28 875 XAF"], ["Total TTC", "178 875 XAF"], ["Retenue à la source", "-3 300 XAF"], ["Net à payer", "175 575 XAF"]]],
  ])("reads in the order it is paid (%s)", (language, expected) => {
    expect(rows(page("SUPPLIER_INVOICE", language, BILL))).toEqual(expected);
  });

  test("with nothing withheld it ends at its total", () => {
    const totals = { ...BILL.totals, wht_total: 0, net_payable: 178875 };
    expect(rows(page("SUPPLIER_INVOICE", "en", { ...BILL, totals })).map(([w]) => w)).toEqual(["Subtotal", "VAT", "Total"]);
    expect(facts("SUPPLIER_INVOICE", { ...BILL, totals }).map((f) => f.key)).not.toContain("net_payable");
    expect(facts("SUPPLIER_INVOICE", BILL)).toContainEqual({ key: "net_payable", value: 175575, kind: "money", currency: "XAF" });
  });

  test.each([["en", "Supplier", "Billed to"], ["fr", "Fournisseur", "Facturé à"]])("comes from the supplier, to us (%s)", (language, from, to) => {
    const parties = text(page("SUPPLIER_INVOICE", language, { ...BILL, party: { name: "Example Haulage SARL", lines: ["Kribi"] } })
      .match(/(<div class="parties">[\s\S]*?)<table/)[1]);
    expect(parties).toBe(`${from} Example Haulage SARL Kribi ${to} Tenant SARL Douala NIU M0`);
  });

  test("each line shows the VAT it was entered with, not one worked out from a rate", () => {
    const lines = [{ ...BILL.lines[0], vat_amount: 28875, tax_rate: 19.25 }, { label: "Stamp", qty: 1, unit: 1000, amount: 1000, vat_amount: 0 }];
    const html = page("SUPPLIER_INVOICE", "en", { lines, totals: { ...BILL.totals, service_ht: 151000, total_ttc: 179875 } });
    const cells = [...html.slice(html.indexOf('class="items"')).matchAll(/<tr>([\s\S]*?)<\/tr>/g)].slice(1, 3)
      .map(([, r]) => [...r.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((c) => text(c[1])));
    expect(cells.map((c) => c[3])).toEqual(["28 875 XAF", "0 XAF"]);
  });
});

test.each(["en", "fr"])("a credit note of a charge without VAT prints 0, never -0 (%s)", (language) => {
  const over = { lines: [{ label: "Stamp Duty", qty: 1, unit: 20000, amount: 20000, tax: 0, tax_rate: null, is_disbursement: true }], totals: { service_ht: 0, disbursement_total: 20000, vat_total: 0, total_ttc: 20000 } };
  const html = text(page("CREDIT_NOTE", language, over));
  expect(html).not.toMatch(/-\s?0 XAF/);
  expect(html).toContain("-20 000 XAF");
});
