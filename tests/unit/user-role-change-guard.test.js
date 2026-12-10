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
}));
const repo = require("../../src/modules/security/app_user/app_user.repo");
const { assertMayChangeRoles } = require("../../src/modules/security/app_user/app_user.service");

const ADMIN = { user_id: "u-admin", is_ceo: false };
const held = { "u-admin": ["r-admin", "r-fin"], "u-ceo": ["r-ceo"], "u-marie": ["r-fin"] };
const codes = { "u-ceo": ["CEO"], "u-marie": ["FINANCE"], "u-admin": ["SUPER_ADMIN", "FINANCE"] };

beforeEach(() => {
  repo.roleIds.mockImplementation(async (_c, id) => held[id] || []);
  repo.roleCodes.mockImplementation(async (_c, id) => codes[id] || []);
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
});
