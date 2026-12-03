"use strict";

/**
 * The console's staff-user and tenant-admin forms accept exactly the passwords
 * the platform API accepts.
 *
 * The policy moved to 8 characters on 3 Dec 2026 (#672), but the platform
 * validator kept a literal 12, so New User accepted an 8-character password
 * and the API refused it: "VALIDATION_ERROR: password" in Faults, twice that
 * evening, while the owner was adding a colleague.
 */

const fs = require("fs");
const path = require("path");
const { schemas } = require("../../src/modules/platform/platform.validator");
const { MIN_LENGTH } = require("../../src/shared/security/password-policy");

const create = (password) =>
  schemas.userCreate.safeParse({ email: "new.person@example.com", password }).success;

test("the platform validator uses the policy's length", () => {
  expect(MIN_LENGTH).toBe(8);
  expect(create("Abcdef1!")).toBe(true); // exactly 8
  expect(create("Abcde1!")).toBe(false); // 7
});

test("and keeps every other rule", () => {
  expect(create("abcdefg1!")).toBe(false); // no uppercase
  expect(create("ABCDEFG1!")).toBe(false); // no lowercase
  expect(create("Abcdefgh!")).toBe(false); // no number
  expect(create("Abcdefgh1")).toBe(false); // no symbol
});

test("the console checks the same rule before sending", () => {
  const src = fs.readFileSync(path.join(__dirname, "../../platform-console/src/lib/password.ts"), "utf8");
  expect(src).toMatch(new RegExp(`PASSWORD_MIN = ${MIN_LENGTH};`));
  for (const re of ["/[a-z]/", "/[A-Z]/", "/[0-9]/", "/[^A-Za-z0-9]/"]) expect(src).toContain(re);
  for (const f of ["features/Users.tsx", "features/TenantDetail.tsx"]) {
    const form = fs.readFileSync(path.join(__dirname, "../../platform-console/src", f), "utf8");
    expect(form).not.toMatch(/password\.length < \d/);
    expect(form).toMatch(/passwordNeeds\(password\)/);
  }
});
