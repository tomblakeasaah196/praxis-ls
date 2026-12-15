/**
 * P-03 (parties audit, 14/12/2026): a supplier's payables summed a USD bill as
 * if it were XAF. The aging drill now sums each bill × its own fx_rate (the
 * base currency) and keeps the bill's own currency and amount beside it.
 */
const { agingDetail } = require("../../src/modules/master/party-360.service");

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
    expect(c.seen[0]).toMatch(/amount_ttc \* fx_rate AS amount/);
    expect(out.total).toBe(705957);
    expect(out.invoices.find((i) => i.id === "a")).toMatchObject({ amount: 655957, currency: "EUR", amount_doc: 1000 });
  });

  it("sums the KPIs in the base currency too", () => {
    const src = require("fs").readFileSync(require.resolve("../../src/modules/master/party-360.service"), "utf8");
    const kpis = src.slice(src.indexOf("async function supplierKpis"), src.indexOf("/** GET /clients/:id/360 */"));
    expect(kpis).not.toMatch(/SUM\(amount_ttc\)/);
    expect(kpis.match(/SUM\(amount_ttc \* fx_rate\)/g)).toHaveLength(3);
  });
});
