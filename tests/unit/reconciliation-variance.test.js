"use strict";

/**
 * Variance over time (MOD-76): the arithmetic, who may read it, and what it
 * replaced. The SQL is proven against a database in
 * tests/integration/reconciliation-variance.test.js.
 */
const fs = require("fs");
const path = require("path");
const express = require("express");
const request = require("supertest");

const mockKeys = { current: [] };
jest.mock("../../src/shared/cache/identity-cache", () => ({
  ...jest.requireActual("../../src/shared/cache/identity-cache"),
  getMaskedFieldKeys: jest.fn(async () => mockKeys.current),
}));

const rules = require("../../src/modules/costing/dossier_reconciliation/dossier_reconciliation.rules");
const report = require("../../src/modules/costing/dossier_reconciliation/dossier_reconciliation.variance");
const { monthsBack } = require("../../src/shared/date/months-back");
const service = require("../../src/modules/costing/dossier_reconciliation/dossier_reconciliation.service");
const controller = require("../../src/modules/costing/dossier_reconciliation/dossier_reconciliation.controller");
const ai = require("../../src/modules/costing/dossier_reconciliation/dossier_reconciliation.ai");
const { schemas } = require("../../src/modules/costing/dossier_reconciliation/dossier_reconciliation.validator");
const { maskData } = require("../../src/shared/rbac/field-mask");

const ROOT = path.join(__dirname, "..", "..");
const file = (quoted, budget, actual, over = {}) => rules.fileVariance({ quoted, budget, actual, ref: "F", ...over });

describe("one file's margin, split into price and spending", () => {
  test("the actual margin is the planned one less the overspend", () => {
    const f = file(1000, 800, 950);
    expect(f).toMatchObject({ planned_margin: 200, overspend: 150, actual_margin: 50, actual_margin_percent: 5 });
    expect(f.actual_margin).toBe(f.planned_margin - f.overspend);
  });

  test.each([
    ["sold below its own budget", file(700, 800, 790), "PRICE"],
    ["priced well, cost more", file(1000, 800, 1100), "SPEND"],
    ["both", file(700, 800, 900), "BOTH"],
    ["went to plan", file(1000, 800, 800), null],
  ])("%s", (_name, f, cause) => expect(f.cause).toBe(cause));

  test("every file that loses money has a reason to show", () => {
    for (const quoted of [0, 50, 100, 150]) {
      for (const budget of [50, 100, 150]) {
        for (const actual of [50, 100, 151]) {
          const f = file(quoted, budget, actual);
          if (f.actual_margin < 0) expect(f.cause).not.toBeNull();
        }
      }
    }
  });
});

describe("adding files up", () => {
  test("the percentage is of the sums, not an average of percentages", () => {
    // 40% on 100 and 2% on 10 000 is not 21%: it is 2.4%.
    const t = rules.varianceTotals([file(100, 60, 60), file(10000, 9800, 9800)]);
    expect(t.actual_margin_percent).toBe(2.4);
    expect(t.files).toBe(2);
  });

  test("nothing to compare is no percentage, never 0%", () => {
    expect(rules.varianceTotals([])).toMatchObject({ files: 0, actual_margin_percent: null, planned_margin_percent: null });
  });

  test("a month with no file is still in the calendar", () => {
    const months = rules.varianceByMonth([file(100, 50, 50, { month: "2026-12" })], ["2026-10", "2026-11", "2026-12"]);
    expect(months.map((m) => [m.month, m.files])).toEqual([["2026-10", 0], ["2026-11", 0], ["2026-12", 1]]);
  });

  test("the group earning least comes first, and unnamed files are a group of their own", () => {
    const groups = rules.varianceGroups(
      [file(100, 50, 50, { client_id: "a" }), file(100, 50, 120, { client_id: "b" }), file(100, 50, 90)],
      { keyOf: (f) => f.client_id, nameOf: () => ({}) },
    );
    expect(groups.map((g) => [g.key, g.actual_margin_percent])).toEqual([["b", -20], [null, 10], ["a", 50]]);
  });
});

