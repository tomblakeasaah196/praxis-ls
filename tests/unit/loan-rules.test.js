"use strict";
/**
 * The arithmetic of a loan (packages/shared/rules/loan.js), which the screen and
 * the API both use. Every expected figure here was worked out apart from the
 * code: by hand, or from the formula in the comment beside it.
 */
const { loan } = require("@praxis/shared");

const FRANCS = { decimals: 0 };
const EUROS = { decimals: 2 };
const base = {
  principal: 1200000, rate: 12, rate_period: "YEAR", interest_method: "SIMPLE", day_basis: "MONTH",
  plan: "EQUAL", every: "MONTH", start: "2026-01-31", end: "2026-12-31",
};
const plan = (over = {}, o = FRANCS) => loan.schedule({ ...base, ...over }, o);
const sum = (rows, k) => Math.round(rows.reduce((a, r) => a + r[k], 0) * 100) / 100;

describe("one month's interest", () => {
  test("simple: 2 % a month of 2 000 000 owed is 40 000, whatever interest is unpaid", () => {
    expect(loan.monthInterest({ method: "SIMPLE", rate: 2, principal: 2000000, unpaid: 80000, ...FRANCS })).toBe(40000);
  });
  test("compound: 1.5 % a month of 300 000 and 4 500 unpaid is 4 568", () => {
    expect(loan.monthInterest({ method: "COMPOUND", rate: 1.5, principal: 300000, unpaid: 4500, ...FRANCS })).toBe(4568); // 4,567.5
  });
  test("nothing owed, no rate or no interest agreed: nothing", () => {
    expect(loan.monthInterest({ method: "SIMPLE", rate: 2, principal: 0, ...FRANCS })).toBe(0);
    expect(loan.monthInterest({ method: "SIMPLE", rate: 0, principal: 1000, ...FRANCS })).toBe(0);
    expect(loan.monthInterest({ method: "NONE", rate: 2, principal: 1000000, ...FRANCS })).toBe(0);
  });
  test("a currency with cents keeps them", () => {
    expect(loan.monthInterest({ method: "SIMPLE", rate: 1.25, principal: 1234.56, ...EUROS })).toBe(15.43); // 15.432
  });
  test("a yearly rate is a twelfth of it a month, and back", () => {
    expect(loan.monthlyRate(12, "YEAR")).toBe(1);
    expect(loan.monthlyRate(2, "MONTH")).toBe(2);
    expect(loan.yearlyRate(2, "MONTH")).toBe(24);
  });
});

describe("a repayment pays the interest first", () => {
  test("100 000 with 80 000 of interest owed is 80 000 and 20 000", () => {
    expect(loan.splitRepayment(100000, 80000)).toEqual({ interest: 80000, principal: 20000 });
  });
  test("less than the interest owed is all interest; no interest owed is all principal", () => {
    expect(loan.splitRepayment(30000, 80000)).toEqual({ interest: 30000, principal: 0 });
    expect(loan.splitRepayment(50000, 0)).toEqual({ interest: 0, principal: 50000 });
  });
});

describe("the day a month later", () => {
  test.each([
    ["2026-01-31", 1, "2026-02-28"], ["2028-01-31", 1, "2028-02-29"], ["2026-01-31", 2, "2026-03-31"],
    ["2026-08-20", 1, "2026-09-20"], ["2026-09-15", 12, "2027-09-15"], ["2026-10-31", 4, "2027-02-28"],
  ])("%s and %i month(s) is %s", (start, k, expected) => {
    expect(loan.monthAfter(start, k)).toBe(expected);
  });
  test("a day is read as written, and a date that does not exist is not one", () => {
    expect(loan.dayOf("2026-02-30")).toBeNull();
    expect(loan.dayOf(null)).toBeNull();
    expect(loan.dayOf(new Date(2026, 1, 3))).toBe("2026-02-03");
  });
});

