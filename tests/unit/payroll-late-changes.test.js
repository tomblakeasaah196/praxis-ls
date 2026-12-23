"use strict";

/**
 * Unpaid leave and lateness, taken in the right month and at the right price
 * (owner, 22/12/2026: "Leave now, lateness next").
 *
 * Payroll is prepared before the month ends. Leave approved for the last week
 * and a lateness on the 29th were never deducted, that month or the next.
 */
const { monthsBefore, leaveAmount, lateChanges } = require("../../src/modules/hr/payroll/payroll.timeoff");
const { computePayslip } = require("../../src/modules/hr/payroll/payroll.rules");
const { names } = require("../../src/modules/hr/payroll/payroll.prepare");

const slip = (over = {}) => ({ base_salary: 260000, absence_deduction: 0, attendance: { late_days: 0, absent_days: 0, unpaid_leave_days: 0 }, ...over });

describe("unpaid leave", () => {
  it("is priced over the working days of the person's month", () => {
    expect(leaveAmount(260000, 2, 26)).toBe(20000);
    expect(leaveAmount(260000, 0.5, 26)).toBe(5000);
  });
  it("never takes more than the month's salary, nor anything from a month with no working day", () => {
    expect(leaveAmount(260000, 40, 26)).toBe(260000);
    expect(leaveAmount(260000, 2, 0)).toBe(0);
  });
});

describe("what a month already paid did not know", () => {
  it("looks at the three months before, across the year", () => {
    expect(monthsBefore("2027-01")).toEqual(["2026-10", "2026-11", "2026-12"]);
  });

  it("takes a lateness settled after the salaries were paid, naming its month", () => {
    const december = slip({ absence_deduction: 1000, attendance: { late_days: 1, absent_days: 0, unpaid_leave_days: 0 } });
    expect(lateChanges({
      months: [{ period: "2026-12", slip: december, attendance: { attendance_deduction: 4000, late_days: 3 }, leave_days: 0, working_days: 26 }],
      laterSlips: [december],
    })).toEqual([{ period: "2026-12", kind: "ATTENDANCE", days: 2, amount: 3000 }]);
  });

  it("takes it once: the payslip that carried it counts", () => {
    const december = slip();
    const january = slip({ late_time_off: [{ period: "2026-12", kind: "ATTENDANCE", days: 2, amount: 3000 }] });
    expect(lateChanges({
      months: [
        { period: "2026-12", slip: december, attendance: { attendance_deduction: 3000, late_days: 2 }, leave_days: 0, working_days: 26 },
        { period: "2027-01", slip: january, attendance: {}, leave_days: 0, working_days: 26 },
      ],
      laterSlips: [december, january],
    })).toEqual([]);
  });

  it("gives back a deduction waived after it was taken", () => {
    const december = slip({ absence_deduction: 3000, attendance: { late_days: 2, absent_days: 0, unpaid_leave_days: 0 } });
    expect(lateChanges({
      months: [{ period: "2026-12", slip: december, attendance: {}, leave_days: 0, working_days: 26 }],
      laterSlips: [december],
    })).toEqual([{ period: "2026-12", kind: "ATTENDANCE", days: -2, amount: -3000 }]);
  });

  it("prices late leave at the salary and the working days of its own month", () => {
    expect(lateChanges({
      months: [{ period: "2026-12", slip: slip(), attendance: {}, leave_days: 2, working_days: 26 }], laterSlips: [slip()],
    })).toEqual([{ period: "2026-12", kind: "UNPAID_LEAVE", days: 2, amount: 20000 }]);
  });

  it("asks nothing of somebody who was not on that payroll", () => {
    expect(lateChanges({ months: [{ period: "2026-12", slip: undefined, attendance: { attendance_deduction: 5000 }, leave_days: 3, working_days: 26 }] })).toEqual([]);
  });
});

describe("on the payslip", () => {
  const emp = { base_salary: 300000, risk_class_rate: 0.0175 };
  const late = (amount) => [{ period: "2026-12", kind: "ATTENDANCE", days: 1, amount }];

  it("comes off gross, so the tax is computed on what was earned", () => {
    const s = computePayslip(emp, { base: 300000, base_salary: 300000, late_time_off: late(10000) });
    expect(s.gross).toBe(290000);
    expect(s.taxable_gross).toBeLessThan(computePayslip(emp, { base: 300000, base_salary: 300000 }).taxable_gross);
  });

  it("given back, it adds to the pay", () => {
    expect(computePayslip(emp, { base: 300000, base_salary: 300000, late_time_off: late(-10000) }).gross).toBe(310000);
  });

  it("takes at most what the month pays, and the payslip shows what was really taken", () => {
    const s = computePayslip(emp, { base: 300000, base_salary: 300000, late_time_off: late(900000) });
    expect(s.gross).toBe(0);
    expect(s.late_time_off[0].amount).toBe(300000);
  });

  it("charges no local development tax on a month that paid nothing (PAY-29)", () => {
    expect(computePayslip(emp, { base: 0, base_salary: 300000 }).employee.tdl).toBe(0);
  });
});

describe("naming people in a refusal", () => {
  it("reads as a sentence, and stops at a handful", () => {
    expect(names(["A"])).toBe("A");
    expect(names(["A", "B", "C"])).toBe("A, B and C");
    expect(names(["A", "B", "C", "D", "E", "F", "G"])).toBe("A, B, C, D and 3 others");
  });
});

describe("the seal", () => {
  const canonical = require("../../src/services/signatures/canonical");
  const slipOf = (over = {}) => ({ number: "BP-1", period_code: "2026-12", slip: { gross: 100, net_pay: 80, ...over } });
  it("covers a late change, and leaves every payslip sealed before it as it was", () => {
    const plain = canonical.hash("PAYSLIP", slipOf());
    expect(canonical.hash("PAYSLIP", slipOf({ late_time_off: [] }))).toBe(plain);
    expect(canonical.hash("PAYSLIP", slipOf({ late_time_off: [{ period: "2026-11", kind: "ATTENDANCE", days: 1, amount: 3000 }] }))).not.toBe(plain);
  });
});
