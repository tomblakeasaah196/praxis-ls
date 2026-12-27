"use strict";

/**
 * Settings & Admin audit, Document Templates (15/12/2026).
 *
 *   DT-01  a real record prints on ITS entity's letterhead, and the Studio's PDF
 *          is never stored
 *   DT-02  the Studio grant previews sample data; a real record needs the
 *          owning module's grant
 *   DT-03  documents with no entity column take it from the record's file,
 *          account or people
 *   DT-05  a timestamp prints the company-time-zone day
 *   DT-07  an entity stores only what differs from the default
 *   DT-09  sample data is watermarked SAMPLE and never vaulted
 *   DT-11  report sheets type their columns and print the period day-first
 *   DT-17  a currency missing from the master gets its ISO minor units
 */

jest.mock("../../src/services/storage.service", () => ({
  put: jest.fn().mockResolvedValue({ key: "vault/x.pdf", public_url: "/media/vault/x.pdf", size: 10 }),
  get: jest.fn().mockRejectedValue(new Error("no logo")),
}));
jest.mock("../../src/services/documents/document.service", () => ({
  capture: jest.fn().mockResolvedValue({ doc_id: "doc-1" }),
}));
jest.mock("../../src/shared/cache/identity-cache", () => ({ getGrants: jest.fn() }));

const identityCache = require("../../src/shared/cache/identity-cache");
const pdf = require("../../src/services/pdf.service");
const kit = require("../../src/services/documents/templates/kit");
const sheet = require("../../src/services/documents/templates/sheet");
const registry = require("../../src/services/documents/templates/registry");
const service = require("../../src/modules/documents/template/template.service");
const canonical = require("../../src/services/signatures/canonical");
const router = require("../../src/modules/documents/template/template.routes").router;
const controller = require("../../src/modules/documents/template/template.controller");

const RECORD_ENTITY = "11111111-1111-4111-8111-111111111111";
const PICKED_ENTITY = "22222222-2222-4222-8222-222222222222";

/** A tenant client that answers the invoice head and records which entity was read. */
function client({ invoiceEntity = RECORD_ENTITY } = {}) {
  const entityReads = [];
  return {
    entityReads,
    query: jest.fn(async (sql, params) => {
      const q = String(sql);
      if (/FROM invoice i\b/.test(q)) {
        return { rows: [{ invoice_id: params[0], entity_id: invoiceEntity, doc_number: "FCT-2026-0042", issued_on: "2026-07-27", status: "POSTED", currency: "XAF", service_ht: 100, disbursement_total: 0, vat_total: 0, total_ttc: 100 }] };
      }
      if (/FROM corporate_entity WHERE entity_id = \$1/.test(q)) {
        entityReads.push(params[0]);
        return { rows: [{ entity_id: params[0], legal_name: params[0] === RECORD_ENTITY ? "Record Co" : "Picked Co" }] };
      }
      return { rows: [] };
    }),
  };
}

afterEach(() => jest.restoreAllMocks());

