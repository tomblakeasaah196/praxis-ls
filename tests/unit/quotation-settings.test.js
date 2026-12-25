"use strict";

/**
 * SET-08 (owner decision of 10/12/2026): the quotation settings left the
 * Settings hub for the page they govern. A settings button on the Quotations
 * page keeps them: GET /quotations/settings needs MOD-27 `view`, PUT needs
 * MOD-27 `approve`.
 *
 * They still write the same setting rows through the settings hub's own `put`,
 * so the write is validated, version-bumped and audited exactly like any other
 * setting write. The gates are read off the live Express stacks, as
 * client-inbox-routes does.
 *
 * The Leads page's own setting, the default sales owner (SET-09), is gone:
 * Task Settings says who a new lead is sent to (LED-09, team-tasks.test.js).
 */

jest.mock("../../src/middleware/rbac", () => {
  const actual = jest.requireActual("../../src/middleware/rbac");
  const tagged = (gate) => Object.assign((_req, _res, next) => next(), { gate });
  return {
    ...actual,
    requirePermission: (module, action) => tagged([[module, action]]),
    requireAnyPermission: (pairs) => tagged(pairs),
  };
});
jest.mock("../../src/modules/security/setting/setting.service", () => ({
  put: jest.fn(async () => ({})),
}));
let mockStored = {};
jest.mock("../../src/shared/config/settings", () => ({
  getRule: jest.fn(async (_c, _s, _k, _f, fallback) => fallback),
  getSetting: jest.fn(async (_c, section, key, fallback) => {
    const k = `${section}.${key}`;
    return Object.prototype.hasOwnProperty.call(mockStored, k) ? mockStored[k] : fallback;
  }),
  putSetting: jest.fn(),
}));

const settingService = require("../../src/modules/security/setting/setting.service");
const quotationRouter = require("../../src/modules/commercial/quotation/quotation.routes").router;
const leadRouter = require("../../src/modules/sales/lead/lead.routes").router;
const quotation = require("../../src/modules/commercial/quotation/quotation.service");
const quotationValidator = require("../../src/modules/commercial/quotation/quotation.validator");
const quotationAi = require("../../src/modules/commercial/quotation/quotation.ai");
const { assertValue } = require("../../src/modules/security/setting/setting.rules");

const UUID = (n) => `${String(n).padStart(8, "0")}-0000-4000-8000-000000000000`;
const ACTOR = { user_id: UUID(9), full_name: "Ada" };

/** The permission gate on one route, as [[module, action]]. */
function gateOn(router, method, path) {
  const layer = router.stack.find((l) => l.route && l.route.path === path && l.route.methods[method]);
  if (!layer) throw new Error(`no ${method.toUpperCase()} ${path}`);
  const gates = layer.route.stack.map((s) => s.handle.gate).filter(Boolean);
  expect(gates).toHaveLength(1);
  return gates[0];
}

/** Where a route sits in its router: "/settings" must come before "/:id". */
const indexOf = (router, method, path) =>
  router.stack.findIndex((l) => l.route && l.route.path === path && l.route.methods[method]);

