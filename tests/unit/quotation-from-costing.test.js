"use strict";

/**
 * Meeting 6, PR 4, owner decision G1 — "Create quotation" on a costing.
 *
 * One click on a validated or approved costing opens a DRAFT quotation priced
 * by the rules in quotation.pricing:
 *
 *   · débours pass through AT COST, with no margin and no VAT;
 *   · our services start at cost too since 17/12/2026 (E2E-08, owner: "No
 *     default. Let us be able to set the individual lines ourselves"): each
 *     line keeps its cost, and Sales types the price on the worksheet;
 *   · own-cost lines (the catalogue's EXPENSE / ASSET siblings, and any charge
 *     whose Billable is off, E2E-75) are NOT billed — they set the floor the
 *     services must cover, and are shown as such;
 *   · what a supplier charges in VAT on a débours is billed with it (QUO-05);
 *   · families, container types, tax codes and quantities cross intact;
 *   · each line keeps its cost, which is what its Margin tab reads. No margin
 *     simulation is written behind it any more (retired 23/12/2026).
 */
const pricing = require("../../src/modules/commercial/quotation/quotation.pricing");
const { priceForMargin, classifyLine } = pricing;

/** A costing in francs, which have no cents (E2E-83). */
const priceCostingLines = (lines, opts) => pricing.priceCostingLines(lines, { decimals: 0, ...opts });

jest.mock("../../src/shared/events/emit", () => ({
  audit: jest.fn(async () => {}),
  emitEvent: jest.fn(async () => {}),
  resolveActorId: jest.fn(async (_c, id) => id),
}));

// Settings: the tenant VAT rate falls back to 19.25, the target margin is 20 %,
// stored in the shape saved before the ON/OFF switch existed (SET-08), which
// reads as ON because the percentage is above 0.
let mockMarginSetting = { target_margin_percent: 20 };
jest.mock("../../src/shared/config/settings", () => ({
  getRule: jest.fn(async (_c, _section, _key, _field, fallback) => fallback),
  getSetting: jest.fn(async (_c, section, key) => {
    if (section === "commercial" && key === "quotation") return mockMarginSetting;
    if (section === "commercial" && key === "quotation_terms") return { terms_en: "Standard EN terms", terms_fr: "Conditions FR" };
    return null;
  }),
  putSetting: jest.fn(async () => {}),
}));

const { emitEvent } = require("../../src/shared/events/emit");
const quotation = require("../../src/modules/commercial/quotation/quotation.service");

const UUID = (n) => `${String(n).padStart(8, "0")}-0000-4000-8000-000000000000`;

/** A costing line as the LINK COSTING read returns it, with its catalogue nature. */
const costingLines = () => [
  // A service we sell (REVENUE), taxed, in the "Customs Formalities" family.
  { dictionary_item_id: UUID(11), label: "Clearance fee", qty: 2, unit_cost: 100000, is_disbursement: false, tax_code_id: UUID(90), client_heading: "CUSTOMS", container_type_ref_id: UUID(70), dict_direction: "REVENUE", dict_category: "service", dict_is_disbursement: false },
  // A débours: money advanced for the client. The costing even carries a tax
  // code on it — the catalogue wins, and a débours is never taxed.
  { dictionary_item_id: UUID(12), label: "Customs duties", qty: 1, unit_cost: 450000, is_disbursement: true, tax_code_id: null, client_heading: "CUSTOMS", container_type_ref_id: null, dict_direction: "DISBURSEMENT", dict_category: "disbursement", dict_is_disbursement: true },
  // Our own cost: the truck we hire in. Not billed; the floor.
  { dictionary_item_id: UUID(13), label: "Transportation — Own Cost", qty: 1, unit_cost: 150000, is_disbursement: false, tax_code_id: UUID(90), client_heading: null, container_type_ref_id: UUID(70), dict_direction: "EXPENSE", dict_category: "expense", dict_is_disbursement: false },
  // The service the client is billed for that movement.
  { dictionary_item_id: UUID(14), label: "Transportation", qty: 1, unit_cost: 160000, is_disbursement: false, tax_code_id: UUID(90), client_heading: "TRANSPORT", container_type_ref_id: UUID(70), dict_direction: "REVENUE", dict_category: "service", dict_is_disbursement: false },
];

