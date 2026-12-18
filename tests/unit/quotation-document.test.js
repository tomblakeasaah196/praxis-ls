"use strict";
/**
 * The quotation, printed as ONE document (owner, 17/12/2026: "No more Full
 * Proposal. We have just the commercial terms"; E2E-11, E2E-12).
 *
 *   1. The price table, family by family: a family set to Show Lines prints
 *      its lines; One Total and One Price print one row (two when it mixes
 *      disbursements with fees). The rows always add up to the totals.
 *   2. Notes and Terms print as typed: bullets as bullets, numbers as numbers.
 *   3. No Full Proposal sections, whatever is stored.
 *   4. One language per sheet; dates day-first; no em dash a client reads.
 */
const registry = require("../../src/services/documents/templates/registry");
const doc = require("../../src/services/documents/templates/quotation-document");
const rules = require("../../src/modules/commercial/quotation/quotation.rules");

const entity = { legal_name: "Smart Logistics SARL", address: "Douala", niu: "M0123" };
const cfg = (language) => ({ language, show: { signature: true } });

const record = (over = {}) => ({
  number: "DEV-2026-0042",
  date: "2026-11-03T10:00:00.000Z",
  valid_until: "2026-12-03",
  currency: "XAF",
  title: "Sea freight, Douala to N'Djamena",
  version: 2,
  party: { name: "CIMENCAM SA", lines: ["NIU P0123"] },
  payment_terms_days: 30,
  lines: [
    { label: "Ocean freight 40ft", qty: 2, unit: 450000, tax: 19.25, tax_rate: 19.25, amount: 900000, client_heading_code: "FREIGHT", client_heading_en: "Freight", client_heading_fr: "Fret", client_heading_sort: 10 },
    { label: "Bunker surcharge", qty: 2, unit: 50000, tax: 19.25, tax_rate: 19.25, amount: 100000, client_heading_code: "FREIGHT", client_heading_en: "Freight", client_heading_fr: "Fret", client_heading_sort: 10 },
    { label: "Port handling", qty: 1, unit: 185500, tax: 19.25, tax_rate: 19.25, amount: 185500, client_heading_code: "PORT", client_heading_en: "Port", client_heading_fr: "Port", client_heading_sort: 20 },
    { label: "Customs duties (advance)", qty: 1, unit: 320000, tax: 19.25, tax_rate: null, amount: 320000, is_disbursement: true, client_heading_code: "CUSTOMS", client_heading_en: "Customs", client_heading_fr: "Douane", client_heading_sort: 5 },
  ],
  client_headings: [],
  totals: { service_ht: 1505500, vat_total: 228233.75, total_ttc: 1733733.75 },
  // Stored by a quotation from before 17/12/2026: never printed now.
  sections: [{ section_key: "needs", enabled: true, body_en: "Two boxes a month, cleared in Douala." }],
  notes: "Included:\n- port handling\n- one declaration\n  - in Douala\n\nNot included:\n1. demurrage\n2. inspection",
  terms: "Disbursements at cost.",
  family_billing: {},
  contact: { name: "Awa Ndiaye", email: "awa@example.com", phone: null },
  ...over,
});

/** What a reader sees: the markup without its stylesheets and comments. */
const visible = (h) => h.replace(/<style[\s\S]*?<\/style>/g, "").replace(/<!--[\s\S]*?-->/g, "").replace(/<[^>]+>/g, " ");
const html = (over = {}, language = "en") => registry.get("QUOTATION").build(record(over), cfg(language), entity, null);
const rowsOf = (over = {}, language = "en") => doc.priceRows(record(over), cfg(language));
const sum = (rows) => Math.round(rows.filter((r) => r.kind !== "family").reduce((a, r) => a + r.amount, 0) * 100) / 100;

