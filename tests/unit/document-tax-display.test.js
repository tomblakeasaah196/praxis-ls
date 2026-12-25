"use strict";
/**
 * The VAT column of a document is an AMOUNT, on every line (owner, 23/12/2026:
 * "TVA column should show amount not rate. It should always show the amount").
 *
 *   · every template with a VAT column is read here, in both languages: a rate,
 *     a word or a blank in it fails, and so does a column that does not add up
 *     to the VAT printed under it;
 *   · the rate is said once, beside the total;
 *   · none of it reaches the signed record.
 */
const registry = require("../../src/services/documents/templates/registry");
const kit = require("../../src/services/documents/templates/kit");
const canonical = require("../../src/services/signatures/canonical");
const { withVat, vatRows, addUp } = require("../../src/services/documents/templates/vat-amounts");
const { groupLines } = require("../../src/services/documents/templates/client-headings");

const ENTITY = { legal_name: "Tenant SARL", address: "Douala", niu: "M0" };
const cfg = (language) => ({ ...kit.defaults(), language });
const text = (html) => html.replace(/<[^>]*>/g, "").replace(/&amp;/g, "&").replace(/[\s\u00a0\u202f]+/g, " ").trim();
const cells = (row) => [...row.matchAll(/<t[hd]([^>]*)>([\s\S]*?)<\/t[hd]>/g)].map(([, attr, inner]) => ({ wide: /colspan/.test(attr), text: text(inner) }));
const figure = (s) => Number(s.replace(/[^\d,.-]/g, "").replace(",", "."));

/** The VAT cells of a printed page, or null when it has no VAT column. */
function vatColumn(html) {
  for (const [, table] of html.matchAll(/<table[^>]*>([\s\S]*?)<\/table>/g)) {
    const [head, ...body] = table.split(/<tr/).slice(1).map((r) => cells(`<tr${r}`));
    const at = (head || []).findIndex((c) => /^(VAT|TVA)( \(\w+\))?$/.test(c.text));
    if (at >= 0 && head.some((c) => /^(Description|Désignation)$/.test(c.text))) {
      return body.filter((r) => r.length && !r.some((c) => c.wide)).map((r) => r[at].text);
    }
  }
  return null;
}
const print = (tpl, language, data = tpl.sampleData) => tpl.build(data, cfg(language), ENTITY, null);

describe("every document that has a VAT column", () => {
  const withColumn = Object.values(registry.TEMPLATES).filter((tpl) => vatColumn(print(tpl, "en"))).map((tpl) => tpl.docType).sort();

  test("are these; a purchase request, which records no VAT, has none", () => {
    expect(withColumn).toEqual(["COSTING", "CREDIT_NOTE", "FINAL_INVOICE", "PROFORMA_ADVANCE", "PURCHASE_ORDER", "QUOTATION", "SUPPLIER_INVOICE"]);
    expect(print(registry.get("PURCHASE_REQUEST"), "en")).toContain("Estimated total");
  });

  test.each(withColumn.flatMap((t) => [[t, "en"], [t, "fr"]]))("%s (%s): an amount on every line, adding up to the total", (docType, language) => {
    const tpl = registry.get(docType);
    const column = vatColumn(print(tpl, language));
    expect(column.length).toBeGreaterThan(0);
    for (const cell of column) expect(cell).toMatch(/^\d[\d ]*([.,]\d+)?( XAF)?$/);
    expect(column.reduce((sum, c) => sum + figure(c), 0)).toBe(tpl.sampleData.totals.vat_total);
  });

  test.each([["en", "VAT 19.25%"], ["fr", "TVA 19,25 %"]])("the rate is said once, beside the total (%s)", (language, label) => {
    for (const docType of withColumn.filter((t) => t !== "COSTING")) {
      expect([docType, text(print(registry.get(docType), language)).split(label).length - 1]).toEqual([docType, 1]);
    }
  });
});

