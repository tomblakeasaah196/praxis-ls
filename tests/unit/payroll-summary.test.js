/**
 * The run page's summary (payroll.summary, 14790): totals, who the money goes
 * to, the month against the last one, and the pre-flight list.
 *
 * Built from real slips (payroll.rules.computePayslip), so a change to what the
 * engine stores on a slip breaks here rather than as a wrong figure on screen.
 */
"use strict";
const { computePayslip } = require("../../src/modules/hr/payroll/payroll.rules");
const { summarize, remittance, totals, leftOff } = require("../../src/modules/hr/payroll/payroll.summary");

function item(id, name, slip, extra = {}) {
  return {
    payroll_run_item_id: `item-${id}`,
    employee_id: id,
    employee_name: name,
    gross: slip.gross,
    net_pay: slip.net_pay,
    breakdown: { ...slip, warnings: extra.warnings || [], attendance: extra.attendance || { reconciled: true } },
  };
}

const ada = computePayslip({ base_salary: 450000 }, {
  earnings: [
    { label: "Transport", amount: 25000, taxable: false, cnps: false },
    { label: "Housing", amount: 67500, kind: "BENEFIT_IN_KIND", cash: false },
  ],
  post_tax_deductions: [
    { label: "Advance", kind: "ADVANCE", ref: "salary_advance:a1", amount: 50000 },
    { label: "Damage", kind: "DAMAGE", ref: "salary_advance:a2", amount: 15000, legal_warning: "NO_INSTRUMENT" },
  ],
});
// Above the CNPS ceiling, so the capped and uncapped bases differ.
const ben = computePayslip({ base_salary: 1200000 }, {});
const cyd = computePayslip({ base_salary: 90000 }, { absence_deduction: 9000 });

const items = [
  item("e1", "Ada", ada, { warnings: [{ code: "NO_INSTRUMENT", label: "Damage", ref: "salary_advance:a2" }] }),
  item("e2", "Ben", ben, { warnings: [{ code: "NO_CNPS_NUMBER" }] }),
  item("e3", "Cyd", cyd),
];

