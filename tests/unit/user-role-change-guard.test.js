"use strict";
/**
 * Who may change whose roles. SEC H4 rules plus USR-01 (owner, 10/12/2026):
 * roles can now be changed from Edit User as well as the Access page, and the
 * CEO's roles stay protected on the server too, not only on the two screens.
 */
jest.mock("../../src/modules/security/app_user/app_user.repo", () => ({
  roleIds: jest.fn(),
  roleCodes: jest.fn(),
  roleNamesByIds: jest.fn(async () => ["Finance"]),
  rolesByIds: jest.fn(),
}));
const repo = require("../../src/modules/security/app_user/app_user.repo");
const { assertMayChangeRoles, assertMayTouchCeo } = require("../../src/modules/security/app_user/app_user.service");

const ROLES = {
  "r-admin": { role_id: "r-admin", code: "SUPER_ADMIN", name: "Tenant Super Admin", personal_user_id: null },
  "r-fin": { role_id: "r-fin", code: "FINANCE", name: "Finance", personal_user_id: null },
  "r-sales": { role_id: "r-sales", code: "SALES", name: "Sales", personal_user_id: null },
  "r-ceo": { role_id: "r-ceo", code: "CEO", name: "CEO", personal_user_id: null },
  "r-pers": { role_id: "r-pers", code: "PERSONAL_X", name: "Own access", personal_user_id: "u-x" },
};

const ADMIN = { user_id: "u-admin", is_ceo: false };
const held = { "u-admin": ["r-admin", "r-fin"], "u-ceo": ["r-ceo"], "u-marie": ["r-fin"], "u-arlette": ["r-sales"] };
const codes = { "u-ceo": ["CEO"], "u-marie": ["FINANCE"], "u-admin": ["SUPER_ADMIN", "FINANCE"] };

beforeEach(() => {
  repo.roleIds.mockImplementation(async (_c, id) => held[id] || []);
  repo.roleCodes.mockImplementation(async (_c, id) => codes[id] || []);
  repo.rolesByIds.mockImplementation(async (_c, ids) => ids.map((id) => ROLES[id]).filter(Boolean));
});

const run = (id, roleIds, actor = ADMIN) => assertMayChangeRoles({}, { id, roleIds, actor });

describe("changing a person's roles", () => {
  test("an administrator gives a role they hold", async () => {
    await expect(run("u-marie", ["r-fin", "r-admin"])).resolves.toBeUndefined();
  });

  test("nobody changes their own roles", async () => {
    await expect(run("u-admin", ["r-admin"])).rejects.toMatchObject({ code: "SELF_ROLE_CHANGE" });
  });

  test("a non-CEO cannot change a CEO's roles, even only adding one", async () => {
    await expect(run("u-ceo", ["r-ceo", "r-fin"])).rejects.toMatchObject({
      code: "PRIVILEGED_TARGET",
      status: 403,
    });
    await expect(run("u-ceo", [])).rejects.toMatchObject({ code: "PRIVILEGED_TARGET" });
  });

  test("a form posting a CEO's roles back unchanged still saves", async () => {
    await expect(run("u-ceo", ["r-ceo"])).resolves.toBeUndefined();
  });

  test("a CEO may change another CEO's roles", async () => {
    await expect(run("u-ceo", ["r-ceo", "r-fin"], { user_id: "u-boss", is_ceo: true })).resolves.toBeUndefined();
  });

  // D3 (owner, 15/12/2026), audit U-01 and U-02.
  test("an administrator gives a role they do not hold themselves", async () => {
    await expect(run("u-marie", ["r-fin", "r-sales"])).resolves.toBeUndefined();
  });

  test("keeping a role the administrator does not hold is not granting it (U-01)", async () => {
    // Seen: adding Finance to Arlette (Sales) was refused as "granting Sales".
    await expect(run("u-arlette", ["r-sales", "r-fin"])).resolves.toBeUndefined();
    await expect(run("u-arlette", ["r-sales"])).resolves.toBeUndefined();
    await expect(run("u-arlette", [])).resolves.toBeUndefined();
  });

  test("only a CEO gives the CEO role", async () => {
    await expect(run("u-marie", ["r-fin", "r-ceo"])).rejects.toMatchObject({ code: "PRIVILEGED_ROLE", status: 403 });
    await expect(run("u-marie", ["r-fin", "r-ceo"], { user_id: "u-boss", is_ceo: true })).resolves.toBeUndefined();
  });

  test("a personal role is never given as a role", async () => {
    await expect(run("u-marie", ["r-fin", "r-pers"])).rejects.toMatchObject({ code: "PERSONAL_ROLE" });
  });
});

describe("only a CEO touches a CEO's account (D1, audit S-01, S-02)", () => {
  test("a Super Admin is refused on a CEO, with what was refused", async () => {
    await expect(assertMayTouchCeo({}, { id: "u-ceo", actor: ADMIN, what: "change the email of" })).rejects.toMatchObject({
      code: "PRIVILEGED_TARGET",
      status: 403,
      message: "Only a CEO can change the email of a CEO.",
    });
  });

  test("a Super Admin may still act on anyone else", async () => {
    await expect(assertMayTouchCeo({}, { id: "u-marie", actor: ADMIN, what: "suspend" })).resolves.toBeUndefined();
  });

  test("a CEO may act on another CEO", async () => {
    await expect(assertMayTouchCeo({}, { id: "u-ceo", actor: { user_id: "u-boss", is_ceo: true }, what: "suspend" })).resolves.toBeUndefined();
  });
});