describe("DT-01 / DT-09: whose letterhead, and what is stored", () => {
  test("generate on a real record uses the record's entity over the one picked", async () => {
    const c = client();
    jest.spyOn(pdf, "renderAndStore").mockResolvedValue({ doc_id: "doc-1", content_hash: "a".repeat(64) });
    await service.generate(c, { docType: "FINAL_INVOICE", recordId: "inv-1", entityId: PICKED_ENTITY, actor: {} });
    expect(c.entityReads).toContain(RECORD_ENTITY);
    expect(c.entityReads).not.toContain(PICKED_ENTITY);
  });

  test("the picked entity still applies to a record that names none", async () => {
    const c = client({ invoiceEntity: null });
    jest.spyOn(pdf, "renderAndStore").mockResolvedValue({ doc_id: "doc-1", content_hash: "a".repeat(64) });
    await service.generate(c, { docType: "FINAL_INVOICE", recordId: "inv-1", entityId: PICKED_ENTITY, actor: {} });
    expect(c.entityReads).toContain(PICKED_ENTITY);
  });

  test("a record that does not load is a 404, never a sample stored under its ref", async () => {
    const c = { query: jest.fn(async () => ({ rows: [] })) };
    const store = jest.spyOn(pdf, "renderAndStore");
    await expect(service.generate(c, { docType: "FINAL_INVOICE", recordId: "nope", actor: {} })).rejects.toMatchObject({ status: 404 });
    expect(store).not.toHaveBeenCalled();
  });

  test("sample data is never vaulted and is marked SAMPLE", async () => {
    const store = jest.spyOn(pdf, "renderAndStore");
    let html = "";
    jest.spyOn(pdf, "renderHtml").mockImplementation(async (h) => { html = h; return Buffer.from("PDF"); });
    const out = await service.generate(client(), { docType: "FINAL_INVOICE", actor: {} });
    expect(store).not.toHaveBeenCalled();
    expect(out.sample).toBe(true);
    expect(html).toContain('<div class="wm"><span>SAMPLE</span></div>');
  });

  test("the Studio's PDF renders the preview and stores nothing, even for a real record", async () => {
    const store = jest.spyOn(pdf, "renderAndStore");
    jest.spyOn(pdf, "renderHtml").mockResolvedValue(Buffer.from("PDF"));
    const c = client();
    const out = await service.studioSheet(c, { docType: "FINAL_INVOICE", recordId: "inv-1", entityId: PICKED_ENTITY });
    expect(store).not.toHaveBeenCalled();
    expect(out.filename).toMatch(/^(Invoice|Facture) FCT-2026-0042(, .+)?\.pdf$/);
    expect(c.entityReads).toContain(RECORD_ENTITY);
  });

  test("the preview names the entity it shows and why (DT-04)", async () => {
    const real = await service.preview(client(), { docType: "FINAL_INVOICE", recordId: "inv-1", entityId: PICKED_ENTITY });
    expect(real.entity).toMatchObject({ entity_id: RECORD_ENTITY, legal_name: "Record Co" });
    expect(real.entity_source).toBe("record");
    const sample = await service.preview(client(), { docType: "FINAL_INVOICE", entityId: PICKED_ENTITY });
    expect(sample.entity_source).toBe("picked");
  });
});

describe("E2E-71: the Studio previews the language picked, before it is saved", () => {
  const preview = async (over) => (await service.preview(client(), { docType: "FINAL_INVOICE", entityId: PICKED_ENTITY, ...over })).language;

  test("the unsaved pick shows; without one the sheet is as it was", async () => {
    expect(await preview({ config: { language: "fr" } })).toBe("fr");
    expect(await preview({ config: { language: "en" } })).toBe("en");
    expect(await preview({ config: {} })).toBe("en");
  });

  test("a language asked for on the sheet itself still wins", async () => {
    expect(await preview({ config: { language: "fr" }, language: "en" })).toBe("en");
  });

  test("never over a record's own language", async () => {
    const quoted = { data: { ...registry.get("QUOTATION").sampleData, language: "en" } };
    expect(await preview({ docType: "QUOTATION", config: { language: "fr" }, record: quoted })).toBe("en");
  });
});

describe("DT-02: the Studio grant buys the sample, not real records", () => {
  const gate = router.requireDocTypePermission;
  const grantsFor = (held) => identityCache.getGrants.mockImplementation(async (_c, { module }) =>
    (held[module] ? [{ can_read: true, can_update: held[module] === "edit" }] : []));
  const req = (docType, body = {}) => ({
    user: { user_id: "u", role_ids: ["r"] }, params: { docType }, body,
    identityDb: (fn) => fn({}),
  });
  const run = async (mw, r) => new Promise((resolve) => {
    Promise.resolve(mw(r, {}, (err) => resolve(err || null))).catch(resolve);
  });

  test("MOD-70 alone opens a payslip's preview, flagged as not owning", async () => {
    grantsFor({ "MOD-70": "view" });
    const r = req("PAYSLIP");
    expect(await run(gate("view", { studio: true }), r)).toBeNull();
    expect(r.docAccess).toEqual({ owning: false });
  });

  test("…but a real payslip in the body is refused", async () => {
    grantsFor({ "MOD-70": "view" });
    const r = req("PAYSLIP", { record_id: "11111111-1111-4111-8111-111111111111" });
    await run(gate("view", { studio: true }), r);
    expect(await run(router.requireRecordAccess, r)).toMatchObject({ status: 403 });
  });

  test("generate, send and compose need the owning module, never MOD-70", async () => {
    grantsFor({ "MOD-70": "edit" });
    expect(await run(gate("edit"), req("EMPLOYMENT_CONTRACT"))).toMatchObject({ status: 403 });
  });

  test("the owning module's grant opens real records", async () => {
    grantsFor({ "MOD-17": "view" });
    const r = req("PAYSLIP", { record_id: "11111111-1111-4111-8111-111111111111" });
    expect(await run(gate("view", { studio: true }), r)).toBeNull();
    expect(await run(router.requireRecordAccess, r)).toBeNull();
  });

  test("the record picker answers empty for a Studio-only caller", async () => {
    const tenantDb = jest.fn();
    const res = { json: jest.fn() };
    await controller.records({ params: { docType: "PAYSLIP" }, docAccess: { owning: false }, tenantDb }, res, () => {});
    expect(res.json).toHaveBeenCalledWith({ data: [] });
    expect(tenantDb).not.toHaveBeenCalled();
  });
});