describe("the repayment table", () => {
  test("one equal amount a month: 10 000 000 at 12 % over a year is 888 488", () => {
    const t = plan({ principal: 10000000, start: "2026-01-15", end: "2027-01-15" });
    expect(t.lines).toHaveLength(12);
    expect(t.lines[0]).toMatchObject({ due_on: "2026-02-15", interest: 100000, principal: 788488, payment: 888488 });
    expect(new Set(t.lines.slice(0, 11).map((l) => l.payment))).toEqual(new Set([888488]));
    expect(t.principal).toBe(10000000);
    expect(t.lines.at(-1).balance_after).toBe(0);
    expect(t.total).toBe(t.principal + t.interest);
  });

  test("the same principal each time: the interest goes down by the same step", () => {
    const t = plan({ principal: 1200000, plan: "PRINCIPAL", start: "2026-01-15", end: "2027-01-15" });
    expect(t.lines.map((l) => l.principal)).toEqual(Array(12).fill(100000));
    expect(t.lines.map((l) => l.interest)).toEqual([12000, 11000, 10000, 9000, 8000, 7000, 6000, 5000, 4000, 3000, 2000, 1000]);
    expect(t.interest).toBe(78000);
  });

  test("interest only: the principal all at the end", () => {
    const t = plan({ plan: "INTEREST_ONLY", start: "2026-01-15", end: "2026-04-15" });
    expect(t.lines.map((l) => [l.principal, l.interest])).toEqual([[0, 12000], [0, 12000], [1200000, 12000]]);
  });

  test("everything at the end, simple and compound", () => {
    const one = { plan: "ONE_PAYMENT", principal: 1000000, rate: 2, rate_period: "MONTH", start: "2026-01-15", end: "2026-04-15" };
    expect(plan(one).lines).toEqual([expect.objectContaining({ due_on: "2026-04-15", principal: 1000000, interest: 60000, payment: 1060000 })]);
    expect(plan({ ...one, interest_method: "COMPOUND" }).interest).toBe(61208); // 1.02³ = 1.061208
  });

  test("by days, as a bank counts a short credit: 50 000 000 at 9 % for 90 days is 1 125 000", () => {
    const spot = { principal: 50000000, rate: 9, day_basis: "360", plan: "ONE_PAYMENT", start: "2026-03-01", end: "2026-05-30" };
    expect(loan.daysBetween("2026-03-01", "2026-05-30")).toBe(90);
    expect(plan(spot).interest).toBe(1125000);
    expect(plan({ ...spot, day_basis: "365" }).interest).toBe(1109589); // 50m × 9 % × 90 / 365
  });

  test("by days with one equal amount: every payment alike, the last within a few francs", () => {
    const t = plan({ principal: 10000000, day_basis: "360", start: "2026-01-15", end: "2027-01-15" });
    expect(t.lines[0].interest).toBe(103333); // 31 days
    expect(t.lines[1].interest).toBeLessThan(t.lines[0].interest); // 28 days
    expect(new Set(t.lines.slice(0, 11).map((l) => l.payment)).size).toBe(1);
    expect(Math.abs(t.lines[11].payment - t.lines[0].payment)).toBeLessThanOrEqual(12);
    expect(t.principal).toBe(10000000);
  });

  test("months without principal at the start, then equal amounts", () => {
    const t = plan({ principal: 1000000, grace_months: 3, start: "2026-01-15", end: "2026-07-15" });
    expect(t.lines.slice(0, 3).map((l) => [l.principal, l.interest])).toEqual([[0, 10000], [0, 10000], [0, 10000]]);
    expect(t.lines[3].payment).toBe(340022); // 1 000 000 over 3 months at 1 %
    expect(t.lines.at(-1).balance_after).toBe(0);
  });

  test("every three months: three months of interest each", () => {
    const t = plan({ principal: 1000000, every: "QUARTER", plan: "PRINCIPAL", start: "2026-01-15", end: "2027-01-15" });
    expect(t.lines.map((l) => [l.due_on, l.principal, l.interest])).toEqual([
      ["2026-04-15", 250000, 30000], ["2026-07-15", 250000, 22500], ["2026-10-15", 250000, 15000], ["2027-01-15", 250000, 7500],
    ]);
  });

  test("a first payment on another day pays the days before it too", () => {
    const t = plan({ principal: 3000000, plan: "PRINCIPAL", first_payment_on: "2026-02-15", start: "2026-01-31", end: "2026-04-15" });
    expect(t.lines.map((l) => l.due_on)).toEqual(["2026-02-15", "2026-03-15", "2026-04-15"]);
    expect(t.lines[0].interest).toBe(15000); // fifteen days of a month at 1 %
    expect(t.lines[1].interest).toBe(20000);
  });

  test("a lease: a larger first rent, and what is left to buy the thing at the end", () => {
    const t = plan({ principal: 12000000, down_payment: 2000000, residual: 120000, start: "2026-01-15", end: "2027-01-15" });
    expect(t.lines[0]).toMatchObject({ no: 1, due_on: "2026-01-15", principal: 2000000, interest: 0 });
    // (10 000 000 − 120 000 × 1.01⁻¹²) × 0.01 / (1 − 1.01⁻¹²) = 879 026.0
    expect(t.lines[1].payment).toBe(879026);
    expect(t.lines.at(-1).payment - t.lines[1].payment).toBeGreaterThanOrEqual(119990);
    expect(t.principal).toBe(12000000);
  });

  test("an insurance paid with each instalment is in the total to repay", () => {
    const t = plan({ instalment_fee: 5000 });
    expect(t.fees).toBe(5000 * t.lines.length);
    expect(t.total).toBe(t.principal + t.interest + t.fees);
  });

  test("no interest: equal parts, the last one takes what is left", () => {
    const t = plan({ principal: 100000, interest_method: "NONE", start: "2026-01-15", end: "2026-04-15" });
    expect(t.lines.map((l) => l.principal)).toEqual([33333, 33333, 33334]);
    expect(t.interest).toBe(0);
  });

  test("in euros, to the cent", () => {
    const t = plan({ principal: 1000, plan: "PRINCIPAL", start: "2026-01-15", end: "2026-04-15" }, EUROS);
    expect(t.lines.map((l) => l.principal)).toEqual([333.33, 333.33, 333.34]);
    expect(t.lines.map((l) => l.interest)).toEqual([10, 6.67, 3.33]);
  });

  test("no table, and it says why", () => {
    expect(plan({ principal: 0 }).reason).toBe("NO_PRINCIPAL");
    expect(plan({ end: null }).reason).toBe("NO_TERM");
    expect(plan({ end: "2025-01-01" }).reason).toBe("NO_TERM");
    expect(plan({ plan: "FREE" }).reason).toBe("FREE");
  });

  test("whatever the terms, it ends at zero and never goes below", () => {
    let seen = 0;
    for (const p of ["EQUAL", "PRINCIPAL", "INTEREST_ONLY", "ONE_PAYMENT"])
      for (const day_basis of loan.DAY_BASES)
        for (const interest_method of ["NONE", "SIMPLE", "COMPOUND"])
          for (const every of Object.keys(loan.EVERY))
            for (const extra of [{}, { grace_months: 4 }, { first_payment_on: "2026-02-10" }, { residual: 7777 }, { rate: 47 }]) {
              const t = plan({ plan: p, day_basis, interest_method, every, principal: 7654321, end: "2028-03-17", ...extra });
              expect(t.reason).toBeNull();
              expect(t.principal).toBe(7654321);
              expect(t.lines.at(-1).balance_after).toBe(0);
              expect(t.lines.every((l) => l.principal >= 0 && l.interest >= 0 && l.balance_after >= 0)).toBe(true);
              expect(t.lines.flatMap((l) => [l.principal, l.interest]).every(Number.isInteger)).toBe(true);
              const calendar = loan.interestCalendar({ ...base, day_basis, interest_method, start: base.start, ...extra }, t.lines, FRANCS);
              expect(sum(calendar, "amount")).toBe(t.interest);
              seen += 1;
            }
    expect(seen).toBe(720);
  });
});

