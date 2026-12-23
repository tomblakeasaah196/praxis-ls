"use strict";
/**
 * No address in the sample data can belong to anybody (23/12/2026).
 *
 * The TEST company was seeded with leads and candidates at sabc.cm, nestle.cm
 * and example.cm: domains a company owns or somebody could buy. They show on
 * screen in every training video. The names reserved for examples (RFC 2606)
 * can never be registered, so they are the only ones allowed here.
 */
const fs = require("node:fs");
const path = require("node:path");

const sql = fs.readFileSync(path.join(__dirname, "../../scripts/tenant/seed-sandbox.sql"), "utf8");

describe("the sandbox seed's email addresses", () => {
  const addresses = sql.match(/[a-z0-9._-]*@[a-z0-9-]+(?:\.[a-z0-9-]+)+/gi) || [];

  it("are found at all", () => {
    expect(addresses.length).toBeGreaterThan(10);
  });

  it("all end in a name nobody can register", () => {
    expect(addresses.filter((a) => !/\.(example|invalid|test)$|@example\.(com|net|org)$/i.test(a))).toEqual([]);
  });
});
