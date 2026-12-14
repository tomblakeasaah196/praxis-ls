"use strict";
/**
 * The Clients and Suppliers lists page from the server (audit X-01), in a
 * stable order (X-02), without merged duplicates (A-06).
 */
const partyList = require("../../src/modules/master/_shared/party-list");
const clientRepo = require("../../src/modules/master/client_master/client_master.repo");
const supplierRepo = require("../../src/modules/master/supplier_master/supplier_master.repo");

function fakeClient(rows = []) {
  const calls = [];
  return { calls, async query(text, params) { calls.push({ text, params }); return { rows }; } };
}
const flat = (t) => t.replace(/\s+/g, " ").trim();

describe("party list", () => {
  it("searches the whole register over every name, the reference, NIU, RCCM and email", async () => {
    const c = fakeClient();
    await clientRepo.listPaged(c, { q: "probe", limit: 25, offset: 50 });
    const sql = flat(c.calls[0].text);
    for (const col of ["name", "legal_name", "trading_name", "ref", "niu", "rccm", "email"]) {
      expect(sql).toContain(`${col} ILIKE $1`);
    }
    expect(c.calls[0].params).toEqual(["%probe%", 25, 50]);
  });

  it("orders by name then id, so records created together keep their place", async () => {
    const c = fakeClient();
    await supplierRepo.list(c, {});
    expect(flat(c.calls[0].text)).toMatch(/ORDER BY lower\(name\) ASC, supplier_id ASC/);
  });

  it("leaves merged duplicates out unless asked", async () => {
    const c = fakeClient();
    await clientRepo.list(c, {});
    expect(c.calls[0].text).toMatch(/merged_into_id IS NULL/);
    await clientRepo.list(c, { include_merged: "true" });
    expect(c.calls[1].text).not.toMatch(/merged_into_id IS NULL/);
  });

  it("reports the true total beside the page", async () => {
    const c = fakeClient([{ client_id: "a", name: "A", _total: "120" }]);
    const out = await clientRepo.listPaged(c, { limit: 50 });
    expect(out).toEqual({ rows: [{ client_id: "a", name: "A" }], total: 120 });
  });

  it("a % or _ typed in the box is a character, not a wildcard", () => {
    expect(partyList.likeOf("50%_off")).toBe("%50\\%\\_off%");
  });
});
