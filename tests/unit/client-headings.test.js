"use strict";
/**
 * PR 2 (tenant review "meeting 5") — quotations and invoices print one line per
 * client heading, while storing and signing the detailed lines. One line also
 * when a family mixes our fees with amounts paid for the client (QUO-02).
 */
const { groupLines, resolveHeading } = require("../../src/services/documents/templates/client-headings");
const TPL = require("../../src/services/documents/templates/registry");

const CUSTOMS = { client_heading_code: "CUSTOMS_FORMALITIES", client_heading_fr: "Formalités Douanières", client_heading_en: "Customs Formalities", client_heading_sort: 10 };
const PORT = { client_heading_code: "PORT_TERMINAL", client_heading_fr: "Frais Portuaires et de Terminal", client_heading_en: "Port & Terminal Charges", client_heading_sort: 40 };
const REGISTRY = [
  { code: "CUSTOMS_FORMALITIES", fr: "Formalités Douanières", en: "Customs Formalities", sort: 10 },
  { code: "PORT_TERMINAL", fr: "Frais Portuaires et de Terminal", en: "Port & Terminal Charges", sort: 40 },
];
const line = (label, amount, patch) => ({ label, qty: 1, unit: amount, amount, tax: patch.is_disbursement ? null : 19.25, ...patch });

// The meeting's own example: Customs Formalities is six costing lines.
const DETAIL = [
  line("Customs duties", 300000, { is_disbursement: true, ...CUSTOMS }),
  line("Declaration fee", 20000, { is_disbursement: true, ...CUSTOMS }),
  line("Clearance fee", 150000, { is_disbursement: false, ...CUSTOMS }),
  line("Officer transport to customs", 20000, { is_disbursement: false, ...CUSTOMS }),
  line("Gate pass", 5000, { is_disbursement: true, ...CUSTOMS }),
  line("Scanner", 5000, { is_disbursement: true, ...CUSTOMS }),
  line("THC", 300000, { is_disbursement: true, ...PORT }),
];

describe("groupLines — the printed client lines", () => {
  test("six customs lines become one, whatever they are made of", () => {
    const out = groupLines(DETAIL, "en", REGISTRY);
    expect(out.map((l) => [l.label, l.amount, l.is_disbursement])).toEqual([
      ["Customs Formalities", 500000, false],
      ["Port & Terminal Charges", 300000, true],
    ]);
  });

  test("a rate is said of a family only when all of it is taxed at that one", () => {
    const fee = (tax) => line("Fee", 1000, { tax, ...CUSTOMS });
    expect(groupLines([fee(19.25), fee(19.25)], "en", REGISTRY)[0].tax).toBe(19.25);
    expect(groupLines([fee(19.25), fee(0)], "en", REGISTRY)[0].tax).toBeNull();
    expect(groupLines(DETAIL, "en", REGISTRY).map((l) => l.tax)).toEqual([null, null]);
  });

  test("the grouped lines add up to exactly the detail", () => {
    const sum = (ls) => ls.reduce((a, l) => a + l.amount, 0);
    expect(sum(groupLines(DETAIL, "en", REGISTRY))).toBe(sum(DETAIL));
  });

  test("French headings in a French document; English, never both, otherwise (LNG-01)", () => {
    expect(groupLines(DETAIL, "fr", REGISTRY)[0].label).toBe("Formalités Douanières");
    expect(groupLines(DETAIL, "bilingual", REGISTRY)[1].label).toBe(groupLines(DETAIL, "en", REGISTRY)[1].label);
    expect(groupLines(DETAIL, "bilingual", REGISTRY)[1].label).not.toContain(" / ");
  });

  test("a family made up for this file groups its lines under its own text", () => {
    const out = groupLines([
      line("Leg 1", 1000, { is_disbursement: true, client_heading: "DAP Douala–Bangui" }),
      line("Leg 2", 2000, { is_disbursement: true, client_heading: "dap douala–bangui" }),
    ], "en", REGISTRY);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ label: "DAP Douala–Bangui", amount: 3000 });
  });

  test("an override naming a registry heading — by code or name — IS that heading, bilingual", () => {
    const moved = line("Stevedoring", 1000, { is_disbursement: true, client_heading: "PORT_TERMINAL", ...CUSTOMS });
    expect(resolveHeading(moved, REGISTRY)).toMatchObject({ key: "PORT_TERMINAL", fr: "Frais Portuaires et de Terminal" });
    expect(resolveHeading({ client_heading: "port & terminal charges" }, REGISTRY).key).toBe("PORT_TERMINAL");
  });

  test("a line with no heading prints under Other Charges, last", () => {
    const out = groupLines([line("Misc", 10, { is_disbursement: false }), ...DETAIL], "en", REGISTRY);
    expect(out[out.length - 1]).toMatchObject({ label: "Other Charges", amount: 10 });
  });
});

