"use strict";

/**
 * A carrier nobody has listed yet, added from inside a file (owner, 23/12/2026).
 *
 * Whoever fills files in adds it, by its name and its kind. The register, its
 * codes stay with whoever keeps Operating Standards, and its rates with Expense Rates.
 */

jest.mock("../../src/middleware/rbac", () => {
  const actual = jest.requireActual("../../src/middleware/rbac");
  const tagged = (gate) => Object.assign((_req, _res, next) => next(), { gate });
  return { ...actual, requirePermission: (module, action) => tagged([[module, action]]), requireAnyPermission: tagged };
});
jest.mock("../../src/shared/events/emit", () => ({ emitEvent: jest.fn(), audit: jest.fn(), resolveActorId: jest.fn(async () => null) }));

const { router } = require("../../src/modules/master/rate_provider/rate_provider.routes");
const validator = require("../../src/modules/master/rate_provider/rate_provider.validator");
const service = require("../../src/modules/master/rate_provider/rate_provider.service");
const { carrier } = require("@praxis/shared");

const gateOn = (method, path) =>
  router.stack.find((l) => l.route && l.route.path === path && l.route.methods[method]).route.stack.map((s) => s.handle.gate).filter(Boolean);

test("needs the right to open or change a file, and the register keeps its own", () => {
  expect(gateOn("post", "/from-file")).toEqual([[["MOD-29", "create"], ["MOD-29", "edit"]]]);
  expect(gateOn("post", "/")).toEqual([[["MOD-84", "create"]]]);
  expect(gateOn("patch", "/:id")).toEqual([[["MOD-84", "edit"]]]);
});

describe("what it takes", () => {
  const ask = (body) => new Promise((resolve) => {
    const req = { body };
    validator.fromFile(req, {}, (err) => resolve(err ? { code: err.code, status: err.status, message: err.message } : req.body));
  });

  test("a name and a kind", async () => {
    expect(await ask({ name: "  Transports du Sahel ", kind: "TRUCKING" })).toEqual({ name: "Transports du Sahel", kind: "TRUCKING" });
    expect(await ask({ name: "Handling crew", kind: "OTHER" })).toEqual({ name: "Handling crew", kind: "OTHER" });
  });

  test.each([
    ["no name", { name: " ", kind: "RAIL" }, "Enter the carrier's name."],
    ["a name with no letter in it", { name: "...", kind: "RAIL" }, "Enter the carrier's name."],
    ["an authority, which prices cargo and moves none", { name: "Port of Kribi", kind: "PORT_AUTHORITY" }, null],
    ["what only the register may say", { name: "Transports du Sahel", kind: "TRUCKING", code: "MAERSK" }, null],
  ])("not %s", async (_what, body, message) => {
    const said = await ask(body);
    expect(said).toMatchObject({ code: "VALIDATION_ERROR", status: 422 });
    if (message) expect(said.message).toBe(message);
  });
});

describe("adding it", () => {
  /** The register, holding `known`. */
  const register = (known = null) => {
    const saved = [];
    return {
      saved,
      async query(sql, params) {
        if (/^SELECT \* FROM rate_provider WHERE kind = \$1/.test(sql)) return { rows: known ? [known] : [], rowCount: known ? 1 : 0 };
        if (/^INSERT INTO rate_provider/.test(sql)) {
          saved.push(params);
          return { rows: [{ rate_provider_id: "rp-1", name: "Transports du Sahel" }], rowCount: 1 };
        }
        return { rows: [], rowCount: 0 };
      },
    };
  };
  const data = { name: "Transports du Sahel", kind: "TRUCKING" };

  test("gives it the code its name makes, as Finance's own form does", async () => {
    const c = register();
    expect(await service.createFromFile(c, { data })).toMatchObject({ rate_provider_id: "rp-1" });
    expect(c.saved[0]).toEqual(expect.arrayContaining(["TRUCKING", "TRANSPORTS_DU_SAHEL", "Transports du Sahel"]));
    expect(carrier.codeFromName("Transports du Sahel")).toBe("TRANSPORTS_DU_SAHEL");
    // Finance reads the code and cannot change it: an accent never leaves a hole in it.
    expect(carrier.codeFromName("Société Bénoué & Frères")).toBe("SOCIETE_BENOUE_FRERES");
  });

  test("one already there is said in words, switched off included", async () => {
    const c = register({ is_active: true });
    await expect(service.createFromFile(c, { data })).rejects.toMatchObject({ code: "EXISTS", status: 409, message: expect.stringContaining("Search for it") });
    await expect(service.createFromFile(register({ is_active: false }), { data })).rejects.toMatchObject({ code: "EXISTS", message: expect.stringContaining("switched off") });
    expect(c.saved).toEqual([]);
  });
});
