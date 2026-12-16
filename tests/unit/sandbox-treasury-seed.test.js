"use strict";
/**
 * The TEST company's treasury accounts (audit 15/12/2026, G-01).
 *
 * The sandbox seed made its three accounts with no category, the cash box on 571 and the wallet on 5381.
 * Both codes are headings in the chart (not postable), so no entry could ever reach them; and an account
 * with no category reads "(0)" under every chip, shows "—" for its category and is asked by Readiness for a
 * category that cannot be set once the account exists. Every new company's TEST data started that way.
 */
const fs = require("node:fs");
const path = require("node:path");

const sql = fs.readFileSync(path.join(__dirname, "../../scripts/tenant/seed-sandbox.sql"), "utf8");
const inserts = sql.match(/INSERT INTO treasury_account \([^)]*\)\s*VALUES \([^;]*?RETURNING/g) || [];

describe("the sandbox seed's treasury accounts", () => {
  it("makes three accounts", () => {
    expect(inserts).toHaveLength(3);
  });

  it("puts every account in a category", () => {
    for (const ins of inserts) {
      expect(ins).toMatch(/\(entity_id,kind,category_id,/);
      expect(ins).toMatch(/SELECT treasury_category_id FROM treasury_category WHERE code='(BANK|CASH|MTN_MOMO)'/);
    }
  });

  it("never posts to a heading of the chart", () => {
    for (const ins of inserts) {
      expect(ins).not.toMatch(/'571'|'5381'/);
    }
    // The leaves it uses for cash and Mobile Money are made postable before the accounts point at them.
    const leaves = sql.slice(0, sql.indexOf(inserts[0]));
    expect(leaves).toMatch(/\('571101','571',[^)]*true,false,v_ent1/);
    expect(leaves).toMatch(/\('538110','5381',[^)]*true,false,v_ent1/);
  });
});