describe("the window", () => {
  test("the current month counts, and a year boundary is crossed", () => {
    expect(monthsBack(3, "Africa/Douala", new Date("2027-01-15T12:00:00Z"))).toEqual(["2026-11", "2026-12", "2027-01"]);
  });

  test("the month is the company's, not the server's", () => {
    // 23:30 UTC on 31 December is already January in Douala (UTC+1).
    const at = new Date("2026-12-31T23:30:00Z");
    expect(monthsBack(1, "Africa/Douala", at)).toEqual(["2027-01"]);
    expect(monthsBack(1, "UTC", at)).toEqual(["2026-12"]);
  });

  test("the address takes the windows the screen offers, 12 when it says nothing", () => {
    expect(schemas.varianceQuery.parse({})).toEqual({ months: 12 });
    expect(schemas.varianceQuery.parse({ months: "6" })).toEqual({ months: 6 });
    expect(schemas.varianceQuery.safeParse({ months: "7" }).success).toBe(false);
  });
});

describe("a role that does not see margins (Field Visibility)", () => {
  const SHEET = {
    lines: [{ costing_line_id: "l1", unit_cost: 500 }],
    totals: { actual_ht: 900, margin_ht: 100 },
    grades: { execution: { key: "WITHIN_BUDGET" }, margin: { key: "PROFITABLE", percent: 10 } },
  };
  function app() {
    const a = express();
    a.use((req, _res, next) => {
      req.user = { user_id: "u1", is_ceo: false };
      req.identityDb = (fn) => fn({});
      req.tenantDb = (fn) => fn({});
      next();
    });
    a.get("/variance", controller.variance);
    a.get("/:dossierId", controller.sheet);
    a.use((err, _req, res, _next) => res.status(err.status || err.statusCode || 500).json({ error: { code: err.code } }));
    return a;
  }

  beforeEach(() => {
    jest.spyOn(service, "variance").mockResolvedValue({ totals: { files: 1 } });
    jest.spyOn(service, "sheetFor").mockResolvedValue(SHEET);
  });
  afterEach(() => jest.restoreAllMocks());

  test("is refused the report and never costs a query", async () => {
    mockKeys.current = ["dossier.margin"];
    const res = await request(app()).get("/variance");
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe("MARGIN_HIDDEN");
    expect(service.variance).not.toHaveBeenCalled();
  });

  test("reads the sheet without its margin, and with the unit costs it works from", async () => {
    // Operations is masked on both by default; blanking unit_cost would blank
    // the budget the sheet exists to compare spending with.
    mockKeys.current = ["dossier.margin", "supplier.cost_rate"];
    const { body } = await request(app()).get("/d1");
    expect(body.data.totals.margin_ht).toBeNull();
    expect(body.data.grades.margin).toBeNull();
    expect(body.data.grades.execution.key).toBe("WITHIN_BUDGET");
    expect(body.data.lines[0].unit_cost).toBe(500);
  });

  test("everyone else reads both", async () => {
    mockKeys.current = [];
    expect((await request(app()).get("/variance")).status).toBe(200);
    expect((await request(app()).get("/d1")).body.data.totals.margin_ht).toBe(100);
  });

  test("the assistant's reads are masked the same way", async () => {
    const read = (key) => ai.reads.find((r) => r.key === key);
    const over = await read("get_margin_over_time").service({}, { months: 6 });
    expect(maskData(over, ["dossier.margin"])).toEqual({ margin: null });
    const sheet = await read("get_budget_reconciliation").service({}, { dossier_id: "d1" });
    expect(maskData(sheet, ["dossier.margin"]).totals.margin_ht).toBeNull();
  });
});

describe("Pricing Variance is gone, and its address still works", () => {
  test("no module, no screen", () => {
    expect(fs.existsSync(path.join(ROOT, "src/modules/commercial/pricing_variance"))).toBe(false);
    expect(fs.existsSync(path.join(ROOT, "client/src/features/commercial/pricing-variance.tsx"))).toBe(false);
  });

  test("the old address opens the view that replaced it", () => {
    const { redirects, screens } = require("../../client/src/app/screen-registry.json");
    const to = "/costing/reconciliation?view=variance";
    expect(redirects.find((r) => r.route === "/commercial/pricing-variance")).toMatchObject({ to });
    expect(screens.find((s) => s.route === to)).toMatchObject({ module_key: "MOD-76" });
  });

  test("the platform seed that retires its switch is one the migrator runs", () => {
    const { files } = require("../../src/services/platform/migrator");
    expect(files.platformSeeds().some((f) => /retire_pricing_variance/.test(String(f.path || f)))).toBe(true);
  });
});