/** What stands over a total says how it is reached: a credit note of 10,000 and 1,925 of VAT came to 31,925 (E2E-90). */
describe("an invoice and a credit note", () => {
  const FEE = { label: "File Opening", qty: 1, unit: 10000, amount: 10000, tax: 19.25, tax_rate: 19.25 };
  const PAID = { label: "Port Charges", qty: 1, unit: 20000, amount: 20000, tax: 0, tax_rate: null, is_disbursement: true };
  const WHOLE = { lines: [FEE, PAID], totals: { service_ht: 10000, disbursement_total: 20000, vat_total: 1925, total_ttc: 31925 } };
  const NO_COST = { lines: [FEE], totals: { service_ht: 10000, disbursement_total: 0, vat_total: 1925, total_ttc: 11925 } };
  /** The rows under the lines, as [words, amount]. */
  const totals = (docType, language, over) => {
    const html = print(registry.get(docType), language, { ...registry.get(docType).sampleData, ...over });
    const block = html.slice(html.indexOf('class="totals"'));
    return [...block.slice(0, block.indexOf("</table>")).matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)]
      .map(([, row]) => cells(row).map((c) => c.text)).map(([words, sum]) => [words, figure(sum.replace(/\s/g, ""))]);
  };

  test.each([
    ["FINAL_INVOICE", "en", 1, ["Subtotal", "Disbursements", "VAT 19.25%", "Total"]],
    ["FINAL_INVOICE", "fr", 1, ["Total HT", "Débours", "TVA 19,25 %", "Total TTC"]],
    ["CREDIT_NOTE", "en", -1, ["Subtotal", "Disbursements", "VAT 19.25%", "Credit total"]],
    ["CREDIT_NOTE", "fr", -1, ["Total HT", "Débours", "TVA 19,25 %", "Total avoir TTC"]],
  ])("%s (%s) shows every part of its total", (docType, language, sign, words) => {
    const rows = totals(docType, language, WHOLE);
    expect(rows).toEqual(words.map((w, i) => [w, sign * [10000, 20000, 1925, 31925][i]]));
  });

  test("with nothing paid for the client there is no such row", () => {
    for (const docType of ["FINAL_INVOICE", "CREDIT_NOTE"]) expect(totals(docType, "en", NO_COST).map(([w]) => w)).not.toContain("Disbursements");
  });

  test.each([["en", "Draft"], ["fr", "Brouillon"]])("without a number it says it is a draft (%s), never a code", (language, word) => {
    for (const docType of ["FINAL_INVOICE", "CREDIT_NOTE"]) {
      const tpl = registry.get(docType);
      const page = text(print(tpl, language, { ...tpl.sampleData, number: null, draft: true }));
      expect([docType, page.includes(word)]).toEqual([docType, true]);
      expect(page).not.toMatch(/null|undefined/);
    }
  });
});

/** A credit note lists its charges one by one: each is worded in the sheet's language, whatever language Finance typed it in. */
describe("a charge from the catalogue", () => {
  const { sampleData, build } = registry.get("CREDIT_NOTE");
  const names = { dictionary_label_en: "File Opening", dictionary_label_fr: "Ouverture de Dossier" };
  const lines = ["File Opening", "Weekend release"].map((label) => ({ ...sampleData.lines[0], label, ...names }));

  test.each([["en", "File Opening"], ["fr", "Ouverture de Dossier"]])("is named in the language of the page (%s), and words typed by hand stay as typed", (language, name) => {
    const page = text(build({ ...sampleData, lines }, cfg(language), ENTITY, null));
    expect(page.split(name).length - 1).toBe(1);
    expect(page).toContain("Weekend release");
  });
});