describe("each family prints its way", () => {
  test("by default every family is one row, as before the worksheet", () => {
    const rows = rowsOf();
    expect(rows.every((r) => r.kind === "group")).toBe(true);
    expect(rows.find((r) => r.label === "Freight").amount).toBe(1000000);
    expect(sum(rows)).toBe(1505500);
  });

  test("Show Lines prints the family's name, then each line with its quantity and price", () => {
    const rows = rowsOf({ family_billing: { FREIGHT: "LINES" } });
    const at = rows.findIndex((r) => r.kind === "family" && r.label === "Freight");
    expect(at).toBeGreaterThanOrEqual(0);
    expect(rows.slice(at + 1, at + 3).map((r) => [r.kind, r.label, r.qty, r.unit, r.amount])).toEqual([
      ["line", "Ocean freight 40ft", 2, 450000, 900000],
      ["line", "Bunker surcharge", 2, 50000, 100000],
    ]);
    // The rows still add up to the subtotal.
    expect(sum(rows)).toBe(1505500);
  });

  test("One Price prints one row, like One Total", () => {
    expect(rowsOf({ family_billing: { FREIGHT: "PRICE" } })).toEqual(rowsOf({ family_billing: { FREIGHT: "TOTAL" } }));
  });

  test("an unknown choice reads as One Total", () => {
    expect(rowsOf({ family_billing: { FREIGHT: "BANANA" } })).toEqual(rowsOf());
  });

  test("the families keep the document's order", () => {
    const rows = rowsOf({ family_order: ["PORT", "FREIGHT", "CUSTOMS"] });
    expect(rows.map((r) => r.label).filter((l) => ["Port", "Freight", "Customs"].some((f) => l.startsWith(f)))[0]).toMatch(/^Port/);
  });
});

describe("notes and terms print as typed (E2E-12)", () => {
  test("bullets print as a bullet list, nested; numbers as a numbered list", () => {
    const h = html();
    expect(h).toMatch(/<ul class="q-p"><li>port handling<\/li><li>one declaration<ul class="q-p"><li>in Douala<\/li><\/ul><\/li><\/ul>/);
    expect(h).toMatch(/<ol class="q-p"><li>demurrage<\/li><li>inspection<\/li><\/ol>/);
    expect(h).toContain("Disbursements at cost.");
    expect(h).toContain("30 days from invoice");
  });

  test("nothing typed becomes markup", () => {
    expect(html({ notes: "<script>x</script>" })).toContain("&lt;script&gt;x&lt;/script&gt;");
  });
});

describe("one document: no Full Proposal", () => {
  test("stored proposal sections never print", () => {
    const h = html();
    expect(h).not.toContain("Your Needs");
    expect(h).not.toContain("Two boxes a month");
    expect(h).toContain("Pricing");
    expect(h).toContain("Terms");
    expect(h).toContain("How to Accept");
  });

  test("the title is Quotation, Devis in French; a draft says Draft", () => {
    expect(html()).toContain("Quotation");
    expect(html({}, "fr")).toContain("Devis");
    expect(html({ number: null })).toContain("Draft");
    expect(html({ number: null }, "fr")).toContain("Brouillon");
  });
});

describe("one language per sheet", () => {
  test("French chrome in sentence case", () => {
    const h = html({}, "fr");
    expect(h).toContain("Conditions");
    expect(h).toContain("Pour accepter");
    expect(h).not.toContain("How to Accept");
  });

  test("a quotation offers its own language only; none (or a legacy BILINGUAL) reads as English", () => {
    expect(rules.languagesOf({ language: "BILINGUAL" })).toEqual(["EN"]);
    expect(rules.languagesOf({ language: null })).toEqual(["EN"]);
    expect(rules.languagesOf({ language: "FR" })).toEqual(["FR"]);
    expect(rules.pickLanguage({ language: "FR" }, "EN")).toBe("FR");
    expect(rules.pickLanguage({ language: "BILINGUAL" }, "fr")).toBe("EN");
  });
});

describe("what a client reads", () => {
  test.each(["en", "fr"])("%s: day-first dates, no em dash", (language) => {
    const h = html({ family_billing: { FREIGHT: "LINES" } }, language);
    expect(h).toContain("03/11/2026");
    expect(h).toContain("03/12/2026");
    expect(h).not.toMatch(/2026-11-03|2026-12-03/);
    expect(visible(h)).not.toContain("—");
  });

  test("the sample record renders, for the Document Studio", () => {
    const t = registry.get("QUOTATION");
    const h = t.build(t.sampleData, cfg("en"), entity, null);
    expect(h).toContain("Pricing");
    expect(h).toContain("<ol");
    expect(visible(h)).not.toContain("—");
  });
});
