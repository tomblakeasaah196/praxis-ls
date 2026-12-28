"use strict";
/**
 * The repayment table a loan follows (finance/debt/debt.table): ours, worked out
 * from its terms, until the bank's own is entered, and where each line stands.
 */
const { loan: rules, financing } = require("@praxis/shared");
const tables = require("../../src/modules/finance/debt/debt.table");

/** A loan in francs, which have no cents (E2E-83). */
const terms = (over) => ({
  principal: 300000, interest_method: over.interest_rate ? "SIMPLE" : "NONE", rate_period: "YEAR", day_basis: "MONTH", plan: "EQUAL", payment_every: "MONTH",
  facility: "TERM_LOAN", direction: "BORROWED", principal_paid: 0, interest_paid: 0, status: "ACTIVE", ...over,
});
const table = (over, bank = null) => tables.rowsFor(terms(over), bank, 0);
const read = (over, { today, rows = table(over) }) => tables.standing(rows, { loan: terms(over), today });

const sum = (lines, k) => Math.round(lines.reduce((a, l) => a + l[k], 0) * 100) / 100;
const SHORT = { started_on: "2026-01-15", due_on: "2026-04-15" };

describe("the repayment table", () => {
  test("monthly instalments of one amount, interest first, the last taking the rounding", () => {
    const loan = { principal: 1200000, interest_rate: 12, started_on: "2026-01-31", due_on: "2026-12-31" };
    const lines = read(loan, { today: "2026-01-31" });
    expect(lines).toHaveLength(11);
    expect(lines[0]).toMatchObject({ no: 1, due_on: "2026-02-28", interest: 12000, payment: 115745 }); // 115,744.89
    expect(lines[1].due_on).toBe("2026-03-31");
    expect(new Set(lines.slice(0, -1).map((l) => l.payment))).toEqual(new Set([115745]));
    expect(sum(lines, "principal")).toBe(1200000);
    expect(lines.flatMap((l) => [l.principal, l.interest, l.payment]).every(Number.isInteger)).toBe(true);
    expect(lines.at(-1).due_on).toBe("2026-12-31");
  });

  test("without a rate, equal parts of the principal", () => {
    expect(table(SHORT).map((l) => [l.due_on, l.principal, l.interest])).toEqual([
      ["2026-02-15", 100000, 0], ["2026-03-15", 100000, 0], ["2026-04-15", 100000, 0],
    ]);
  });

  test("what is repaid is PAID, what is past is LATE, the rest is DUE", () => {
    const lines = read({ ...SHORT, principal_paid: 100000 }, { today: "2026-03-20" });
    expect(lines.map((l) => l.status)).toEqual(["PAID", "LATE", "DUE"]);
    expect(tables.nextOf(lines).no).toBe(2);
  });

  test("a line part of which is repaid is not paid, and one due today is not late", () => {
    expect(read({ ...SHORT, principal_paid: 199999 }, { today: "2026-03-15" }).map((l) => l.status)).toEqual(["PAID", "DUE", "DUE"]);
  });

  test("a line a payment request asks for says so, until that request is rejected", () => {
    const rows = table(SHORT).map((l, k) => ({ ...l, cash_request_id: k ? null : "r1", request_status: "SUBMITTED" }));
    expect(read(SHORT, { today: "2026-03-01", rows })[0].status).toBe("ASKED");
    expect(read(SHORT, { today: "2026-03-01", rows: rows.map((l) => ({ ...l, request_status: "REJECTED" })) })[0].status).toBe("LATE");
  });

  test("a repayment that names its line pays it, and a loan that is closed has nothing left", () => {
    const rows = table(SHORT).map((l, k) => ({ ...l, ...(k === 1 ? { debt_repayment_id: "p1", paid_here: l.principal + l.interest, principal_here: l.principal } : {}) }));
    expect(read(SHORT, { today: "2026-02-01", rows }).map((l) => l.status)).toEqual(["DUE", "PAID", "DUE"]);
    expect(new Set(read({ ...SHORT, status: "SETTLED" }, { today: "2027-01-01" }).map((l) => l.status))).toEqual(new Set(["PAID"]));
  });

  test("a line paid in part says what is left, and one whose interest was less than forecast is paid", () => {
    const paid = (over) => read(SHORT, { today: "2026-02-01", rows: table(SHORT).map((l, k) => ({ ...l, ...(k ? {} : { debt_repayment_id: "p1", ...over }) })) })[0];
    const [first] = table(SHORT);
    const whole = first.principal + first.interest;
    expect(paid({ paid_here: 100, principal_here: 0 })).toMatchObject({ status: "DUE", paid: 100, left: whole - 100 });
    expect(paid({ paid_here: first.principal, principal_here: first.principal })).toMatchObject({ status: "PAID", left: 0 });
  });

  test("the bank's own lines win, each keeping what ours gives", () => {
    const loan = { ...SHORT, interest_rate: 12 };
    const bank = table(loan).map((l) => ({ due_on: l.due_on, principal: l.principal, interest: l.interest + 50, fees: 500 }));
    const lines = read(loan, { today: "2026-01-15", rows: table(loan, bank) });
    expect(lines[0]).toMatchObject({ interest: 3050, our_interest: 3000, fees: 500, payment: lines[0].principal + 3550 });
  });

  test("no term, no table, and it says why", () => {
    const why = (over) => {
      expect(table(over)).toEqual([]);
      return rules.schedule(financing.termsOf(terms(over)), { decimals: 0 }).reason;
    };
    expect(why({ principal: 1000, started_on: null, due_on: "2026-04-15" })).toBe("NO_TERM");
    expect(why({ principal: 1000, started_on: "2026-04-15", due_on: "2026-01-15" })).toBe("NO_TERM");
    expect(why({ ...SHORT, principal: 0 })).toBe("NO_PRINCIPAL");
  });
});