/** The same mapping `quotation.service.readCosting` applies. */
const asLinked = (rows) => rows.map((l) => {
  const n = classifyLine({ is_disbursement: l.is_disbursement, vat_applicable: !!l.tax_code_id }, { direction: l.dict_direction, category: l.dict_category, is_disbursement: l.dict_is_disbursement, is_billable: l.dict_is_billable });
  return {
    dictionary_item_id: l.dictionary_item_id, label: l.label, qty: l.qty, unit_cost: l.unit_cost, unit_price: 0,
    supplier_vat_amount: n.is_disbursement ? l.upstream_vat_amount ?? null : null,
    is_disbursement: n.is_disbursement, vat_applicable: n.vat_applicable, own_cost: n.own_cost, cost_nature: n.nature,
    client_heading: l.client_heading, container_type_ref_id: l.container_type_ref_id, tax_code_id: n.vat_applicable ? l.tax_code_id : null,
  };
});

describe("priceCostingLines", () => {
  const out = priceCostingLines(asLinked(costingLines()), { targetMarginPercent: 20 });

  it("bills débours at cost, without VAT", () => {
    const d = out.billed.find((l) => l.label === "Customs duties");
    expect(d.unit_price).toBe(450000);
    expect(d.is_disbursement).toBe(true);
    expect(d.vat_applicable).toBe(false);
  });

  it("prices services at the target margin (margin on price)", () => {
    const fee = out.billed.find((l) => l.label === "Clearance fee");
    expect(fee.unit_price).toBe(125000); // 100 000 / (1 − 0.20)
    expect(fee.unit_price).toBe(priceForMargin(100000, 20));
    const svc = out.billed.find((l) => l.label === "Transportation");
    expect(svc.unit_price).toBe(200000);
  });

  it("does not bill own costs, and keeps them as the floor", () => {
    expect(out.billed.map((l) => l.label)).not.toContain("Transportation — Own Cost");
    expect(out.own.map((l) => l.label)).toEqual(["Transportation — Own Cost"]);
    expect(out.floor.own_cost_total).toBe(150000);
    expect(out.floor.service_total).toBe(450000); // 2 × 125 000 + 200 000
    expect(out.floor.covered).toBe(true);
  });

  it("bills a débours with the VAT its supplier charges, beside its price and never inside it", () => {
    const [fee, duties] = costingLines();
    const d = priceCostingLines(asLinked([fee, { ...duties, upstream_vat_amount: 86625 }])).billed[1];
    expect(d).toMatchObject({ unit_price: 450000, unit_cost: 450000, supplier_vat_amount: 86625, vat_applicable: false });
  });

  it("leaves out a charge whose Billable is off, whatever it is, and counts it as our cost (E2E-75)", () => {
    const [fee, duties, , transport] = costingLines();
    const p = priceCostingLines(asLinked([
      fee,
      { ...duties, dict_is_billable: false, upstream_vat_amount: 86625 },
      { ...transport, dict_is_billable: false },
    ]));
    expect(p.billed.map((l) => l.label)).toEqual(["Clearance fee"]);
    expect(p.own.map((l) => [l.label, l.amount])).toEqual([["Customs duties", 536625], ["Transportation", 160000]]);
    expect(p.floor.own_cost_total).toBe(696625);
  });

  it("never bills an own cost or a deposit, even with Billable on", () => {
    const [fee, , truck] = costingLines();
    const p = priceCostingLines(asLinked([fee, { ...truck, dict_is_billable: true }, { ...truck, label: "Container deposit", dict_direction: "ASSET", dict_is_billable: true }]));
    expect(p.own.map((l) => l.label)).toEqual(["Transportation — Own Cost", "Container deposit"]);
  });

  it("warns when the services do not cover the own costs", () => {
    const thin = priceCostingLines(asLinked([
      { ...costingLines()[2], unit_cost: 900000 },
      costingLines()[0],
    ]), { targetMarginPercent: 0 });
    expect(thin.floor.covered).toBe(false);
    expect(thin.floor.shortfall).toBe(700000); // 900 000 − 2 × 100 000
  });

  it("carries families, container types, tax codes and quantities intact", () => {
    const fee = out.billed.find((l) => l.label === "Clearance fee");
    expect(fee).toMatchObject({ qty: 2, client_heading: "CUSTOMS", container_type_ref_id: UUID(70), tax_code_id: UUID(90) });
  });

  it("priceForMargin is margin on the price, and refuses 100 %", () => {
    expect(priceForMargin(100, 33.33)).toBeCloseTo(150, 0);
    expect(() => priceForMargin(100, 100)).toThrow();
  });

  it("refuses a margin outside [0, 100)", () => {
    expect(() => priceCostingLines(asLinked(costingLines()), { targetMarginPercent: 100 })).toThrow(/below 100/);
  });

  it("refuses a costing that is all own cost — nothing to bill", () => {
    expect(() => priceCostingLines(asLinked([costingLines()[2]]), { targetMarginPercent: 10 })).toThrow(/^Nothing on this costing is billed to a client/);
  });
});

