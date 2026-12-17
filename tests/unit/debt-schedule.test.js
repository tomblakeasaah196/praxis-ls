"use strict";
/**
 * Financing's repayment schedule (Transact restructure §7.4): computed from the
 * loan's terms and the principal repaid, never stored.
 */
const { buildSchedule } = require("../../src/modules/finance/debt/debt.rules");

const sum = (lines, k) => Math.round(lines.reduce((a, l) => a + l[k], 0) * 100) / 100;

describe("buildSchedule", () => {
  test("monthly instalments of one amount, interest first, the last taking the rounding", () => {
    const { lines, reason } = buildSchedule({ principal: 1200000, interestRate: 12, startedOn: "2026-01-31", dueOn: "2026-12-31", today: "2026-01-31" });
    expect(reason).toBeNull();
    expect(lines).toHaveLength(11);
    expect(lines[0]).toMatchObject({ no: 1, due_on: "2026-02-28", interest: 12000, payment: 115744.89 });
    expect(lines[1].due_on).toBe("2026-03-31");
    expect(new Set(lines.slice(0, -1).map((l) => l.payment))).toEqual(new Set([115744.89]));
    expect(sum(lines, "principal")).toBe(1200000);
    expect(lines.at(-1)).toMatchObject({ due_on: "2026-12-31", balance_after: 0 });
  });

  test("without a rate, equal parts of the principal", () => {
    const { lines } = buildSchedule({ principal: 300000, startedOn: "2026-01-15", dueOn: "2026-04-15", today: "2026-01-01" });
    expect(lines.map((l) => [l.due_on, l.principal, l.interest])).toEqual([
      ["2026-02-15", 100000, 0], ["2026-03-15", 100000, 0], ["2026-04-15", 100000, 0],
    ]);
  });

  test("what is repaid is PAID, what is past is OVERDUE, the rest is DUE", () => {
    const { lines } = buildSchedule({ principal: 300000, startedOn: "2026-01-15", dueOn: "2026-04-15", repaidPrincipal: 100000, today: "2026-03-20" });
    expect(lines.map((l) => l.status)).toEqual(["PAID", "OVERDUE", "DUE"]);
  });

  test("no term, no schedule, and it says why", () => {
    expect(buildSchedule({ principal: 1000, startedOn: null, dueOn: "2026-04-15" })).toEqual({ lines: [], reason: "NO_TERM" });
    expect(buildSchedule({ principal: 1000, startedOn: "2026-04-15", dueOn: "2026-01-15" })).toEqual({ lines: [], reason: "NO_TERM" });
    expect(buildSchedule({ principal: 0, startedOn: "2026-01-15", dueOn: "2026-04-15" })).toEqual({ lines: [], reason: "NO_PRINCIPAL" });
  });
});
