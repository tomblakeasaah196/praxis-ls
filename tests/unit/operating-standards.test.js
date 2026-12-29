"use strict";

/**
 * Operating Standards (MOD-84): the lists every form picks from, their own right,
 * and what a company may not change in the ones we ship (owner, 29/12/2026).
 *
 * The right starts narrow on purpose: everyone reads, Finance and the CEO change,
 * and the rest is granted by hand on Roles. Pinned so that a later edit cannot
 * widen it, or leave a list changeable through the two rights that held it before.
 */

const fs = require("fs");
const path = require("path");

jest.mock("../../src/middleware/rbac", () => {
  const actual = jest.requireActual("../../src/middleware/rbac");
  const tagged = (gate) => Object.assign((_req, _res, next) => next(), { gate });
  return { ...actual, requirePermission: (module, action) => tagged([[module, action]]), requireAnyPermission: tagged };
});
jest.mock("../../src/shared/events/emit", () => ({ emitEvent: jest.fn(), audit: jest.fn(), resolveActorId: jest.fn(async () => null) }));

const { standardList } = require("@praxis/shared");
const { moduleText } = require("../../packages/shared/data/modules");
const { INCOTERMS } = require("../../packages/shared/data/incoterms");
const service = require("../../src/modules/master/financial_dictionary/financial_dictionary.service");
const dictionary = require("../../src/modules/master/financial_dictionary/financial_dictionary.routes").router;
const providers = require("../../src/modules/master/rate_provider/rate_provider.routes").router;
const { audit } = require("../../src/shared/events/emit");

const read = (rel) => fs.readFileSync(path.join(__dirname, "..", "..", rel), "utf8");
const up = (rel) => read(rel).split("-- VERIFY")[0].split("-- DOWN")[0];
const down = (rel) => read(rel).split("-- DOWN").pop();
const actor = { user_id: "u1" };

