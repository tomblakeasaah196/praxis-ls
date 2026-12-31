/**
 * Request Costing's file form (end-to-end test of 17/12/2026):
 *   E2E-17  it opens with what the request already holds (packages, volume,
 *           the commodity typed once, places as catalogue places);
 *   E2E-22  it does not ask what only a file can know (ETA, ATA, bill of
 *           lading, declaration number) unless the company made it required;
 *   E2E-31  its choices read without a dash, and an Incoterm one way.
 */
"use strict";

const svc = require("../../src/modules/costing/costing_request/costing_request.service");

describe("routeValues (E2E-17)", () => {
  it("carries packages, volume and the commodity from the request", async () => {
    const v = await svc.routeValues(null, {
      origin_location: "Shanghai",
      destination_location: "Douala",
      estimated_weight: "1200",
      package_count: 14,
      volume_cbm: "22.5",
      cargo_description: "Solar panels\nOn 14 pallets, fragile",
    });
    expect(v.package_count).toBe(14);
    expect(v.volume_cbm).toBe(22.5);
    expect(v.commodity).toBe("Solar panels");
  });

  it("types the commodity once: a one-line description is not repeated as the detail", async () => {
    const v = await svc.routeValues(null, { cargo_description: "Frozen fish" });
    expect(v.commodity).toBe("Frozen fish");
    expect(v.commodity_desc).toBeUndefined();
  });

  it("cuts a long first line at a word", () => {
    const long = "Machine parts ".repeat(20).trim();
    const c = require("../../src/modules/sales/quote_request/quote_request.win").commodityOf(long);
    expect(c.length).toBeLessThanOrEqual(120);
    expect(long.startsWith(c)).toBe(true);
    expect(c.endsWith(" ")).toBe(false);
  });
});

describe("quoteStageForm (E2E-22)", () => {
  const form = {
    groups: [
      {
        key: "transport",
        fields: [
          { key: "pol", facet_role: "GEO_PLACE", is_required: false },
          { key: "eta", facet_role: "ARRIVAL_DATE", is_required: false },
          { key: "ata", facet_role: "ARRIVAL_DATE", is_required: false },
          { key: "bl_number", facet_role: "TRANSPORT_REF", is_required: false },
          { key: "vessel_name", facet_role: "CONVEYANCE", is_required: false },
        ],
      },
      { key: "customs", fields: [{ key: "declaration_no", facet_role: "CUSTOMS_REF", is_required: false }] },
      { key: "cargo", fields: [{ key: "commodity", facet_role: "CARGO_DESC", is_required: true }, { key: "marks_numbers", facet_role: "CARGO_MARKS", is_required: true }] },
    ],
  };

  it("drops the file-stage fields, and a group left empty", () => {
    const out = svc.quoteStageForm(form);
    const keys = out.groups.flatMap((g) => g.fields.map((f) => f.key));
    expect(keys).toEqual(["pol", "commodity", "marks_numbers"]);
    expect(out.groups.map((g) => g.key)).toEqual(["transport", "cargo"]);
  });

  it("still asks a file-stage field the company made required", () => {
    const keys = svc.quoteStageForm(form).groups.flatMap((g) => g.fields.map((f) => f.key));
    expect(keys).toContain("marks_numbers");
  });

  it("leaves a missing form alone", () => {
    expect(svc.quoteStageForm(null)).toBeNull();
  });
});

describe("where the goods start never blocks the ask (owner, 31/12/2026)", () => {
  const { serviceForms } = require("../helpers/service-forms");
  const required = (fields) =>
    svc.quoteStageForm({ groups: [{ key: "all", fields }] }).groups.flatMap((g) => g.fields).filter((f) => f.is_required).map((f) => f.key);
  const ORIGINS = ["pol", "origin_airport", "place_receipt"];

  it.each(Object.entries(serviceForms()))("%s asks for its origin and does not require it", (_service, fields) => {
    const before = fields.filter((f) => f.is_required).map((f) => f.key);
    // Everything else the service requires is required still, in the same order.
    expect(required(fields)).toEqual(before.filter((k) => !ORIGINS.includes(k)));
    const shown = svc.quoteStageForm({ groups: [{ key: "all", fields }] }).groups.flatMap((g) => g.fields.map((f) => f.key));
    for (const k of ORIGINS.filter((o) => fields.some((f) => f.key === o))) expect(shown).toContain(k);
  });

  it("follows a field the company made itself, by its role or by the column it fills", () => {
    expect(required([
      { key: "factory", facet_role: "ORIGIN", is_required: true },
      { key: "supplier_door", facet_role: "COLLECTION", is_required: true },
      { key: "loading_quay", facet_role: null, column_name: "pol", is_required: true },
      { key: "seal", facet_role: null, column_name: null, is_required: true },
    ])).toEqual(["seal"]);
  });
});

describe("readableOption (E2E-31)", () => {
  it("writes an Incoterm the ICC's way, in brackets", () => {
    const o = svc.readableOption({ value: "DAP", label_en: "DAP — Delivered At Place", label_fr: "DAP — Rendu au lieu convenu" }, "en");
    expect(o.label_en).toBe("DAP (Delivered at Place)");
    expect(o.label_en).not.toMatch(/[—–]/);
  });

  it("puts a code's name in brackets rather than after a dash", () => {
    const o = svc.readableOption({ value: "IM4", label_en: "IM4 — Home use", label_fr: "IM4 — Mise à la consommation" }, "fr");
    expect(o.label_en).toBe("IM4 (Mise à la consommation)");
    expect(o.label_fr).toBe("IM4 (Mise à la consommation)");
  });

  it("keeps a plain label as it is", () => {
    expect(svc.readableOption({ value: "KG", label_en: "Kilograms" }, "en").label_en).toBe("Kilograms");
  });
});
