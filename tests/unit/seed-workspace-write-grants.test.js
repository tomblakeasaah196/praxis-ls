"use strict";
/**
 * 90993: a tenant created after 13820 got My Workspace read-only, because its
 * roles are made by a seed (9020) that runs after every migration. The repair
 * is a seed, and it only works if it runs after the roles (9020) and the
 * read-only default (9022). Pin that order, and that it touches only the
 * untouched default row.
 */
const fs = require("node:fs");
const path = require("node:path");
const { files } = require("../../src/services/platform/migrator");

describe("90993 My Workspace write grants", () => {
  const names = files.tenantSeeds().map((f) => path.basename(f));
  const at = (prefix) => names.findIndex((n) => n.startsWith(prefix));

  test("runs after the roles and the read-only default", () => {
    expect(at("90993_")).toBeGreaterThan(at("9020_"));
    expect(at("90993_")).toBeGreaterThan(at("9022_"));
  });

  test("changes only a MOD-00A row still at the read-only default", () => {
    const sql = fs.readFileSync(path.join(__dirname, "../../migrations/seeds/90993_seed_workspace_write_grants.sql"), "utf8");
    const body = sql.split("-- DOWN")[0];
    expect(body).toMatch(/module_key = 'MOD-00A'/);
    for (const col of ["can_create", "can_update", "can_delete", "can_approve"]) {
      expect(body).toContain(`AND NOT p.${col}`);
    }
    expect(body).toMatch(/can_delete = \(r\.code IN \('SUPER_ADMIN', 'CEO'\)\)/);
  });
});