describe("when each month's interest enters the books", () => {
  test("a quarter's interest is spread over its three months, to the franc", () => {
    const t = plan({ principal: 1000000, every: "QUARTER", plan: "INTEREST_ONLY", start: "2026-01-15", end: "2026-07-15" });
    const months = loan.interestCalendar({ ...base, start: "2026-01-15" }, t.lines, FRANCS);
    expect(months.map((m) => [m.on, m.amount, m.line])).toEqual([
      ["2026-02-15", 10000, 1], ["2026-03-15", 10000, 1], ["2026-04-15", 10000, 1],
      ["2026-05-15", 10000, 2], ["2026-06-15", 10000, 2], ["2026-07-15", 10000, 2],
    ]);
  });
  test("the bank's own figures are the ones that enter, not ours", () => {
    const bank = [{ no: 1, due_on: "2026-02-15", principal: 500000, interest: 10250 }, { no: 2, due_on: "2026-03-15", principal: 500000, interest: 4981 }];
    expect(loan.interestCalendar({ ...base, start: "2026-01-15" }, bank, FRANCS).map((m) => m.amount)).toEqual([10250, 4981]);
  });
});

describe("what several months cost in one payment", () => {
  const spot = { principal: 8000000, rate: 10, rate_period: "YEAR", interest_method: "SIMPLE", plan: "ONE_PAYMENT", start: "2026-10-05", end: "2027-01-05" };

  test("a bank rounds the payment once: three months at 10 % of 8 000 000 are 200 000", () => {
    const { lines } = loan.schedule({ ...spot, round_once: true }, { decimals: 0 });
    expect(lines.map((l) => l.interest)).toEqual([200000]);
    expect(loan.interestCalendar({ ...spot, round_once: true }, lines, { decimals: 0 }).map((m) => m.amount)).toEqual([66667, 66666, 66667]);
  });
  test("a private loan rounds each month, as each enters the books", () => {
    expect(loan.schedule(spot, { decimals: 0 }).interest).toBe(200001);
    expect(loan.interestDue(spot, { to: "2027-01-05", decimals: 0 }).map((m) => m.amount)).toEqual([66667, 66667, 66667]);
  });
});

