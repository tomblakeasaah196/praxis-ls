"use strict";
/**
 * D3 (owner, 15/12/2026), Control audit S-05: nobody changes the access of a
 * role they hold, and nobody gives a role or a person more than they hold on a
 * module. The CEO is not limited. Tested on the guard and on the doors that
 * call it, so a new door that forgets it is the only way round.
 */
jest.mock("../../src/modules/catalogue/catalogue.repo", () => ({
  listModules: async () => [
    { module_key: "MOD-51", group_key: "transact", name: "Final Invoice" },
    { module_key: "MOD-17", group_key: "empower", name: "Payroll" },
  ],
}));
jest.mock("../../src/shared/cache/identity-cache", () => ({
  invalidateUser: jest.fn(async () => undefined),
  invalidateGrants: jest.fn(async () => undefined),
}));
jest.mock("../../src/shared/events/emit", () => ({
  emitEvent: jest.fn(async () => undefined),
  audit: jest.fn(async () => undefined),
}));
jest.mock("../../src/modules/security/role_kpi/role_kpi.service", () => ({ pruneUnreadable: jest.fn(async () => undefined) }));

const { access } = require("@praxis/shared");
const guard = require("../../src/modules/security/permission/grant-guard");
const grants = require("../../src/modules/security/permission/permission.access");

const WORK = access.flagsFor("work");
const FULL = access.flagsFor("full");

/** Josiane holds role r-admin, with "work" on Final Invoice and nothing on Payroll. */
function world({ holds = ["r-admin"], mine = [{ module_key: "MOD-51", ...WORK }] } = {}) {
  const calls = [];
  return {
    calls,
    query: jest.fn(async (sql, params) => {
      const q = String(sql);
      calls.push(q);
      if (/FROM user_role WHERE user_id/.test(q)) return { rows: holds.includes(params[1]) ? [{ 1: 1 }] : [] };
      if (/JOIN user_role ur/.test(q)) return { rows: mine };
      if (/SELECT \* FROM role WHERE role_id/.test(q)) return { rows: [{ role_id: params[0], code: "FINANCE", name: "Finance" }] };
      return { rows: [], rowCount: 0 };
    }),
  };
}
const JOSIANE = { user_id: "u-jos", is_ceo: false };

describe("the guard", () => {
  test("refuses changing a role the actor holds, even to take access away", async () => {
    await expect(guard.assertMayGrant(world(), JOSIANE, { roleId: "r-admin", rows: [] })).rejects.toMatchObject({ code: "OWN_ROLE", status: 403 });
  });

  test("refuses a tick the actor does not hold, naming the module", async () => {
    await expect(
      guard.assertMayGrant(world(), JOSIANE, { roleId: "r-fin", rows: [{ module_key: "MOD-17", ...WORK }] }),
    ).rejects.toMatchObject({ code: "ABOVE_OWN_ACCESS", message: "You cannot give more than you hold yourself on Payroll." });
    await expect(
      guard.assertMayGrant(world(), JOSIANE, { roleId: "r-fin", rows: [{ module_key: "MOD-51", ...FULL }] }),
    ).rejects.toMatchObject({ code: "ABOVE_OWN_ACCESS" });
  });

  test("allows up to what the actor holds, and any removal", async () => {
    await expect(guard.assertMayGrant(world(), JOSIANE, { roleId: "r-fin", rows: [{ module_key: "mod-51", ...WORK }] })).resolves.toBeUndefined();
    await expect(guard.assertMayGrant(world(), JOSIANE, { roleId: "r-fin", rows: guard.rowsForLevel(["MOD-17"], "none") })).resolves.toBeUndefined();
  });

  test("the CEO is not limited and is not even asked", async () => {
    const w = world({ holds: [], mine: [] });
    await expect(guard.assertMayGrant(w, { user_id: "u-boss", is_ceo: true }, { roleId: "r-admin", rows: [{ module_key: "MOD-17", ...FULL }] })).resolves.toBeUndefined();
    expect(w.calls).toHaveLength(0);
  });
});

describe("the doors call it", () => {
  test("Set Level on a role the actor holds writes nothing", async () => {
    const w = world();
    await expect(grants.setRoleLevel(w, { data: { role_id: "r-admin", level: "view", all: true }, actor: JOSIANE })).rejects.toMatchObject({ code: "OWN_ROLE" });
    expect(w.calls.some((q) => /INSERT INTO permission|DELETE FROM permission/.test(q))).toBe(false);
    expect(w.calls).toContain("ROLLBACK");
  });

  test("Set Level above the actor's own writes nothing", async () => {
    const w = world();
    await expect(grants.setRoleLevel(w, { data: { role_id: "r-fin", level: "full", modules: ["MOD-51"] }, actor: JOSIANE })).rejects.toMatchObject({ code: "ABOVE_OWN_ACCESS" });
    expect(w.calls.some((q) => /INSERT INTO permission/.test(q))).toBe(false);
  });

  test("Extra Access above the actor's own is refused", async () => {
    const accessService = require("../../src/modules/security/app_user/app_user.access");
    const w = world();
    w.query.mockImplementation(async (sql, params) => {
      const q = String(sql);
      if (/FROM app_user/.test(q)) return { rows: [{ user_id: "u-marie", full_name: "Marie" }] };
      if (/JOIN user_role ur/.test(q)) return { rows: [{ module_key: "MOD-51", ...WORK }] };
      return { rows: [] };
    });
    await expect(
      accessService.setExtras(w, { userId: "u-marie", data: { level: "work", modules: ["MOD-17"] }, actor: JOSIANE }),
    ).rejects.toMatchObject({ code: "ABOVE_OWN_ACCESS" });
  });
});
