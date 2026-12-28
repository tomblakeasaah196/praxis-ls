"use strict";

/**
 * `cost_entry` net-of-reversals read rule (MOD-76 PR 2 follow-up).
 *
 * A cost taken back is a cost_entry with a POSITIVE amount: a line settled
 * lower (`reconciliation_reversal`), a supplier bill reversed
 * (`procurement_reversal`), a loan's interest taken back (`financing_reversal`). Every "net actual spend" read must SUBTRACT those
 * rows, or a file whose actual was corrected from 100k to 80k reports 120k.
 * `netAmountSql` is the one definition; these tests pin it and pin that two
 * representative consumers use the signed form.
 */

const { netAmountSql, signedAmountSql, REVERSAL_CATEGORY, BILL_REVERSAL_CATEGORY, FINANCING_REVERSAL_CATEGORY } = require("../../src/shared/finance/cost-entry-sql");

const SIGNED = (p) =>
  new RegExp(`WHEN ${p}category IN \\('${REVERSAL_CATEGORY}', '${BILL_REVERSAL_CATEGORY}', '${FINANCING_REVERSAL_CATEGORY}'\\) THEN -${p}amount ELSE ${p}amount END`);

function sqlCapturingClient(rows = []) {
  const seen = [];
  return { seen, async query(sql) { seen.push(sql); return { rows }; } };
}

describe("netAmountSql", () => {
  test("aliased form subtracts the reversal category", () => {
    expect(netAmountSql("ce")).toMatch(SIGNED("ce\\."));
    expect(netAmountSql("ce")).toMatch(/^SUM\(/);
  });
  test("bare form (no alias) subtracts the reversal category", () => {
    expect(netAmountSql()).toMatch(SIGNED(""));
    expect(netAmountSql("")).toMatch(SIGNED(""));
  });
  test("one row is signed the same way, outside a sum", () => {
    expect(signedAmountSql("ce")).toMatch(SIGNED("ce\\."));
    expect(signedAmountSql("ce")).not.toMatch(/SUM/);
  });
  test("the categories are the strings settle() and the reversed bill stamp", () => {
    expect(REVERSAL_CATEGORY).toBe("reconciliation_reversal");
    expect(BILL_REVERSAL_CATEGORY).toBe("procurement_reversal");
    expect(FINANCING_REVERSAL_CATEGORY).toBe("financing_reversal");
  });
});

describe("consumers read cost_entry NET of reversals", () => {
  test("cost_tracking.actualTotal subtracts reversals", async () => {
    const repo = require("../../src/modules/costing/cost_tracking/cost_tracking.repo");
    const c = sqlCapturingClient([{ total: 0 }]);
    await repo.actualTotal(c, "00000000-0000-4000-8000-000000000001");
    expect(c.seen.join("\n")).toMatch(SIGNED(""));
  });

  test("report.dossierMarginPortfolio subtracts reversals", async () => {
    const repo = require("../../src/modules/vault/report/report.repo");
    const c = sqlCapturingClient([]);
    await repo.dossierMarginPortfolio(c, {});
    expect(c.seen.join("\n")).toMatch(SIGNED(""));
  });
});