describe("the interest borne on what was really owed", () => {
  const private2 = { principal: 2000000, rate: 2, rate_period: "MONTH", interest_method: "SIMPLE", day_basis: "MONTH", start: "2026-01-31" };
  const due = (terms, o) => loan.interestDue(terms, { decimals: 0, ...o }).map((r) => [r.on, r.amount]);

  test("month by month, only the months that are over", () => {
    expect(due(private2, { to: "2026-04-30" })).toEqual([["2026-02-28", 40000], ["2026-03-31", 40000], ["2026-04-30", 40000]]);
    expect(due(private2, { to: "2026-04-29" })).toHaveLength(2);
  });
  test("a repayment lowers the months after it; one made on the month's day has borne that month", () => {
    const repayments = [{ on: "2026-03-31", principal: 500000, interest: 80000 }];
    expect(due(private2, { to: "2026-04-30", repayments })).toEqual([["2026-02-28", 40000], ["2026-03-31", 40000], ["2026-04-30", 30000]]);
    expect(due(private2, { to: "2026-04-30", repayments: [{ ...repayments[0], on: "2026-03-30" }] })[1]).toEqual(["2026-03-31", 30000]);
  });
  test("compound: unpaid interest bears interest until it is paid", () => {
    const terms = { ...private2, principal: 300000, rate: 1.5, interest_method: "COMPOUND", start: "2026-01-10" };
    expect(due(terms, { to: "2026-04-10" }).map((r) => r[1])).toEqual([4500, 4568, 4636]);
    expect(due(terms, { to: "2026-04-10", repayments: [{ on: "2026-02-20", principal: 0, interest: 4500 }] }).map((r) => r[1])).toEqual([4500, 4500, 4568]);
  });
  test("it stops once everything is repaid", () => {
    expect(due(private2, { to: "2027-01-01", repayments: [{ on: "2026-02-28", principal: 2000000, interest: 40000 }] })).toEqual([["2026-02-28", 40000]]);
  });
  test("by days: each amount for the days it was owed, and the days since the last month", () => {
    const terms = { principal: 30000000, rate: 12, rate_period: "YEAR", interest_method: "SIMPLE", day_basis: "360", start: "2026-01-10" };
    const rows = loan.interestDue(terms, { decimals: 0, to: "2026-03-02", repayments: [{ on: "2026-01-25", principal: 10000000, interest: 0 }] });
    // 10 000 a day for 15 days, 6 666.67 a day for 16; then 20 days to 2 March.
    expect(rows).toEqual([{ on: "2026-02-10", amount: 256667 }, { on: "2026-03-02", amount: 133333, part: true }]);
  });
  test("a rate that changes counts from its day by days, from the next month by months", () => {
    const rates = [{ from_on: "2026-02-10", rate: 3 }];
    expect(due(private2, { to: "2026-03-31", rates })).toEqual([["2026-02-28", 40000], ["2026-03-31", 60000]]);
    const daily = { principal: 36000000, rate: 10, rate_period: "YEAR", interest_method: "SIMPLE", day_basis: "360", start: "2026-02-01" };
    expect(due(daily, { to: "2026-03-01", rates: [{ from_on: "2026-02-15", rate: 20 }] })).toEqual([["2026-03-01", 420000]]); // 14 × 10 000 + 14 × 20 000
  });
  test("no interest agreed: none", () => {
    expect(due({ ...private2, interest_method: "NONE" }, { to: "2026-12-31" })).toEqual([]);
  });
});

