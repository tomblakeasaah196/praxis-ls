"use strict";

/**
 * What a commercial line IS, and the figures that follow from it.
 *
 * 1  cost nature is the catalogue's classification, not a copied boolean
 * 2  an invoice line collapsed qty to 1 and billed extended cost as unit price
 * 3  the extra-charge engine held its own VAT literal
 *
 * The reason a price at or below cost needs is in quotation-margin.test.js.
 */

const { classifyLine } = require("../../src/modules/commercial/quotation/quotation.pricing");
const quotationService = require("../../src/modules/commercial/quotation/quotation.service");
const {
  simulateCharges,
} = require("../../src/modules/commercial/extra_charge_simulation/extra_charge_simulation.rules");

jest.mock("../../src/shared/events/emit", () => ({
  audit: jest.fn(async () => {}),
  emitEvent: jest.fn(async () => {}),
  resolveActorId: jest.fn(async (_c, id) => id),
}));
jest.mock("../../src/shared/config/settings", () => ({
  getRule: jest.fn(async (_c, _s, _k, _f, fallback) => fallback),
  getSetting: jest.fn(async () => null),
  putSetting: jest.fn(async () => {}),
}));

const UUID = (n) => `${String(n).padStart(8, "0")}-0000-4000-8000-000000000000`;

// ── §2.1 cost nature ────────────────────────────────────────────────────────

describe("classifyLine — the catalogue decides what a line IS (§2.1)", () => {
  it("a DISBURSEMENT item is pass-through even when the line says otherwise", () => {
    const n = classifyLine(
      { is_disbursement: false, vat_applicable: true },
      { direction: "DISBURSEMENT" },
    );
    expect(n.is_disbursement).toBe(true);
    expect(n.vat_applicable).toBe(false);
    expect(n.source).toBe("catalogue");
  });

  it("a REVENUE item is a service even when the line was flagged débours", () => {
    // The mis-flag that made every SBX-2026-0001 line PASS-THROUGH.
    const n = classifyLine(
      { is_disbursement: true, vat_applicable: true },
      { direction: "REVENUE" },
    );
    expect(n.is_disbursement).toBe(false);
    expect(n.vat_applicable).toBe(true);
  });

  it("falls back to category and to the item's own flag", () => {
    expect(classifyLine({}, { direction: "EXPENSE", category: "disbursement" }).is_disbursement).toBe(true);
    expect(classifyLine({}, { direction: "EXPENSE", is_disbursement: true }).is_disbursement).toBe(true);
    expect(classifyLine({}, { direction: "EXPENSE" }).is_disbursement).toBe(false);
  });

  it("no catalogue row → the stored flag, MARKED as unclassified", () => {
    const n = classifyLine({ is_disbursement: true }, null);
    expect(n.is_disbursement).toBe(true);
    expect(n.source).toBe("line");
  });

  it("a disbursement is NEVER VAT-applicable — the DB refuses that pair", () => {
    // chk_disbursement_no_tax (0230:92) and assert_line_valid() (0640:156).
    for (const dict of [
      { direction: "DISBURSEMENT" },
      { direction: "EXPENSE", category: "disbursement" },
      { direction: "EXPENSE", is_disbursement: true },
    ]) {
      expect(classifyLine({ vat_applicable: true }, dict).vat_applicable).toBe(false);
    }
    expect(classifyLine({ is_disbursement: true, vat_applicable: true }, null).vat_applicable).toBe(false);
  });
});