/* ── the service: one click, one transaction ───────────────────────────────── */

function fakeDb({ status = "APPROVED_LOCKED", requests = [], lines = costingLines() } = {}) {
  const store = { quotation: [], quotation_line: [] };
  const queries = [];
  let seq = 100;
  const next = () => UUID((seq += 1));
  const insertRow = (table, sql, params) => {
    const cols = sql.match(/\(([^)]*)\) VALUES/)[1].split(",").map((s) => s.trim().replace(/"/g, ""));
    const row = Object.fromEntries(cols.map((c, i) => [c, params[i]]));
    const pk = { quotation: "quotation_id", quotation_line: "quotation_line_id" }[table];
    row[pk] = row[pk] || next();
    store[table].push(row);
    return { rows: [row] };
  };
  const client = {
    store,
    queries,
    async query(sql, params = []) {
      queries.push({ sql, params });
      let m;
      if ((m = sql.match(/^INSERT INTO (quotation_line|quotation) \(/))) return insertRow(m[1], sql, params);
      if (/FROM costing WHERE costing_id/.test(sql)) {
        return { rows: [{ costing_id: UUID(1), doc_number: "CST-2026-0043", dossier_id: UUID(2), currency: "XAF", exchange_rate_to_xaf: 1, status, family_order: ["TRANSPORT", "CUSTOMS"] }] };
      }
      if (/FROM dossier_visible WHERE dossier_id/.test(sql)) return { rows: [{ client_id: UUID(3), entity_id: UUID(4), service_type_id: UUID(5), ref: "SBX-2026-0001" }] };
      if (/FROM costing_line/.test(sql)) return { rows: lines };
      if (/FROM quote_request qr/.test(sql)) return { rows: requests };
      if (/FROM quote_request WHERE quote_request_id/.test(sql)) {
        const r = requests.find((x) => x.quote_request_id === params[0]);
        return { rows: r ? [{ ...r, client_id: UUID(3) }] : [] };
      }
      if (/FROM dictionary_item WHERE dictionary_item_id = ANY/.test(sql)) {
        return { rows: lines.map((l) => ({ dictionary_item_id: l.dictionary_item_id, code: l.label, direction: l.dict_direction, category: l.dict_category, is_disbursement: l.dict_is_disbursement })) };
      }
      if (/DELETE FROM quotation_line/.test(sql)) { store.quotation_line = store.quotation_line.filter((l) => l.quotation_id !== params[0]); return { rows: [] }; }
      if (/FROM quotation_line ql/.test(sql)) {
        // The rate of the line's own code, as the join on tax_code gives it.
        const rateOf = (id) => (lines.find((x) => id && x.tax_code_id === id) || {}).tax_rate_percent;
        return { rows: store.quotation_line.filter((l) => l.quotation_id === params[0]).map((l) => ({ ...l, tax_rate_percent: rateOf(l.tax_code_id) })) };
      }
      if (/^UPDATE "?quotation"? SET/.test(sql) || /^UPDATE quotation SET/.test(sql)) {
        const row = store.quotation.find((q) => q.quotation_id === params[0]);
        return { rows: row ? [row] : [] };
      }
      if (/FROM "?quotation"? WHERE "?quotation_id"?/.test(sql)) return { rows: store.quotation.filter((q) => q.quotation_id === params[0]) };
      return { rows: [] };
    },
  };
  return client;
}

describe("createFromCosting — one click", () => {
  beforeEach(() => jest.clearAllMocks());

  it("keeps each line's own VAT: one sold at 0 % stays at 0 % and adds none to the total", async () => {
    const fee = { ...costingLines()[0], qty: 1, unit_cost: 100000, tax_rate_percent: "19.2500" };
    const db = fakeDb({ lines: [fee, { ...fee, label: "Export papers", unit_cost: 400000, tax_code_id: UUID(91), tax_rate_percent: "0.0000" }] });
    await quotation.createFromCosting(db, { costingId: UUID(1), actor });
    expect(db.store.quotation_line.map((l) => [l.label, l.tax_code_id])).toEqual([["Clearance fee", UUID(90)], ["Export papers", UUID(91)]]);
    // 500,000 in all, and 19.25% of the first line alone.
    const saved = db.queries.filter((x) => /^UPDATE/.test(x.sql) && /total_ttc/.test(x.sql)).pop();
    expect(saved.params).toEqual(expect.arrayContaining([500000, 519250]));
  });
  const actor = { user_id: UUID(9) };

  it("opens a DRAFT linked to the costing, every line at its cost and keeping it", async () => {
    const db = fakeDb();
    const out = await quotation.createFromCosting(db, { costingId: UUID(1), actor });
    const q = db.store.quotation[0];
    expect(q).toMatchObject({ status: "DRAFT", costing_id: UUID(1), client_id: UUID(3), entity_id: UUID(4), dossier_id: UUID(2), created_from: "COSTING", margin_percent: 0, own_cost_total: 150000 });
    expect(JSON.parse(q.family_order)).toEqual(["TRANSPORT", "CUSTOMS"]);

    const lines = db.store.quotation_line;
    expect(lines.map((l) => l.label)).toEqual(["Clearance fee", "Customs duties", "Transportation"]);
    expect(lines.find((l) => l.label === "Customs duties")).toMatchObject({ unit_price: 450000, unit_cost: 450000, is_disbursement: true, tax_code_id: null });
    expect(lines.find((l) => l.label === "Clearance fee")).toMatchObject({ unit_price: 100000, unit_cost: 100000, qty: 2, tax_code_id: UUID(90), client_heading: "CUSTOMS", container_type_ref_id: UUID(70) });

    // Nothing is written behind it: the lines carry their own costs.
    expect(db.queries.some((x) => /margin_simulation/.test(x.sql))).toBe(false);

    expect(out.floor).toMatchObject({ own_cost_total: 150000, covered: true });
    // The standard terms in its language and the client's own payment days start it.
    expect(q).toMatchObject({ terms: "Standard EN terms", family_billing: "{}" });
    expect(emitEvent).toHaveBeenCalledWith(db, expect.objectContaining({ eventTypeKey: "quotation.created_from_costing" }));
  });

  it("links the one open request of this client for this service", async () => {
    const req = { quote_request_id: UUID(50), public_ref: "SQ-2026-0003", stage: "CONTACTED", service_type_id: UUID(5), created_at: "2026-09-29", answered: false };
    const db = fakeDb({ requests: [req] });
    await quotation.createFromCosting(db, { costingId: UUID(1), actor });
    expect(db.store.quotation[0].quote_request_id).toBe(UUID(50));
  });

  it("links none when the pricer says none", async () => {
    const req = { quote_request_id: UUID(50), public_ref: "SQ-2026-0003", stage: "CONTACTED", service_type_id: UUID(5), created_at: "2026-09-29", answered: false };
    const db = fakeDb({ requests: [req] });
    await quotation.createFromCosting(db, { costingId: UUID(1), quoteRequestId: null, actor });
    expect(db.store.quotation[0].quote_request_id).toBeNull();
  });

  it.each(["DRAFT", "SUBMITTED_FOR_VALIDATION", "SUBMITTED_FOR_APPROVAL", "REJECTED"])("refuses a %s costing with the reason", async (status) => {
    await expect(quotation.createFromCosting(fakeDb({ status }), { costingId: UUID(1), actor }))
      .rejects.toMatchObject({ code: "COSTING_NOT_READY", status: 422 });
  });

  it.each(["APPROVED_LOCKED", "UNLOCK_REQUESTED"])("accepts a %s costing", async (status) => {
    const db = fakeDb({ status });
    await quotation.createFromCosting(db, { costingId: UUID(1), actor });
    expect(db.store.quotation).toHaveLength(1);
  });

  it("the preview writes nothing", async () => {
    const db = fakeDb();
    const p = await quotation.fromCostingPreview(db, { costingId: UUID(1) });
    expect(p.target_margin_percent).toBe(0);
    expect(p.margin_enabled).toBe(false);
    expect(p.totals.total_ht).toBe(810000); // 2 × 100 000 + 450 000 + 160 000
    expect(db.store.quotation).toHaveLength(0);
    expect(db.queries.some((q) => /^INSERT/.test(q.sql))).toBe(false);
  });
});

describe("no default margin (owner, 17/12/2026, E2E-08)", () => {
  afterEach(() => { mockMarginSetting = { target_margin_percent: 20 }; });

  it("prices every line at its cost whatever the old setting says", async () => {
    for (const setting of [{ enabled: true, target_margin_percent: 20 }, { enabled: false, target_margin_percent: 20 }, null]) {
      mockMarginSetting = setting;
      const p = await quotation.fromCostingPreview(fakeDb(), { costingId: UUID(1) });
      expect(p.target_margin_percent).toBe(0);
      expect(p.lines.find((l) => l.label === "Clearance fee")).toMatchObject({ unit_price: 100000, unit_cost: 100000 });
      expect(p.lines.find((l) => l.label === "Transportation").unit_price).toBe(160000);
      expect(p.lines.find((l) => l.label === "Customs duties").unit_price).toBe(450000);
    }
    await expect(quotation.targetMargin(fakeDb())).resolves.toBe(0);
  });
});

describe("the party comes from the request the costing priced (E2E-03)", () => {
  const actor = { user_id: UUID(9) };

  it("a file-less costing named by its costing request is quoted to that request's prospect, and answers it", async () => {
    const db = fakeDb();
    const base = db.query.bind(db);
    db.query = async (sql, params = []) => {
      if (/FROM costing WHERE costing_id/.test(sql)) {
        return { rows: [{ costing_id: UUID(1), doc_number: "CST-2026-0043", dossier_id: null, quote_request_id: null, currency: "XAF", exchange_rate_to_xaf: 1, status: "APPROVED_LOCKED", family_order: null }] };
      }
      if (/FROM costing_request WHERE costing_id/.test(sql)) return { rows: [{ quote_request_id: UUID(60) }] };
      if (/FROM quote_request WHERE quote_request_id/.test(sql)) {
        return { rows: [{ quote_request_id: UUID(60), public_ref: "SQ-2026-0060", stage: "COSTING", title: "Air import", lead_id: UUID(61), client_id: null, entity_id: UUID(4), service_type_id: UUID(5), created_at: "2026-12-17" }] };
      }
      if (/FROM lead WHERE lead_id/.test(sql) || /FROM lead l\b/.test(sql)) {
        return { rows: [{ lead_id: UUID(61), company_name: "Prospect SARL", client_id: null, entity_id: UUID(4), merged_into_lead_id: null, payment_terms_days: null }] };
      }
      return base(sql, params);
    };
    await quotation.createFromCosting(db, { costingId: UUID(1), actor });
    expect(db.store.quotation[0]).toMatchObject({ lead_id: UUID(61), quote_request_id: UUID(60), entity_id: UUID(4) });
  });

  it("a quotation for nobody says so in plain words, never a field name", () => {
    const rules = require("../../src/modules/commercial/quotation/quotation.rules");
    try {
      rules.assertParty({ client_id: null, lead_id: null });
      throw new Error("expected a refusal");
    } catch (e) {
      expect(e.code).toBe("QUOTATION_PARTY_REQUIRED");
      expect(JSON.stringify(e.details || {})).not.toMatch(/lead_id|client_id\b.*required/);
    }
  });
});
