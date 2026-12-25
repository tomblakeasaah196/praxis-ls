"use strict";

/**
 * What our quotations earn (MOD-27; owner, 23/12/2026): the figures on the
 * Quotations list, their totals, and Sales & CRM, Margins, which replaced the
 * Margin Simulation screen.
 *
 *   · One rule for all of them: price less cost over every line, before VAT.
 *   · Totals only on Margins, one currency at a time.
 *   · Neither is sent to a role that may not see margins.
 */
const fs = require("fs");
const path = require("path");
const express = require("express");
const request = require("supertest");

const mockKeys = { current: [] };
const mockFinance = { current: true };
jest.mock("../../src/shared/cache/identity-cache", () => ({ getMaskedFieldKeys: async () => mockKeys.current }));
jest.mock("../../src/modules/master/_shared/confidential", () => ({ canSeeFinancials: async () => mockFinance.current }));
jest.mock("../../src/modules/commercial/quotation/quotation.repo", () => ({
  list: jest.fn(), figureTotals: jest.fn(), marginRows: jest.fn(),
}));
jest.mock("../../src/modules/dashboard/workspace/workspace.time", () => ({ timezoneOf: async () => "Africa/Douala" }));

const { quotation: shared } = require("@praxis/shared");
const { maskData } = require("../../src/shared/rbac/field-mask");
const repo = require("../../src/modules/commercial/quotation/quotation.repo");
const controller = require("../../src/modules/commercial/quotation/quotation.controller");
const margins = require("../../src/modules/commercial/quotation/quotation.margins");
const validator = require("../../src/modules/commercial/quotation/quotation.validator");
const ai = require("../../src/modules/commercial/quotation/quotation.ai");

const ROOT = path.resolve(__dirname, "../..");

/** Quotations in francs, which have no cents (E2E-83); any other currency has two. */
const figuresOf = (lines) => shared.figuresOf(lines, { decimals: 0 });
const decimalsOf = (code) => (code === "XAF" ? 0 : 2);
const reportOf = (rows, opts) => margins.reportOf(rows, { decimalsOf, ...opts });
/** A database with no currency of its own: the decimals are the world's (ISO 4217). */
const db = { query: async () => ({ rows: [] }) };

describe("figuresOf: what one quotation earns", () => {
  test("price less cost over every line, disbursements included, % on the price", () => {
    const f = figuresOf([
      { label: "Clearance", qty: 2, unit_price: 150, unit_cost: 100 },
      { label: "Duties", qty: 1, unit_price: 500, unit_cost: 500, is_disbursement: true },
    ]);
    expect(f).toEqual({ price: 800, cost: 700, margin: 100, percent: 12.5, uncosted: 0, passed_on: false });
  });

  test("a line with no cost counts at 0 and is counted", () => {
    expect(figuresOf([{ label: "Clearance", qty: 1, unit_price: 100, unit_cost: null }])).toMatchObject({ margin: 100, percent: 100, uncosted: 1 });
    expect(figuresOf([{ label: "Clearance", qty: 1, unit_price: 100, unit_cost: 0 }]).uncosted).toBe(0);
  });

  test("no price has no percentage, and that is not 0 %", () => {
    expect(figuresOf([])).toEqual({ price: 0, cost: 0, margin: 0, percent: null, uncosted: 0, passed_on: false });
    expect(shared.marginOf(0, 50, 0)).toMatchObject({ margin: -50, percent: null });
  });

  test("at or below cost needs a reason, above it does not; charges all passed on at cost need none", () => {
    expect([-1, 0, 0.01].map((margin) => shared.needsLossReason({ margin }))).toEqual([true, true, false]);
    // Below cost even so, our own costs on the file are paid by nobody: that is explained.
    expect([-1, 0].map((margin) => shared.needsLossReason({ margin, passed_on: true }))).toEqual([true, false]);
  });
});