describe("the amounts", () => {
  const line = (amount, tax_rate, extra = {}) => ({ label: "Line", qty: 1, unit: amount, amount, tax: 19.25, tax_rate, ...extra });

  test("lines rounded one by one still add up to the total, the furthest rounded taking the franc", () => {
    // 632,555 + 73,997 + 35,708.75 + 23,100 + 48,125 + 31,762.5 = 845,248.25
    const lines = [3286000, 384400, 185500, 120000, 250000, 165000].map((a) => line(a, 19.25));
    const vat = withVat(lines, { total: 845248.25, decimals: 0 }).map((l) => l.vat);
    expect(vat).toEqual([632555, 73997, 35709, 23100, 48125, 31762]);
    expect(vat.reduce((a, b) => a + b, 0)).toBe(845248);
  });

  test("only a rounding difference is shared out: a total that disagrees is left to be seen", () => {
    expect(addUp([173250, 34650], 250000, 0)).toEqual([173250, 34650]);
    expect(addUp([10.004, 10.004], 20.01, 2)).toEqual([10.01, 10]);
  });

  test("a disbursement, a line at 0 % and a line with no tax code carry 0", () => {
    const lines = [line(1000, 19.25), line(1000, 0), line(1000, null), line(1000, null, { is_disbursement: true })];
    expect(withVat(lines, { total: 192.5 }).map((l) => l.vat)).toEqual([192.5, 0, 0, 0]);
  });

  test("a document that does not know each line's VAT has no column; one with no VAT at all has zeros", () => {
    const plain = [{ label: "Paper", qty: 1, unit: 100, amount: 100 }];
    expect(withVat(plain, { total: null })).toBeNull();
    expect(withVat(plain, { total: 19.25 })).toBeNull();
    expect(withVat(plain, { total: 0 }).map((l) => l.vat)).toEqual([0]);
  });

  test("one total row for each rate charged; a rate that charges nothing gets none", () => {
    const rows = (lines, total) => vatRows(withVat(lines, { total, decimals: 0 }), total, { decimals: 0 }).map((r) => [r.label.en, r.amount]);
    expect(rows([line(1000, 19.25), line(1000, 0)], 193)).toEqual([["VAT 19.25%", 193]]);
    expect(rows([line(1000, 19.25), line(1000, 10)], 293)).toEqual([["VAT 19.25%", 193], ["VAT 10%", 100]]);
    expect(rows([line(1000, 0)], 0)).toEqual([["VAT 0%", 0]]);
    expect(rows([line(1000, null, { is_disbursement: true })], 0)).toEqual([["VAT", 0]]);
  });

  test("a family whose fees carry two rates prints both, each naming its rate", () => {
    const FREIGHT = { client_heading_code: "FREIGHT", client_heading_en: "Freight", client_heading_fr: "Fret" };
    const lines = withVat([line(900000, 19.25, FREIGHT), line(100000, 0, FREIGHT), line(50000, null, { ...FREIGHT, is_disbursement: true })], { total: 173250, decimals: 0 })
      .map((l) => ({ ...l, tax: l.tax_rate }));
    expect(groupLines(lines, "en").map((l) => [l.label, l.amount, l.vat])).toEqual([
      ["Freight: Disbursements", 50000, 0],
      ["Freight: Service Fee, VAT 0%", 100000, 0],
      ["Freight: Service Fee, VAT 19.25%", 900000, 173250],
    ]);
    expect(groupLines(lines, "fr")[2].label).toBe("Fret\u00a0: Honoraires, TVA 19,25\u00a0%");
  });
});

test("the signed record does not move: the true rate and the amount travel beside what is hashed", () => {
  const doc = (lines) => ({
    number: "Q-1", date: "2026-09-27", valid_until: "2026-10-27", currency: "XAF", party: { name: "CIMENCAM", lines: [] }, lines,
    totals: { service_ht: 100000, vat_total: 0, total_ttc: 150000 },
  });
  const signed = [
    { label: "Handling", qty: 1, unit: 100000, tax: 19.25, amount: 100000 },
    { label: "Customs duty", qty: 1, unit: 50000, tax: 19.25, amount: 50000 },
  ];
  const now = [{ ...signed[0], tax_rate: 0 }, { ...signed[1], tax_rate: null, is_disbursement: true }];
  expect(canonical.hash("QUOTATION", doc(now))).toBe(canonical.hash("QUOTATION", doc(signed)));
  expect(vatColumn(registry.get("QUOTATION").build({ ...doc(now), client_headings: [] }, cfg("en"), ENTITY, null))).toEqual(["0", "0"]);
});