/** Run a body validator the way Express would; resolves with the error passed to next, if any. */
function runValidator(mw, body) {
  return new Promise((resolve) => {
    const req = { body };
    mw(req, {}, (err) => resolve({ err: err || null, body: req.body }));
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  mockStored = {};
});

describe("who may read and change the settings", () => {
  test.each([
    ["get", "MOD-27", "view"],
    ["put", "MOD-27", "approve"],
  ])("%s /quotations/settings needs %s %s", (method, module, action) => {
    expect(gateOn(quotationRouter, method, "/settings")).toEqual([[module, action]]);
  });

  test("/settings is declared before /:id, so it is never read as an id", () => {
    expect(indexOf(quotationRouter, "get", "/settings")).toBeLessThan(indexOf(quotationRouter, "get", "/:id"));
  });

  test("Leads keeps no setting of its own any more", () => {
    expect(indexOf(leadRouter, "get", "/settings")).toBe(-1);
  });
});

describe("the default margin (SET-08)", () => {
  test("a row saved before the switch existed reads as ON when its percentage is above 0", async () => {
    mockStored["commercial.quotation"] = { target_margin_percent: 15 };
    await expect(quotation.readSettings({})).resolves.toEqual({ enabled: true, target_margin_percent: 15 });
    mockStored["commercial.quotation"] = { target_margin_percent: 0 };
    await expect(quotation.readSettings({})).resolves.toEqual({ enabled: false, target_margin_percent: 0 });
  });

  test("OFF means no margin, and the percentage is kept for when it is switched back on", async () => {
    mockStored["commercial.quotation"] = { enabled: false, target_margin_percent: 15 };
    await expect(quotation.targetMargin({})).resolves.toBe(0);
    await expect(quotation.readSettings({})).resolves.toEqual({ enabled: false, target_margin_percent: 15 });
  });

  test("saving writes the same setting row through the settings hub, with the actor", async () => {
    await quotation.saveSettings({}, { data: { enabled: true, target_margin_percent: 22.5 }, actor: ACTOR });
    expect(settingService.put).toHaveBeenCalledWith({}, {
      section: "commercial", key: "quotation", value: { enabled: true, target_margin_percent: 22.5 }, actor: ACTOR,
    });
  });

  test("the settings store still accepts the old margin row, so nothing stored is lost", () => {
    expect(() => assertValue("commercial", "quotation", { enabled: false, target_margin_percent: 10 })).not.toThrow();
    expect(() => assertValue("commercial", "quotation", { target_margin_percent: 10 })).not.toThrow();
  });
});

describe("the standard terms (owner, 17/12/2026)", () => {
  test("read the English and French terms; nothing saved reads as none", async () => {
    delete mockStored["commercial.quotation_terms"];
    await expect(quotation.readTerms({})).resolves.toEqual({ terms_en: null, terms_fr: null });
    mockStored["commercial.quotation_terms"] = { terms_en: "Payment in 30 days.", terms_fr: "  " };
    await expect(quotation.readTerms({})).resolves.toEqual({ terms_en: "Payment in 30 days.", terms_fr: null });
  });

  test("saving writes one setting row through the settings hub, with the actor", async () => {
    await quotation.saveTerms({}, { data: { terms_en: "EN", terms_fr: "FR" }, actor: ACTOR });
    expect(settingService.put).toHaveBeenCalledWith({}, {
      section: "commercial", key: "quotation_terms", value: { terms_en: "EN", terms_fr: "FR" }, actor: ACTOR,
    });
  });

  test("the route takes the two texts only", async () => {
    expect((await runValidator(quotationValidator.settings, { terms_en: "A", terms_fr: null })).err).toBeNull();
    expect((await runValidator(quotationValidator.settings, { enabled: true, target_margin_percent: 20 })).err).toMatchObject({ status: 422 });
    expect(() => assertValue("commercial", "quotation_terms", { terms_en: "A", terms_fr: "B" })).not.toThrow();
    expect(() => assertValue("commercial", "quotation_terms", { terms_en: 5 })).toThrow();
  });

  test("the AI's write follows the write contract", async () => {
    const read = quotationAi.reads.find((r) => r.key === "get_quotation_settings");
    expect(read.permission).toEqual({ module: "MOD-27", action: "view" });
    expect(quotationAi.writes.find((w) => w.key === "set_quotation_margin")).toBeUndefined();
    const write = quotationAi.writes.find((w) => w.key === "set_quotation_terms");
    expect(write.permission).toEqual({ module: "MOD-27", action: "approve" });
    await write.service({}, { terms_en: "EN", terms_fr: null }, ACTOR);
    expect(settingService.put).toHaveBeenCalledWith({}, expect.objectContaining({ key: "quotation_terms", actor: ACTOR }));
  });
});