describe("the Margins report", () => {
  const row = (over = {}) => ({
    status: "SENT", currency: "XAF", month: "2026-12", party_id: "c1", party_name: "Acme",
    service_type_id: "s1", service_en: "Sea import", service_fr: "Import maritime",
    price: "1000", cost: "800", uncosted: 0, ...over,
  });
  const window = ["2026-10", "2026-11", "2026-12"];

  test("adds up by status, month, service and client, and every table adds up to the total", () => {
    const r = reportOf([
      row(),
      row({ status: "ACCEPTED", month: "2026-10", party_id: "c2", party_name: "Beta", price: "2000", cost: "2100" }),
      row({ status: "CONVERTED", month: "2026-10", service_type_id: null, service_en: null, service_fr: null, price: "500", cost: "100", uncosted: 2 }),
    ], { window });
    expect(r.totals).toEqual({ quotations: 3, price: 3500, cost: 3000, margin: 500, percent: 14.3, uncosted: 1 });
    // An invoiced quotation was accepted: one line, not two.
    expect(r.by_status.map((s) => [s.status, s.quotations])).toEqual([["SENT", 1], ["ACCEPTED", 2]]);
    expect(r.by_month.map((m) => [m.month, m.quotations])).toEqual([["2026-10", 2], ["2026-11", 0], ["2026-12", 1]]);
    // The lowest margin first, and a quotation with no service is a line, not lost.
    expect(r.by_service.map((s) => [s.key, s.percent])).toEqual([["s1", 3.3], [null, 80]]);
    expect(r.by_client.map((c) => c.name_en)).toEqual(["Beta", "Acme"]);
    for (const table of [r.by_status, r.by_month, r.by_service, r.by_client]) {
      expect(table.reduce((a, l) => a + l.margin, 0)).toBe(r.totals.margin);
    }
  });

  test("never adds two currencies together: the most used first, or the one asked for", () => {
    const rows = [row(), row(), row({ currency: "EUR", price: "10", cost: "5" })];
    const xaf = reportOf(rows, { window });
    expect(xaf).toMatchObject({ currency: "XAF", currencies: [{ currency: "XAF", quotations: 2 }, { currency: "EUR", quotations: 1 }] });
    expect(xaf.totals.price).toBe(2000);
    expect(reportOf(rows, { window, currency: "EUR" }).totals).toMatchObject({ quotations: 1, price: 10 });
    expect(reportOf(rows, { window, currency: "USD" }).currency).toBe("XAF");
  });

  test("a status narrows every table but the one that lists the statuses", () => {
    const r = reportOf([row(), row({ status: "ACCEPTED" })], { window, status: "ACCEPTED" });
    expect(r.totals.quotations).toBe(1);
    expect(r.by_status).toHaveLength(2);
  });

  test("nothing quoted is an empty report, not an error", () => {
    expect(reportOf([], { window })).toMatchObject({ currency: "XAF", currencies: [], totals: { quotations: 0, percent: null } });
  });

  test("looks back from the first of the oldest month, on the company's clock", async () => {
    repo.marginRows.mockResolvedValue([]);
    await margins.margins(db, { months: 3 });
    expect(repo.marginRows).toHaveBeenCalledWith(db, { since: expect.stringMatching(/^\d{4}-\d{2}-01$/), timeZone: "Africa/Douala" });
  });
});