describe("Create Quotation: classification travels with the costing's lines (§2.1)", () => {
  const costingRow = {
    costing_id: UUID(1), doc_number: "CST-1", dossier_id: null, client_id: UUID(2),
    currency: "XAF", status: "APPROVED_LOCKED",
  };
  const client = (lineRows) => ({
    async query(sql) {
      if (/FROM costing WHERE costing_id/.test(sql)) return { rows: [costingRow] };
      if (/FROM costing_line/.test(sql)) return { rows: lineRows };
      return { rows: [] };
    },
  });

  it("the catalogue overrides a stale costing_line flag", async () => {
    const out = await quotationService.fromCostingPreview(
      client([
        // stored flag says service; the catalogue says pass-through
        { dictionary_item_id: UUID(3), label: "Customs duty", qty: 1, unit_cost: 500, is_disbursement: false, tax_code_id: UUID(9), dict_direction: "DISBURSEMENT" },
        // stored flag says débours; the catalogue says it is revenue
        { dictionary_item_id: UUID(4), label: "Handling", qty: 1, unit_cost: 100, is_disbursement: true, tax_code_id: UUID(9), dict_direction: "REVENUE" },
      ]),
      { costingId: UUID(1) },
    );
    expect(out.lines[0]).toMatchObject({ is_disbursement: true, tax_code_id: null });
    expect(out.lines[1]).toMatchObject({ is_disbursement: false, tax_code_id: UUID(9) });
    expect(out.unclassified).toEqual([]);
  });

  it("a line whose catalogue item is gone keeps its flag and is reported", async () => {
    // The item was recycled (0641): the LEFT JOIN returns no direction. This
    // must NOT read as 'no direction, therefore not a disbursement'.
    const out = await quotationService.fromCostingPreview(
      client([{ dictionary_item_id: UUID(3), label: "Ghost duty", qty: 1, unit_cost: 500, is_disbursement: true, tax_code_id: null, dict_direction: null }]),
      { costingId: UUID(1) },
    );
    expect(out.lines[0].is_disbursement).toBe(true);
    expect(out.unclassified).toEqual(["Ghost duty"]);
  });

  it("a costing that does not exist is a 404", async () => {
    const none = { query: async () => ({ rows: [] }) };
    await expect(quotationService.fromCostingPreview(none, { costingId: UUID(9) })).rejects.toMatchObject({ status: 404 });
  });
});

// ── §2.3 the tenant VAT rate ────────────────────────────────────────────────

describe("simulateCharges — VAT comes from the tenant, not a literal (§2.3)", () => {
  const base = { containers: "2x40HC", ata: "2026-08-01", gateOut: "2026-08-20", freeDays: 11, currency: "XAF" };

  it("uses the rate it is given", () => {
    const out = simulateCharges({ ...base, vatRate: 0.05 });
    expect(out.vat_rate).toBe(0.05);
    // In whole francs, like every amount in XAF (E2E-83).
    expect(out.vat).toBe(Math.round(out.total_ht * 0.05));
    expect(out.total_ttc).toBe(out.total_ht + out.vat);
  });

  it("a zero-rated tenant gets zero VAT, not 19.25%", () => {
    expect(simulateCharges({ ...base, vatRate: 0 }).vat).toBe(0);
  });

  it("falls back to the legacy rate only when nothing is supplied", () => {
    expect(simulateCharges(base).vat_rate).toBe(0.1925);
  });

  it("the rate actually moves the total", () => {
    const hi = simulateCharges({ ...base, vatRate: 0.1925 });
    const lo = simulateCharges({ ...base, vatRate: 0.05 });
    expect(hi.total_ht).toBe(lo.total_ht);
    expect(hi.vat).toBeGreaterThan(lo.vat);
  });
});

// ── §2.2 the invoice line ───────────────────────────────────────────────────

describe("invoice line schema — qty × unit_price, not a lump (§2.2)", () => {
  const { finalInvoice } = require("@praxis/shared");
  const ok = { dictionary_item_id: UUID(3) };

  it("accepts the real shape", () => {
    expect(finalInvoice.line.safeParse({ ...ok, qty: 40, unit_price: 2000000 }).success).toBe(true);
  });

  it("still accepts the deprecated lump so existing callers keep working", () => {
    expect(finalInvoice.line.safeParse({ ...ok, amount: 500 }).success).toBe(true);
  });

  it("refuses a line that states no price at all", () => {
    expect(finalInvoice.line.safeParse(ok).success).toBe(false);
  });

  it("refuses a taxed disbursement — the DB would refuse it anyway", () => {
    const r = finalInvoice.line.safeParse({ ...ok, amount: 500, is_disbursement: true, tax_code_id: UUID(4) });
    expect(r.success).toBe(false);
  });

  it("a disbursement without tax is fine", () => {
    expect(finalInvoice.line.safeParse({ ...ok, amount: 500, is_disbursement: true }).success).toBe(true);
  });
});
