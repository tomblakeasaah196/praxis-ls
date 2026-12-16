"use strict";
// Found filming Control (16/12/2026): Run Checks rechecks only the clients and
// suppliers still on the books, so an archived or deleted party's flags never
// closed, and a deleted one's card was titled by its raw reference.

const repo = require("../../src/modules/vault/compliance_flag/compliance_flag.repo");

test("closes the open flags of a party archived or gone, and says how many", async () => {
  const calls = [];
  const client = { query: async (sql, params) => { calls.push({ sql, params }); return { rowCount: 3, rows: [] }; } };
  expect(await repo.closeGoneParties(client)).toBe(3);
  const { sql } = calls[0];
  expect(sql).toMatch(/UPDATE compliance_flag f SET resolved_at = now\(\)/);
  expect(sql).toContain("f.resolved_at IS NULL");
  for (const [prefix, table, pk] of [["client", "client_master", "client_id"], ["supplier", "supplier_master", "supplier_id"]]) {
    expect(sql).toContain(`f.entity_ref LIKE '${prefix}:%' AND NOT EXISTS`);
    expect(sql).toContain(`FROM ${table}`);
    expect(sql).toContain(`'${prefix}:' || `);
    expect(sql).toContain(pk);
  }
  expect(sql.match(/registration_status IS DISTINCT FROM 'ARCHIVED'/g)).toHaveLength(2);
});
