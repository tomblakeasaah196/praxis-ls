"use strict";

/**
 * The permission matrix can save a tick on EVERY module the registry seeds.
 *
 * `PUT /permissions/grant` accepted `MOD-<digits>` only, while the registry
 * also seeds lettered keys (MOD-00A and MOD-00B are the dashboards). So every
 * tick on those rows was refused with VALIDATION_ERROR: module_key and the box
 * snapped back: four refused saves in the Faults screen on 2 Dec 2026.
 *
 * The keys are read from the migrations rather than listed here, so a module
 * seeded later in a new shape fails this test instead of the matrix.
 */

const fs = require("fs");
const path = require("path");
const { schemas } = require("../../src/modules/security/permission/permission.validator");

const ROLE = "0b7c4f1e-7b1a-4f59-9c1e-2c8f0b6f1a11";
const ok = (module_key) => schemas.grant.safeParse({ role_id: ROLE, module_key, can_read: true }).success;

function seededKeys() {
  const keys = new Set();
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith(".sql")) {
        // Comments may quote a key with prose after it; only real literals count.
        const sql = fs.readFileSync(p, "utf8").replace(/--.*$/gm, "");
        for (const m of sql.matchAll(/'(MOD-[A-Z0-9-]+)'/gi)) keys.add(m[1]);
      }
    }
  };
  walk(path.join(__dirname, "../../migrations"));
  return [...keys];
}

test("every module key the migrations seed is accepted", () => {
  const keys = seededKeys();
  expect(keys.length).toBeGreaterThan(50);
  expect(keys).toEqual(expect.arrayContaining(["MOD-00A", "MOD-05B", "MOD-64C", "MOD-20-INTAKE"]));
  expect(keys.filter((k) => !ok(k))).toEqual([]);
});

test("anything that is not a module key is still refused", () => {
  for (const bad of ["comms", "MOD-", "MOD-ABC", "MOD-12345", "MOD-1; DROP", "MOD-12-", "XMOD-12"]) {
    expect(ok(bad)).toBe(false);
  }
});