// The record's own query ends at its id; what it reads around it (lines, allocations) goes on to an order.
const loaded = async (docType, row) => {
  const c = { query: jest.fn(async (sql) => (/WHERE (\w+\.)?\w+_id = \$1\s*$/.test(String(sql)) ? { rows: [row] } : { rows: [] })) };
  return service.loadRecord(c, docType, "rec-1");
};

describe("DT-03: an entity for documents with no entity column", () => {
  test.each([
    ["REGIE_ADVANCE", { regie_advance_id: "rec-1", entity_id: RECORD_ENTITY, amount: 1 }],
    ["PURCHASE_REQUEST", { pr_id: "rec-1", doc_entity_id: RECORD_ENTITY }],
    ["PAYMENT_RECEIPT", { receipt_id: "rec-1", doc_entity_id: RECORD_ENTITY, amount: 1 }],
    ["PROFORMA_ADVANCE", { advance_id: "rec-1", doc_entity_id: RECORD_ENTITY, amount: 1 }],
    ["WORK_ORDER", { work_order_id: "rec-1", doc_entity_id: RECORD_ENTITY }],
    ["GRN", { grn_inbound_id: "rec-1", doc_entity_id: RECORD_ENTITY }],
    ["CYCLE_COUNT_SHEET", { cycle_count_id: "rec-1", doc_entity_id: RECORD_ENTITY }],
    ["TRIP_SHEET", { fleet_dispatch_id: "rec-1", doc_entity_id: RECORD_ENTITY }],
  ])("%s carries its entity", async (docType, row) => {
    const rec = await loaded(docType, row);
    expect(rec.entity_id).toBe(RECORD_ENTITY);
  });
});

/** Until 26/12/2026 it printed as a priced line, under the start of its id. */
test("money received in advance, signed before it became a receipt, still reads as signed", async () => {
  const id = "7f3a9c1e-0000-4000-8000-000000000001";
  const row = {
    advance_id: id, doc_number: "AVN-2026-0007", client_name: "Client Exemple SARL", client_niu: "P0123456789A", client_city: "Douala",
    file_ref: "SBX-2026-0001", amount: "500000.00", applied_amount: "200000.00", received_on: "2026-07-27", doc_entity_id: RECORD_ENTITY,
  };
  const { data } = await loaded("PROFORMA_ADVANCE", row);
  const before = {
    number: "7f3a9c1e", date: "2026-07-27", party: { name: "Client Exemple SARL", lines: [] }, currency: null,
    lines: [{ label: "Acompte / Advance payment", qty: 1, unit: 500000, amount: 500000 }], totals: { service_ht: 500000, vat_total: 0, total_ttc: 500000 },
  };
  expect(data.number).toBe("AVN-2026-0007");
  expect(canonical.hash("PROFORMA_ADVANCE", data, 1)).toBe(canonical.hash("PROFORMA_ADVANCE", before, 1));
});

