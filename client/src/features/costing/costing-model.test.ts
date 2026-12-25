/**
 * The costing model's small rules, pinned (end-to-end test of 17/12/2026).
 */
import { describe, it, expect } from "vitest";
import {
  NO_VAT,
  deboursVatChoice,
  fromSaved,
  parseTyped,
  qtyText,
  toPayload,
  vatWords,
  withVatDefault,
  type LineDraft,
  type VatCode,
} from "./costing-model";

// Rates as the API sends them: text.
const CODES: VatCode[] = [
  { tax_code_id: "tc-std", code: "TVA_STD", rate_percent: "19.2500" },
  { tax_code_id: "tc-exp", code: "TVA_EXPORT", rate_percent: "0.0000" },
];
const STD = CODES[0];

const debours = (patch: Partial<LineDraft> = {}): LineDraft => ({
  label: "Terminal Handling",
  qty: 1,
  unit_cost: 100_000,
  is_disbursement: true,
  ...patch,
});

describe("E2E-01: rates are numbers by the time they are sent", () => {
  it("a disbursement born from a text rate carries a number, and its code", () => {
    const l = withVatDefault(debours(), STD, 0);
    expect(l.upstream_vat_rate_percent).toBe(19.25);
    expect(l.upstream_vat_tax_code_id).toBe("tc-std");
    expect(l.upstream_vat_amount).toBe(19_250);
    const p = toPayload(l);
    expect(p.upstream_vat_rate_percent).toBe(19.25);
    expect(p.upstream_vat_tax_code_id).toBe("tc-std");
  });

  it("a service line born from a text rate carries a number", () => {
    const l = withVatDefault({ label: "Agency Fee", qty: 1, unit_cost: 50_000, is_disbursement: false }, STD, 0);
    expect(l.tax_rate_percent).toBe(19.25);
  });

  it("a saved line's text numerics are read as numbers", () => {
    const l = fromSaved({
      label: "Ocean Freight",
      qty: "1.0000" as unknown as number,
      unit_cost: "4500000.0000" as unknown as number,
      is_disbursement: false,
      tax_code_id: "tc-std",
      tax_rate_percent: "19.2500" as unknown as number,
    });
    expect(l.qty).toBe(1);
    expect(l.unit_cost).toBe(4_500_000);
    expect(l.tax_rate_percent).toBe(19.25);
  });

  it("a saved line shows the catalogue's name and the container's, never a code", () => {
    // Saved by a French colleague, read in English.
    const l = fromSaved({
      label: "Fret Maritime",
      item_label_en: "Ocean Freight",
      item_label_fr: "Fret Maritime",
      container_type_code: "FT40HC",
      container_type_en: "40' HC",
      container_type_fr: "40' HC",
    });
    expect(l.label).toBe("Ocean Freight");
    expect(l.container_type_label).toBe("40' HC");
    // No charge from the catalogue: the words it was saved with.
    expect(fromSaved({ label: "Night escort" }).label).toBe("Night escort");
  });
});

describe("E2E-10: a disbursement's VAT box is keyed by code", () => {
  it("No VAT is No VAT, though TVA_EXPORT is also 0%", () => {
    expect(deboursVatChoice(debours({ upstream_vat_rate_percent: 0, upstream_vat_tax_code_id: null }), CODES)).toBe(NO_VAT);
    expect(deboursVatChoice(debours({ upstream_vat_rate_percent: 0, upstream_vat_tax_code_id: "tc-exp" }), CODES)).toBe("tc-exp");
  });

  it("a line saved before 15600 is matched by its rate", () => {
    expect(deboursVatChoice(debours({ upstream_vat_rate_percent: 19.25 }), CODES)).toBe("tc-std");
    expect(deboursVatChoice(debours({ upstream_vat_rate_percent: 5.5 }), CODES)).toBe("rate:5.5");
  });

  it("says the VAT in words, never (PT)", () => {
    const l = withVatDefault(debours(), STD, 0);
    expect(vatWords(l, CODES)).toBe("Supplier VAT 19.25%");
    expect(vatWords(debours({ upstream_vat_rate_percent: 0 }), CODES)).toBe("No VAT");
    expect(vatWords({ label: "x", qty: 1, unit_cost: 1, is_disbursement: false, tax_code_id: "tc-std", tax_rate_percent: 19.25 }, CODES)).toBe("VAT 19.25%");
  });
});

describe("E2E-33: numbers as the house writes them", () => {
  it("groups and drops trailing zeros", () => {
    expect(qtyText("1.0000")).toBe("1");
    expect(qtyText("254866.0000")).toBe("254,866");
    expect(qtyText(4_500_000)).toBe("4,500,000");
    expect(qtyText(null)).toBe("");
  });

  it("reads what a person types, with or without grouping", () => {
    expect(parseTyped("4,500,000")).toBe(4_500_000);
    expect(parseTyped("4 500 000")).toBe(4_500_000);
    expect(parseTyped("1250,5")).toBe(1250.5);
    expect(parseTyped("1,250.50")).toBe(1250.5);
    expect(parseTyped("")).toBeNull();
    expect(parseTyped("abc")).toBeUndefined();
  });
});