describe("a stretch of time", () => {
  test("compound adds each month to what the next one bears", () => {
    const months = loan.accrue({ ...base, rate: 1.5, rate_period: "MONTH", interest_method: "COMPOUND" }, { principal: 300000, from: "2026-01-10", to: "2026-04-10", ...FRANCS });
    expect(months).toEqual([{ on: "2026-02-10", amount: 4500 }, { on: "2026-03-10", amount: 4568 }, { on: "2026-04-10", amount: 4636 }]);
  });
  test("by days, the months add up to what all the days cost at once", () => {
    const months = loan.accrue({ ...base, rate: 9, day_basis: "360" }, { principal: 33333333, from: "2026-01-10", to: "2026-04-10", ...FRANCS });
    expect(sum(months, "amount")).toBe(750000); // 33 333 333 × 9 % × 90 / 360
  });
});

describe("fees and the true cost", () => {
  test("a percentage of the loan, never less than its minimum", () => {
    expect(loan.feeAmount({ basis: "LOAN", percent: 1, minimum: 25000 }, { principal: 50000000, ...FRANCS })).toBe(500000);
    expect(loan.feeAmount({ basis: "LOAN", percent: 1, minimum: 25000 }, { principal: 1000000, ...FRANCS })).toBe(25000);
    expect(loan.feeAmount({ basis: "AMOUNT", amount: 75000 }, { principal: 1000000, ...FRANCS })).toBe(75000);
  });
  test("a commission on what a credit line leaves unused, for the days it covers", () => {
    // 1 % a year of 30 000 000 for 90 days
    expect(loan.feeAmount({ basis: "UNUSED", percent: 1 }, { limit: 50000000, unused: 30000000, days: 90, ...FRANCS })).toBe(75000);
  });
  test("what reaches the account is the loan less what is kept back", () => {
    expect(loan.moneyReceived(10000000, [100000, 25000])).toBe(9875000);
  });
  test("the interest of a discounted bill is kept at once: 20 000 000 at 10 % for 60 days", () => {
    const bill = { principal: 20000000, rate: 10, rate_period: "YEAR", interest_method: "UPFRONT", day_basis: "360", start: "2026-03-01", end: "2026-04-30" };
    expect(loan.upfrontInterest(bill, FRANCS)).toBe(333333);
    expect(loan.schedule({ ...bill, plan: "ONE_PAYMENT" }, FRANCS)).toMatchObject({ interest: 0, total: 20000000 });
  });
  test("the true yearly cost counts the fee: 980 000 received, 1 100 000 paid a year later", () => {
    expect(loan.trueYearlyCost([{ on: "2026-01-01", amount: 980000 }, { on: "2027-01-01", amount: -1100000 }])).toBe(12.24);
    expect(loan.trueYearlyCost([{ on: "2026-01-01", amount: 980000 }])).toBeNull();
  });
  test("an overdraft costs its days below zero only", () => {
    const days = [
      { from: "2026-01-01", to: "2026-01-11", balance: -6000000 }, { from: "2026-01-11", to: "2026-01-21", balance: 2000000 },
      { from: "2026-01-21", to: "2026-02-01", balance: -3000000 },
    ];
    // 12 % on 360 days: 6 000 000 × 10 days and 3 000 000 × 11 days
    expect(loan.overdraftInterest(days, { rate: 12, rate_period: "YEAR", ...FRANCS })).toBe(31000);
  });
  test("an overdraft whose rate changed bears each day at its own rate", () => {
    const days = [
      { from: "2026-03-01", to: "2026-03-11", balance: -3600000, rate: 10 },
      { from: "2026-03-11", to: "2026-03-21", balance: -3600000, rate: 12 },
    ];
    // On 360 days: 10 days at 10 % is 10 000, 10 days at 12 % is 12 000
    expect(loan.overdraftInterest(days, { rate: 10, rate_period: "YEAR", ...FRANCS })).toBe(22000);
  });
  test("paying ten days late at 14 % a year", () => {
    expect(loan.latePenalty({ amount: 900000, rate: 14, days: 10, ...FRANCS })).toBe(3500);
  });
});