describe("DT-05: a timestamp prints the company-time-zone day", () => {
  test("00:30 in Douala is that day, not the UTC day before", () => {
    expect(kit.dateFmt(new Date("2026-07-26T23:30:00Z"))).toBe("27/07/2026");
  });
  test("a calendar date never moves", () => {
    expect(kit.dateFmt("2026-07-26")).toBe("26/07/2026");
    expect(kit.withTimeZone("America/New_York", () => kit.dateFmt("2026-07-26"))).toBe("26/07/2026");
  });
  test("the zone set for a build is the one read, and is restored after", () => {
    const at = new Date("2026-07-27T02:00:00Z");
    expect(kit.withTimeZone("America/New_York", () => kit.dateFmt(at))).toBe("26/07/2026");
    expect(kit.dateFmt(at)).toBe("27/07/2026");
  });
});

describe("DT-07: an entity stores only what differs", () => {
  test("values equal to the default are dropped, nested groups key by key", () => {
    const base = { accent: "#123456", paper: "A4", show: { notes: true, bank: true } };
    const merged = { accent: "#123456", paper: "Letter", show: { notes: true, bank: false } };
    expect(service.overrideOnly(merged, base)).toEqual({ paper: "Letter", show: { bank: false } });
  });
  test("an empty config is 'use the default'", () => {
    expect(service.overrideOnly({}, { accent: "#123456" })).toEqual({});
  });
});

describe("DT-11: report sheets", () => {
  const body = (h) => h.replace(/<style>[\s\S]*?<\/style>/g, "");
  test("a count prints as a count, the period day-first", () => {
    const tpl = registry.get("receivables_reminders");
    const html = body(tpl.build(tpl.sampleData, kit.mergeCfg({}, { language: "en" }), {}, null));
    expect(html).toMatch(/>42</);
    expect(html).not.toMatch(/42\s*XAF/);
    expect(html).toContain("31/07/2026");
    expect(html).not.toContain("2026-07-31");
  });
  test("a rate reads as a rate, a count as a count, an amount under a heading that names the currency", () => {
    const page = (docType, language) => {
      const tpl = registry.get(docType);
      return body(tpl.build(tpl.sampleData, kit.mergeCfg({}, { language }), {}, null)).replace(/[\u00a0\u202f]/g, " ");
    };
    expect(page("dossier_margin_portfolio", "fr")).toMatch(/Marge \(XAF\)<[\s\S]*>620 000<[\s\S]*>38,56 %</);
    expect(page("dossier_margin_portfolio", "en")).toContain(">38.56%<");
    const spend = page("procurement_spend", "en");
    expect(spend).toMatch(/Amount With VAT \(XAF\)/);
    expect(spend).not.toMatch(/undefined|NaN|\[object/);
  });
});

describe("DT-17: amounts", () => {
  test("XAF with no currency master prints no decimals", () => {
    expect(kit.money(1614483.75, "XAF", {})).toMatch(/^1\s614\s484 XAF$/);
  });
  // "1 000" stood above "192.50" on a euro invoice (E2E-120).
  test("a currency with cents shows them on every amount; a whole amount of francs has none", () => {
    expect(kit.money(1000, "EUR", { language: "en" })).toMatch(/^1\s000\.00 EUR$/);
    expect(kit.figure(1000, "USD", { language: "fr" })).toMatch(/^1\s000,00$/);
    expect(kit.figure(0, "EUR", { language: "en" })).toBe("0.00");
    // Whatever a company's own table says of the franc.
    expect(kit.figure(1000000, "XAF", { currencies: { XAF: { symbol: "FCFA", decimals: 2 } } })).toMatch(/^1\s000\s000$/);
    expect(sheet.unitFigure(1000, { language: "en" }, "EUR")).toMatch(/^1\s000\.00$/);
    expect(sheet.unitFigure(1000, { language: "en" }, "XAF")).toMatch(/^1\s000$/);
    expect(sheet.unitFigure(1250.5, { language: "en" }, "XAF")).toMatch(/^1\s250\.50$/);
  });
  test("an English sheet uses a decimal point, a French one a comma", () => {
    expect(kit.money(12.5, "EUR", { language: "en" })).toBe("12.50 EUR");
    expect(kit.money(12.5, "EUR", { language: "fr" })).toBe("12,50 EUR");
  });
});
