"use strict";
/**
 * A service that moves containers always has a place for their numbers.
 *
 * PER_BOX was first the default (12772), and a service could still be set back to
 * GROUPED, which hid the number boxes on every file of it. Since 16200 nothing
 * reads the setting. The levers, each pinned so a future edit to it is caught:
 *
 *   1. Migration 12772 — the upgrade path for existing tenants: every GROUPED
 *      service type becomes PER_BOX, and the column default flips so a service
 *      type created later captures box detail too.
 *   2. Seed 9092 — the fresh-provision path: it runs AFTER the schema
 *      migrations, so it has the last word on a new tenant and must itself seed
 *      PER_BOX, not GROUPED.
 *   3. Migration 16200 moves the last services off GROUPED, and no code on the
 *      server or the client reads the column: a setting that is read can hide
 *      the numbers again.
 *
 * The migration also has to satisfy the reversibility gate, so a DOWN block is
 * part of the contract.
 */
const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..", "..");
const MIGRATION = path.join(ROOT, "migrations", "tenant", "12772_containers_per_box_default.sql");
const SEED_FIELDS = path.join(ROOT, "migrations", "seeds", "9092_seed_service_type_fields.sql");

/** Every source file under `dir`, tests aside. */
const sources = (dir) =>
  fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap((e) => {
    const rel = path.posix.join(dir, e.name);
    if (e.isDirectory()) return e.name === "node_modules" ? [] : sources(rel);
    return /\.(js|ts|tsx)$/.test(e.name) && !/\.test\./.test(e.name) ? [rel] : [];
  });

describe("Container capture: the numbers are always asked for", () => {
  describe("Migration 16200", () => {
    const sql = fs.readFileSync(path.join(ROOT, "migrations", "tenant", "16200_container_numbers_always.sql"), "utf8");

    it("moves every service off GROUPED, whatever its key", () => {
      expect(sql).toMatch(/UPDATE\s+service_type\s+SET\s+container_detail_mode\s*=\s*'PER_BOX'\s+WHERE\s+container_detail_mode\s*=\s*'GROUPED';/i);
    });

    it("is read by nothing any more, on the server or the client", () => {
      const readers = [...sources("src"), ...sources("client/src")].filter((f) =>
        /container_detail_mode/.test(fs.readFileSync(path.join(ROOT, f), "utf8")));
      expect(readers).toEqual([]);
    });
  });

  describe("Migration 12772", () => {
    const sql = fs.readFileSync(MIGRATION, "utf8");

    it("flips every GROUPED service type to PER_BOX, key-independently", () => {
      expect(sql).toMatch(/UPDATE\s+service_type\s+SET\s+container_detail_mode\s*=\s*'PER_BOX'\s+WHERE\s+container_detail_mode\s*=\s*'GROUPED'/i);
      // The flip must NOT be scoped to a key list — that was 12769's gap.
      expect(sql).not.toMatch(/WHERE[\s\S]*\bkey\s+IN\b/i);
    });

    it("sets the column default to PER_BOX for future service types", () => {
      expect(sql).toMatch(/ALTER\s+TABLE\s+service_type\s+ALTER\s+COLUMN\s+container_detail_mode\s+SET\s+DEFAULT\s+'PER_BOX'/i);
    });

    it("declares a DOWN block (reversibility gate)", () => {
      expect(sql).toContain("-- DOWN");
    });
  });

  describe("Seed 9092", () => {
    const sql = fs.readFileSync(SEED_FIELDS, "utf8");

    it("seeds equipment capture at PER_BOX so fresh tenants match the default", () => {
      expect(sql).toContain("container_detail_mode = 'PER_BOX'");
      // The GROUPED literal must be gone from the equipment-capture UPDATE — its
      // only remaining mention is the DOWN's off-switch reset.
      expect(sql).not.toMatch(/SET\s+captures_containers\s*=\s*true,\s*container_detail_mode\s*=\s*'GROUPED'/);
    });
  });
});