describe("which files bear a loan's cost", () => {
  test("by how much each one used, the rest staying with the company", () => {
    const out = loan.shareByUse(100000, [{ dossier_id: "a", amount_used: 2000000 }, { dossier_id: "b", amount_used: 1000000 }], 4000000, 0);
    expect(out).toEqual({ files: [{ dossier_id: "a", amount: 50000 }, { dossier_id: "b", amount: 25000 }], company: 25000 });
  });
  test("to the franc, whatever the shares", () => {
    const out = loan.shareByUse(10001, [{ dossier_id: "a", amount_used: 1 }, { dossier_id: "b", amount_used: 1 }, { dossier_id: "c", amount_used: 1 }], 3, 0);
    expect(out.files.reduce((a, f) => a + f.amount, 0)).toBe(10001);
    expect(out.company).toBe(0);
  });
});

describe("the account each kind of credit sits under", () => {
  test.each([
    [{ facility: "TERM_LOAN", party_kind: "BANK" }, "loan"],
    [{ facility: "SPOT_LOAN", party_kind: "BANK" }, "loan_short"],
    [{ facility: "DISCOUNT", party_kind: "BANK" }, "loan_discount"],
    [{ facility: "LEASE", party_kind: "OTHER" }, "lease"],
    [{ facility: "PRIVATE_LOAN", party_kind: "DIRECTOR" }, "loan_director"],
    [{ facility: "PRIVATE_LOAN", party_kind: "RELATED" }, "loan_group"],
    [{ facility: "PRIVATE_LOAN", party_kind: "TONTINE" }, "loan_other"],
    [{ facility: "PRIVATE_LOAN", party_kind: "BANK" }, "loan"],
    [{ direction: "LENT", facility: "PRIVATE_LOAN", party_kind: "DIRECTOR" }, "loan_given"],
    [{ direction: "LENT", facility: "PRIVATE_LOAN", party_kind: "RELATED" }, "loan_group"],
  ])("%j sits under %s", (l, role) => {
    expect(loan.headingRole(l)).toBe(role);
  });
});