describe("the right", () => {
  test("platform 0153 catalogues MOD-84 under the name the permissions list shows", () => {
    const sql = up("migrations/platform/0153_operating_standards_module.sql");
    expect(sql).toMatch(/\('MOD-84', 'configure', 'Master Data: Operating Standards'/);
    expect(sql).toMatch(/ON CONFLICT \(module_key\) DO UPDATE/);
    expect(moduleText("MOD-84").name).toBe("Master Data: Operating Standards");
  });

  test.each(["migrations/tenant/16211_operating_standards_permission.sql", "migrations/seeds/909999995_seed_operating_standards_permission.sql"])(
    "%s lets every role read, and Finance and the CEO change",
    (rel) => {
      const sql = up(rel).replace(/--.*$/gm, "");
      expect(sql).toMatch(/r\.code IN \('FINANCE', 'CEO'\), true, r\.code IN \('FINANCE', 'CEO'\), r\.code IN \('FINANCE', 'CEO'\), false\s+FROM role r\s+ON CONFLICT \(role_id, module_key\) DO NOTHING;/);
      expect(sql).not.toMatch(/WHERE|MOD-05|MOD-10/);
      expect(down(rel)).toContain("DELETE FROM permission WHERE module_key = 'MOD-84'");
    },
  );

  test("is the one that changes a list or a carrier, and the rights that did before do not", () => {
    const gates = (router, method, at) => router.stack
      .find((l) => l.route && l.route.path === at && l.route.methods[method]).route.stack.map((s) => s.handle.gate).filter(Boolean);
    for (const [router, method, at, action] of [
      [dictionary, "post", "/refs", "create"], [dictionary, "patch", "/refs/:id", "edit"],
      [providers, "post", "/", "create"], [providers, "patch", "/:id", "edit"],
    ]) expect(gates(router, method, at)).toEqual([[["MOD-84", action]]]);
  });
});

describe("what we ship (tenant 16210 and 16212)", () => {
  test("the regimes and the Incoterms can be undone, and never overwrite what a company wrote", () => {
    for (const rel of ["migrations/tenant/16210_customs_regimes_two_codes.sql", "migrations/tenant/16212_incoterms_and_weight_units.sql"]) {
      expect(read(rel)).toMatch(/-- DOWN/);
      expect(up(rel)).toMatch(/ON CONFLICT/);
    }
  });

  test("every Incoterm of the ICC is there, under the ICC's name", () => {
    const sql = up("migrations/tenant/16212_incoterms_and_weight_units.sql");
    const terms = Object.values(INCOTERMS);
    expect(terms).toHaveLength(11);
    for (const t of terms) expect(sql).toContain(`'${t.code}'`);
  });
});

describe("changing a list", () => {
  const db = (row) => ({ query: jest.fn(async (sql, params) => ({ rows: /^\s*(UPDATE|INSERT)/i.test(sql) ? [{ ...row, patched: params }] : row ? [row] : [] })) });
  const change = (row, patch) => service.updateRef(db(row), { id: "r1", patch, actor });
  const FOB = { ref_id: "r1", kind: "INCOTERM", code: "FOB", name_fr: "Franco à bord", name_en: "Free On Board", is_system: true, extra: { sea_only: true } };
  const TON = { ref_id: "r1", kind: "WEIGHT_UNIT", code: "TON", name_fr: "tonne", name_en: "tonne", is_system: true, extra: { kg: 1000, symbol: "t" } };

  beforeEach(() => jest.clearAllMocks());

  test("a shipped Incoterm keeps the ICC's name; when to use it, and whether it is offered, are the company's", async () => {
    await expect(change(FOB, { name_en: "Free on Truck" })).rejects.toMatchObject({ code: "REF_SYSTEM_LOCKED", status: 422 });
    await expect(change(FOB, { name_fr: "Franco à bord", name_en: "Free On Board", extra: { sea_only: true, when_en: "We book the vessel." } })).resolves.toBeTruthy();
    await expect(change(FOB, { is_active: false })).resolves.toBeTruthy();
    await expect(change({ ...FOB, code: "DAT", is_system: false }, { name_en: "Delivered at Terminal" })).resolves.toBeTruthy();
  });

  test("a shipped unit keeps its weight; one the company added is corrected", async () => {
    await expect(change(TON, { extra: { kg: 907, symbol: "t" } })).rejects.toMatchObject({ code: "REF_SYSTEM_LOCKED", status: 422 });
    await expect(change(TON, { name_en: "metric ton", extra: { kg: 1000, symbol: "MT" } })).resolves.toBeTruthy();
    await expect(change({ ...TON, code: "QTL", is_system: false }, { extra: { kg: 50, symbol: "q" } })).resolves.toBeTruthy();
  });

  test("a patch is held to what the list asks for, as a new value is", async () => {
    await expect(change({ ...TON, code: "QTL", is_system: false }, { extra: { symbol: "q" } })).rejects.toMatchObject({ code: "VALIDATION_ERROR", status: 422 });
  });

  test("a code already in the list says so, one deactivated included", async () => {
    const taken = { query: async () => { throw Object.assign(new Error("dup"), { code: "23505" }); } };
    await expect(service.createRef(taken, { data: { kind: "INCOTERM", code: "fob", name_fr: "x" }, actor }))
      .rejects.toMatchObject({ code: "EXISTS", status: 409, message: expect.stringContaining("The code FOB is already in this list.") });
  });

  test("is written in the history of Operating Standards", async () => {
    await change(FOB, { is_active: false });
    expect(audit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ moduleKey: "MOD-84", actorUserId: "u1", entityRef: "ref:INCOTERM:FOB" }));
  });
});

describe("Praxis AI", () => {
  const { reads } = require("../../src/modules/master/financial_dictionary/financial_dictionary.ai");
  const tool = reads.find((r) => /operating_standards/.test(r.name || r.key || r.id || JSON.stringify(Object.keys(r))) || JSON.stringify(r).includes("list_operating_standards"));

  test("is told of every list there is", () => {
    expect(tool).toBeTruthy();
    for (const kind of standardList.KINDS) expect(JSON.stringify(tool)).toContain(kind);
  });

  test("asks which list when the one named does not exist, rather than answering from none", async () => {
    await expect(service.listStandards({ query: async () => ({ rows: [] }) }, { kind: "PORTS" })).rejects.toMatchObject({ status: 422, message: expect.stringContaining("INCOTERM") });
  });
});
