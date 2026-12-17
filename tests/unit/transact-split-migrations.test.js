"use strict";

/**
 * Finance splits into Billing, Payments, Accounting and Treasury
 * (doc/TRANSACT_RESTRUCTURE_ENGINEERING_GUIDE.md §3.2): platform 0148 moves
 * MOD-61 to Transact and catalogues MOD-82 and MOD-83; tenant 15520 and seed
 * 9099993 give their first grants. Pinned here so a later edit cannot widen
 * Transfers or drop the copy that keeps reconcilers able to reconcile.
 */

const fs = require("fs");
const path = require("path");

const read = (rel) => fs.readFileSync(path.join(__dirname, "..", "..", rel), "utf8");
const up = (rel) => read(rel).split("-- VERIFY")[0].split("-- DOWN")[0];

describe("platform 0148", () => {
  const sql = up("migrations/platform/0148_transact_split.sql");

  it("moves MOD-61 to Transact, rerunnably", () => {
    expect(sql).toMatch(/SET group_key = 'transact'\s+WHERE module_key = 'MOD-61'\s+AND group_key IS DISTINCT FROM 'transact'/);
  });

  it("catalogues MOD-82 and MOD-83 under Transact, named as the permissions list names them", () => {
    const { moduleText } = require("../../packages/shared/data/modules");
    expect(sql).toMatch(/\('MOD-82', 'transact', 'Treasury: Transfers'/);
    expect(sql).toMatch(/\('MOD-83', 'transact', 'Treasury: Reconciliation'/);
    expect(sql).toMatch(/ON CONFLICT \(module_key\) DO UPDATE/);
    expect(moduleText("MOD-82").name).toBe("Treasury: Transfers");
    expect(moduleText("MOD-83").name).toBe("Treasury: Reconciliation");
  });

  it("says how to undo it", () => {
    expect(read("migrations/platform/0148_transact_split.sql")).toMatch(/-- DOWN[\s\S]*SET group_key = 'engage' WHERE module_key = 'MOD-61'/);
  });
});

describe.each([
  "migrations/tenant/15520_treasury_split_permissions.sql",
  "migrations/seeds/9099993_seed_treasury_split_permissions.sql",
])("%s", (rel) => {
  const sql = up(rel);

  it("copies every MOD-09 row to MOD-83 with the same flags", () => {
    expect(sql).toMatch(
      /SELECT p\.role_id, 'MOD-83', p\.can_create, p\.can_read, p\.can_update, p\.can_delete, p\.can_approve\s+FROM permission p\s+WHERE p\.module_key = 'MOD-09'/,
    );
  });

  it("gives MOD-82 read and approve to MOD-49 approvers only", () => {
    expect(sql).toMatch(
      /'MOD-82', false, true, false, false, true\s+FROM permission p\s+WHERE p\.module_key = 'MOD-49'\s+AND p\.can_approve/,
    );
  });

  it("never widens a row a tenant has set", () => {
    expect(sql.match(/ON CONFLICT \(role_id, module_key\) DO NOTHING/g)).toHaveLength(2);
    expect(read(rel)).toMatch(/-- DOWN[\s\S]*DELETE FROM permission WHERE module_key IN \('MOD-82','MOD-83'\)/);
  });
});