describe("payroll run summary", () => {
  const s = summarize(items, {});

  it("adds the run up from the stored slips", () => {
    expect(s.totals.headcount).toBe(3);
    expect(s.totals.gross).toBe(ada.gross + ben.gross + cyd.gross);
    expect(s.totals.net).toBe(ada.net_pay + ben.net_pay + cyd.net_pay);
    expect(s.totals.irpp).toBe(ada.employee.irpp + ben.employee.irpp + cyd.employee.irpp);
    expect(s.totals.benefits_in_kind).toBe(67500);
    expect(s.totals.absence).toBe(9000);
    expect(s.totals.other_deductions).toBe(65000);
    expect(s.totals.employer_charges).toBe(
      ada.total_employer_charges + ben.total_employer_charges + cyd.total_employer_charges);
    expect(s.totals.employer_cost).toBe(ada.employer_cost + ben.employer_cost + cyd.employer_cost);
  });

  it("splits the employer's cost between CNPS, the tax office, the employees and what the employer keeps, to the franc", () => {
    const r = s.remittance;
    expect(r.balances).toBe(true);
    expect(r.cnps.total + r.tax.total + r.net_pay + r.retained).toBe(s.totals.employer_cost);
    expect(r.cash_out).toBe(r.cnps.total + r.tax.total + r.net_pay);
    expect(r.retained).toBe(65000);
  });

  it("puts both halves of the pension and of the CFC on one line each", () => {
    const pension = s.remittance.cnps.lines.find((l) => l.key === "pension");
    expect(pension.employee).toBe(s.totals.cnps_employee);
    expect(pension.employer).toBe(s.totals.cnps_employer_pension);
    expect(pension.total).toBe(pension.employee + pension.employer);
    const cfc = s.remittance.tax.lines.find((l) => l.key === "cfc");
    expect(cfc.employee).toBe(ada.employee.cfc + ben.employee.cfc + cyd.employee.cfc);
    expect(cfc.employer).toBe(ada.employer.cfc + ben.employer.cfc + cyd.employer.cfc);
  });

  it("caps the CNPS pension at 750,000 for the employee above the ceiling and leaves work injury uncapped", () => {
    expect(ben.employee.cnps_pension).toBe(Math.round(750000 * 0.042));
    const r = remittance(totals([items[1]]));
    const injury = r.cnps.lines.find((l) => l.key === "injury");
    expect(injury.employer).toBe(ben.employer.injury);
    expect(injury.employer).toBeGreaterThan(Math.round(750000 * 0.0175));
  });

  it("lists every warning against its employee and counts each check by person", () => {
    expect(s.warnings).toEqual([
      expect.objectContaining({ code: "NO_INSTRUMENT", employee_id: "e1", employee_name: "Ada", item_id: "item-e1" }),
      expect.objectContaining({ code: "NO_CNPS_NUMBER", employee_id: "e2", employee_name: "Ben", item_id: "item-e2" }),
    ]);
    const byKey = Object.fromEntries(s.checks.map((c) => [c.key, c]));
    expect(byKey.computed.ok).toBe(true);
    expect(byKey.attendance.ok).toBe(true);
    expect(byKey.legal_instrument).toEqual({ key: "legal_instrument", ok: false, count: 1 });
    expect(byKey.cnps_number).toEqual({ key: "cnps_number", ok: false, count: 1 });
    expect(byKey.base_salary.ok).toBe(true);
  });

  it("says when attendance had not been reconciled at compute time", () => {
    const out = summarize([item("e3", "Cyd", cyd, { attendance: { reconciled: false } })]);
    expect(out.checks.find((c) => c.key === "attendance").ok).toBe(false);
  });

  it("flags a run with nothing computed", () => {
    const out = summarize([]);
    expect(out.checks.find((c) => c.key === "computed").ok).toBe(false);
    expect(out.totals.headcount).toBe(0);
    expect(out.change).toBeNull();
  });

  it("compares the month with the last run: joiners, leavers and who moved", () => {
    const previous = {
      e1: { employee_id: "e1", gross: ada.gross, net_pay: ada.net_pay, period_code: "2026-10" },
      e2: { employee_id: "e2", gross: ben.gross, net_pay: ben.net_pay - 1000, period_code: "2026-10" },
      e9: { employee_id: "e9", gross: 200000, net_pay: 170000, period_code: "2026-10", employee_name: "Dan" },
    };
    const c = summarize(items, previous).change;
    expect(c.period_code).toBe("2026-10");
    expect(c.headcount).toEqual({ now: 3, before: 3 });
    expect(c.joiners).toEqual(["e3"]);
    expect(c.leavers).toEqual(["e9"]);
    expect(c.leaver_names).toEqual(["Dan"]);
    expect(c.moved).toBe(1);
    expect(c.net.delta).toBe(s.totals.net - (ada.net_pay + ben.net_pay - 1000 + 170000));
  });

  it("tolerates an item with no breakdown", () => {
    const out = summarize([{ employee_id: "x", gross: "1000.00", net_pay: "900.00", breakdown: null }]);
    expect(out.totals.gross).toBe(1000);
    expect(out.totals.net).toBe(900);
    expect(out.warnings).toEqual([]);
  });

  it("says who the run does not pay, and why, with the date that goes with it (PAY-02)", () => {
    const row = (over) => ({ employee_id: "x", entity_id: "co", full_name: "Name", ...over });
    const why = (over) => leftOff([row(over)], { entityId: "co", to: "2026-12-31", previous: { x: {} } })[0];
    expect(why({ status: "SUSPENDED", suspended_on: "2026-11-20" })).toMatchObject({ reason: "SUSPENDED", on: "2026-11-20", paid_before: true });
    expect(why({ status: "TERMINATED", terminated_on: "2026-11-28" })).toMatchObject({ reason: "LEFT", on: "2026-11-28" });
    expect(why({ status: "PENDING", hired_on: null })).toMatchObject({ reason: "NO_START_DATE", on: null });
    expect(why({ status: "PENDING", hired_on: "2026-12-01" })).toMatchObject({ reason: "PENDING", on: "2026-12-01" });
    expect(why({ status: "PENDING", hired_on: "2027-01-04" })).toMatchObject({ reason: "STARTS_LATER", on: "2027-01-04" });
    expect(why({ status: "ACTIVE", entity_id: "other" })).toMatchObject({ reason: "OTHER_COMPANY" });
    // On nobody's payroll at all, and nothing used to say so.
    expect(why({ status: "ACTIVE", entity_id: null })).toMatchObject({ reason: "NO_COMPANY", on: null });
  });
});