describe("who is given them", () => {
  function app() {
    const a = express();
    a.use((req, _res, next) => {
      req.user = { user_id: "u1", is_ceo: false };
      req.identityDb = (fn) => fn({});
      req.tenantDb = (fn) => fn(db);
      next();
    });
    a.get("/quotations", controller.list);
    a.get("/quotations/margins", validator.marginsQuery, controller.margins);
    a.use((err, _req, res, _next) => res.status(err.status || err.statusCode || 500).json({ error: { code: err.code } }));
    return a;
  }
  const FIGURES = { figure_lines: 2, figure_price: "1000", figure_cost: "900", figure_uncosted: 0 };

  beforeEach(() => {
    jest.clearAllMocks();
    mockKeys.current = [];
    mockFinance.current = true;
    repo.list.mockImplementation(async (_c, _q, { figures } = {}) => ({
      rows: [{ quotation_id: "q1", total_ht: 1000, total_ttc: 1192.5, ...(figures ? FIGURES : {}) }], total: 1,
    }));
    repo.figureTotals.mockResolvedValue([{ currency: "XAF", quotations: 1, price: "1000", cost: "900", uncosted: 0 }]);
    repo.marginRows.mockResolvedValue([]);
  });

  test("the list carries each row's figures and the totals under its filters", async () => {
    const { body } = await request(app()).get("/quotations?figures=1&status=SENT");
    expect(body.data[0].figures).toEqual({ price: 1000, cost: 900, margin: 100, percent: 10, uncosted: 0 });
    expect(body.data[0]).not.toHaveProperty("figure_cost");
    expect(body.meta).toMatchObject({ margin_visible: true, totals: [{ currency: "XAF", quotations: 1, margin: 100, percent: 10 }] });
    // The totals are asked for under the same filters as the rows.
    expect(repo.figureTotals.mock.calls[0][1]).toMatchObject({ status: "SENT" });
  });

  test("a list that does not ask for them does not pay for them", async () => {
    const { body } = await request(app()).get("/quotations");
    expect(body.data[0].figures).toBeNull();
    expect(repo.figureTotals).not.toHaveBeenCalled();
  });

  test.each([
    ["margins hidden from the role", () => { mockKeys.current = ["dossier.margin"]; }, 1192.5],
    ["no financial figures at all", () => { mockFinance.current = false; }, null],
  ])("%s: no figures, no totals, and Margins is refused", async (_n, set, total) => {
    set();
    const { body } = await request(app()).get("/quotations?figures=1");
    expect(body.data[0]).toMatchObject({ figures: null, total_ttc: total });
    expect(body.meta).toMatchObject({ margin_visible: false, totals: null });
    expect(repo.figureTotals).not.toHaveBeenCalled();
    const res = await request(app()).get("/quotations/margins");
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe("MARGIN_HIDDEN");
    expect(repo.marginRows).not.toHaveBeenCalled();
  });

  test("Margins takes the periods and statuses the screen offers, and nothing else", async () => {
    expect((await request(app()).get("/quotations/margins?months=6&status=SENT&currency=eur")).status).toBe(200);
    for (const bad of ["months=7", "status=NOPE", "currency=EURO", "page=2"]) {
      expect((await request(app()).get(`/quotations/margins?${bad}`)).status).toBe(422);
    }
  });

  test("the assistant's read is nulled whole for a role that does not see margins", async () => {
    const out = await ai.reads.find((r) => r.key === "quotation_margins").service(db, {});
    expect(out.margin.totals.quotations).toBe(0);
    expect(maskData(out, ["dossier.margin"])).toEqual({ margin: null });
  });
});

describe("Commercial is gone, and its addresses still work", () => {
  const { redirects, screens } = require("../../client/src/app/screen-registry.json");
  const { files } = require("../../src/services/platform/migrator");
  const named = (list, re) => list.some((f) => re.test(String(f.path || f)));

  test("no margin simulation module, no screen", () => {
    expect(fs.existsSync(path.join(ROOT, "src/modules/commercial/margin_simulation"))).toBe(false);
    expect(fs.existsSync(path.join(ROOT, "client/src/features/commercial/margin-simulations.tsx"))).toBe(false);
  });

  test.each([
    ["/commercial", "/sales"],
    ["/commercial/margin-simulation", "/sales/margins"],
    ["/commercial/extra-charge-simulation", "/sales/extra-charge-simulation"],
  ])("%s opens %s", (route, to) => {
    expect(redirects.find((r) => r.route === route)).toMatchObject({ to });
  });

  test("both screens keep the grant they had", () => {
    expect(screens.find((s) => s.route === "/sales/margins")).toMatchObject({ module_key: "MOD-27" });
    expect(screens.find((s) => s.route === "/sales/extra-charge-simulation")).toMatchObject({ module_key: "MOD-28" });
  });

  test("the seeds that follow it are ones the migrator runs, after the rows they change", () => {
    expect(named(files.platformSeeds(), /91992_commercial_folds_into_sales/)).toBe(true);
    const tenant = files.tenantSeeds().map((f) => path.basename(String(f.path || f)));
    expect(tenant.findIndex((f) => /retire_margin_simulation/.test(f))).toBeGreaterThan(tenant.findIndex((f) => /^9098_/.test(f)));
  });
});
