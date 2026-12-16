"use strict";

/**
 * Filming Control, 16/12/2026: a draft client discarded from Master Data left
 * its open compliance flags behind. Compliance Flags then listed them under a
 * bare "client:<uuid>", with Upload buttons for a party that no longer existed,
 * until somebody pressed Run Checks. A discard now closes the party's open
 * flags in the same transaction, before the row goes.
 */
const clientDiscard = require("../../src/modules/master/client_master/client_master.discard.repo");
const supplierDiscard = require("../../src/modules/master/supplier_master/supplier_master.discard.repo");

function fakeClient(table) {
  const calls = [];
  return {
    calls,
    async query(sql, args) {
      calls.push({ sql: String(sql), args });
      if (new RegExp(`DELETE FROM ${table}`).test(sql)) return { rowCount: 1, rows: [] };
      return { rows: [], rowCount: 0 };
    },
  };
}

function flagClose(calls) {
  return calls.findIndex((q) => /UPDATE compliance_flag SET resolved_at = now\(\)/.test(q.sql) && /resolved_at IS NULL/.test(q.sql));
}

describe("discarding a draft party closes its open compliance flags", () => {
  it("a client: its own flags, before the client row is deleted", async () => {
    const c = fakeClient("client_master");
    expect(await clientDiscard.removeAll(c, "c-1", [])).toBe(1);
    const at = flagClose(c.calls);
    expect(at).toBeGreaterThanOrEqual(0);
    expect(c.calls[at].sql).toMatch(/entity_ref = 'client:' \|\| \$1::text/);
    expect(c.calls[at].args).toEqual(["c-1"]);
    expect(at).toBeLessThan(c.calls.findIndex((q) => /DELETE FROM client_master/.test(q.sql)));
  });

  it("a supplier: the same", async () => {
    const c = fakeClient("supplier_master");
    expect(await supplierDiscard.removeAll(c, "s-1")).toBe(1);
    const at = flagClose(c.calls);
    expect(at).toBeGreaterThanOrEqual(0);
    expect(c.calls[at].sql).toMatch(/entity_ref = 'supplier:' \|\| \$1::text/);
    expect(c.calls[at].args).toEqual(["s-1"]);
  });
});
