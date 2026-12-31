/**
 * The costing model's small rules, pinned (end-to-end test of 17/12/2026).
 */
import { describe, it, expect } from "vitest";
import {
  NO_VAT,
  computeTotals,
  convertLines,
  fromSaved,
  parseTyped,
  qtyText,
  supplierVatChoice,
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

  it("a service of ours starts with no VAT, and none is sent for the quotation to add", () => {
    const l = withVatDefault({ label: "Agency Fee", qty: 1, unit_cost: 50_000, is_disbursement: false }, STD, 0);
    expect(vatWords(l, CODES)).toBe("No VAT");
    const sent = toPayload(l);
    expect(sent).toMatchObject({ upstream_vat_rate_percent: null, upstream_vat_tax_code_id: null, upstream_vat_amount: null });
    expect(sent).not.toHaveProperty("tax_code_id");
  });

  it("a saved line's text numerics are read as numbers", () => {
    const l = fromSaved({
      label: "Ocean Freight",
      qty: "1.0000" as unknown as number,
      unit_cost: "4500000.0000" as unknown as number,
      is_disbursement: false,
      upstream_vat_amount: "866250.00" as unknown as number,
      upstream_vat_rate_percent: "19.2500" as unknown as number,
    });
    expect(l.qty).toBe(1);
    expect(l.unit_cost).toBe(4_500_000);
    expect(l.upstream_vat_rate_percent).toBe(19.25);
    expect(l.upstream_vat_amount).toBe(866_250);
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

describe("the planned cost of a sheet (16640), as the server adds it up", () => {
  const LINES: LineDraft[] = [
    { label: "Agency Fee", qty: 1, unit_cost: 50_000, is_disbursement: false },
    withVatDefault(debours(), STD, 0),
    // The trucker bills us VAT on a service we sell: paid, and recovered.
    { label: "Truck Hire", qty: 2, unit_cost: 40_000, is_disbursement: false, upstream_vat_rate_percent: 19.25, upstream_vat_amount: 15_400 },
  ];

  it("counts a supplier's VAT on what is paid for the client, and keeps the rest to the cash", () => {
    expect(computeTotals(LINES, 0)).toEqual({
      service_cost: 130_000, disbursement_total: 100_000, total_ht: 230_000, vat_total: 19_250, upstream_vat_total: 19_250,
      total_ttc: 249_250, recoverable_vat: 15_400, cash_budget: 264_650,
    });
  });

  it("a company that recovers no VAT carries all of it in the cost (16642)", () => {
    expect(computeTotals(LINES.map((l) => ({ ...l, vat_not_recovered: true })), 0)).toMatchObject({
      total_ht: 230_000, vat_total: 34_650, total_ttc: 264_650, recoverable_vat: 0, cash_budget: 264_650,
    });
  });

  it("a supplier's VAT follows the sheet's currency on every line, by its rate or as typed", () => {
    const typed: LineDraft = { label: "Escort", qty: 1, unit_cost: 65_595.7, is_disbursement: false, vat_mode: "AMOUNT", upstream_vat_amount: 6_559.57 };
    const [, , truck, escort] = convertLines([...LINES, typed], 1, 655.957, 2);
    expect([truck.unit_cost, truck.upstream_vat_amount]).toEqual([60.98, 23.48]);
    expect([escort.unit_cost, escort.upstream_vat_amount]).toEqual([100, 10]);
  });
});

describe("E2E-10: the box for a supplier's VAT is keyed by code", () => {
  it("No VAT is No VAT, though TVA_EXPORT is also 0%", () => {
    expect(supplierVatChoice(debours({ upstream_vat_rate_percent: 0, upstream_vat_tax_code_id: null }), CODES)).toBe(NO_VAT);
    expect(supplierVatChoice(debours({ upstream_vat_rate_percent: 0, upstream_vat_tax_code_id: "tc-exp" }), CODES)).toBe("tc-exp");
  });

  it("a line saved before 15600 is matched by its rate", () => {
    expect(supplierVatChoice(debours({ upstream_vat_rate_percent: 19.25 }), CODES)).toBe("tc-std");
    expect(supplierVatChoice(debours({ upstream_vat_rate_percent: 5.5 }), CODES)).toBe("rate:5.5");
  });

  it("says the VAT in words, never (PT)", () => {
    const l = withVatDefault(debours(), STD, 0);
    expect(vatWords(l, CODES)).toBe("Supplier VAT 19.25%");
    expect(vatWords(debours({ upstream_vat_rate_percent: 0 }), CODES)).toBe("No VAT");
    expect(vatWords({ label: "x", qty: 1, unit_cost: 1, is_disbursement: false, vat_mode: "AMOUNT", upstream_vat_amount: 5 }, CODES)).toBe("Supplier VAT, typed amount");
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