describe("the printed quotation and invoice are grouped; their data is not", () => {
  const cfg = { language: "en", show: {} };
  const entity = { legal_name: "Tenant SARL", address: "Douala", niu: "M0" };
  // A quotation's own subtotal holds both kinds of charge; an invoice keeps them apart.
  const totals = { QUOTATION: { service_ht: 800000 }, FINAL_INVOICE: { service_ht: 170000, disbursement_total: 630000 } };
  const html = (docType, language = "en") =>
    TPL.TEMPLATES[docType].build({ number: "Q-1", date: "2026-09-27", lines: DETAIL, client_headings: REGISTRY, totals: { ...totals[docType], vat_total: 32725, total_ttc: 832725 }, currency: "XAF" }, { ...cfg, language }, entity, null);
  const cells = (out) => out.split("<tr").slice(1)
    .map((r) => r.split("</tr>")[0].split("<td").slice(1).map((c) => c.replace(/^[^>]*>/, "").replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/&#39;/g, "'").replace(/\s+/g, " ").trim()));

  test.each(["QUOTATION", "FINAL_INVOICE"])("%s prints one row to a family, not the costing's lines", (docType) => {
    const out = html(docType);
    const rows = cells(out).filter((c) => /^(Customs|Port)/.test(c[0] || ""));
    expect(rows.map((c) => c[0])).toEqual(["Customs Formalities", "Port & Terminal Charges"]);
    expect(rows[0].some((c) => /^500 000\b/.test(c))).toBe(true);
    expect(out).not.toContain("Officer transport to customs");
    expect(out).not.toContain("Gate pass");
  });

  test.each([
    ["en", ["Services, taxed (XAF)", "VAT 19.25% (XAF)", "Disbursement (XAF)"]],
    ["fr", ["Prestations taxées (XAF)", "TVA 19,25 % (XAF)", "Débours (XAF)"]],
  ])("the two papers say the same of the total, in %s", (language, labels) => {
    for (const docType of ["QUOTATION", "FINAL_INVOICE"]) {
      const out = html(docType, language);
      const text = out.replace(/<style[\s\S]*?<\/style>/g, " ").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
      const at = labels.map((l) => text.indexOf(l));
      expect(at.every((n, i) => n > 0 && (i === 0 || n > at[i - 1]))).toBe(true);
      for (const [i, amount] of ["170 000", "32 725", "630 000"].entries()) expect(text.slice(at[i] + labels[i].length).trim().startsWith(amount)).toBe(true);
      // The rows are plain (owner, 25/12/2026).
      expect(text).not.toMatch(/at cost|coût réel/i);
    }
  });
});

/**
 * Meeting 6, owner decision G2 — the family order chosen on the document is the
 * order printed. Without one, the registry's order (Financial Dictionary ›
 * Settings › Client headings) stands.
 */
describe("family order — per document, with the registry as the default", () => {
  const CUSTOM = line("DAP Douala–Bangui", 50000, { is_disbursement: false, client_heading: "DAP Douala–Bangui" });
  const labels = (out) => out.map((l) => l.label);

  test("no order: the registry's", () => {
    expect(labels(groupLines([...DETAIL, CUSTOM], "en", REGISTRY))).toEqual([
      "Customs Formalities",
      "Port & Terminal Charges",
      "DAP Douala–Bangui",
    ]);
  });

  test("the document's order wins, families it does not name follow in registry order", () => {
    const out = groupLines([...DETAIL, CUSTOM], "en", REGISTRY, ["custom:dap douala–bangui", "PORT_TERMINAL"]);
    expect(labels(out)).toEqual([
      "DAP Douala–Bangui",
      "Port & Terminal Charges",
      "Customs Formalities",
    ]);
  });

  test("an order naming a family the document no longer has is harmless", () => {
    expect(labels(groupLines(DETAIL, "en", REGISTRY, ["GONE", "PORT_TERMINAL"]))[0]).toBe("Port & Terminal Charges");
  });

  test("the printed quotation follows family_order; the signed lines do not move", () => {
    const html = TPL.TEMPLATES.QUOTATION.build(
      { number: "Q-2", date: "2026-10-02", lines: DETAIL, client_headings: REGISTRY, family_order: ["PORT_TERMINAL", "CUSTOMS_FORMALITIES"], totals: { service_ht: 170000, vat_total: 32725, total_ttc: 832725 }, currency: "XAF" },
      { language: "en", show: {} },
      { legal_name: "Tenant SARL", address: "Douala", niu: "M0" },
      null,
    );
    expect(html.indexOf("Port &amp; Terminal Charges")).toBeGreaterThan(-1);
    expect(html.indexOf("Port &amp; Terminal Charges")).toBeLessThan(html.indexOf("Customs Formalities"));
  });
});
