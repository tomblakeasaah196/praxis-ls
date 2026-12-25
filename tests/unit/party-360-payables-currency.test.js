/**
 * P-03 (parties audit, 14/12/2026): a supplier's payables summed a USD bill as
 * if it were XAF. The aging drill now sums each bill × its own fx_rate (the
 * base currency) and keeps the bill's own currency and amount beside it. The one
 * definition of a bill's francs is `billFrancsSql` (E2E-95).
 */
const { agingDetail } = require("../../src/modules/master/party-360.service");
const { supplierOwedSql, billFrancsSql } = require("../../src/shared/finance/invoice-owed.sql");

function fakeClient(rows) {
  const seen = [];
  return {
    seen,
    async query(sql) {
      seen.push(sql);
      return { rows };
    },
  };
}

describe("supplier payables in the base currency (P-03)", () => {
  it("converts each bill with its fx_rate and keeps its own currency", async () => {
    // The SQL returns amount already converted; amount_doc is the bill's own.
    const c = fakeClient([
      { id: "a", doc_number: "BILL-1", due_on: "2026-12-30", amount: "655957", currency: "EUR", amount_doc: "1000" },
      { id: "b", doc_number: "BILL-2", due_on: "2026-12-30", amount: "50000", currency: "XAF", amount_doc: "50000" },
    ]);
    const out = await agingDetail(c, { kind: "supplier", partyId: "s1", bucket: "current", asOf: "2026-12-15" });
    expect(c.seen[0]).toContain(`${billFrancsSql(supplierOwedSql("si"))} AS amount,`);
    expect(billFrancsSql("si.amount_ttc")).toMatch(/ROUND\(si\.amount_ttc \* si\.fx_rate, /);
    expect(out.total).toBe(705957);
    expect(out.invoices.find((i) => i.id === "a")).toMatchObject({ amount: 655957, currency: "EUR", amount_doc: 1000 });
  });

  it("sums the KPIs in the base currency too", () => {
    const src = require("fs").readFileSync(require.resolve("../../src/modules/master/party-360.service"), "utf8");
    const kpis = src.slice(src.indexOf("async function supplierKpis"), src.indexOf("/** GET /clients/:id/360 */"));
    const sums = kpis.match(/SUM\([^\n]*/g);
    expect(sums).toHaveLength(3);
    for (const sum of sums) expect(sum).toMatch(/fx_rate|billFrancsSql/);
  });
});
