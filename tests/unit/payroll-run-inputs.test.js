"use strict";
/**
 * Which lines a month pays, and where the money lands in the ledger (14790).
 *
 * Before 14790 the run paid `base_salary + bonuses` and nothing else: the
 * standing allowances on every contract (12765) were read by nothing, a leaver
 * was dropped from the month they left in, somebody hired for next month was
 * paid this one, and an employee with an advance AND a loan had one of them
 * skipped every month because the plans were kept in a map by employee. The
 * ledger credited the net BEFORE recovery to 422, so a recovered advance was
 * paid out twice. These pin each of those.
 */
const { buildInputs, employment, allowanceLine, periodBounds } = require("../../src/modules/hr/payroll/payroll.inputs");
const { computePayslip } = require("../../src/modules/hr/payroll/payroll.rules");
const { entryLines, payables, ACCOUNTS } = require("../../src/modules/hr/payroll/payroll.posting");
const fs = require("fs");
const path = require("path");

const EMP = { employee_id: "e1", base_salary: 300000, cnps_number: "123" };
const line = (over) => ({ employee_allowance_id: "a1", label: "Transport", kind: "ALLOWANCE", amount: 30000, periodicity: "MONTHLY", is_taxable: true, in_cnps_base: true, in_gross: true, ...over });

describe("the period", () => {
  it("knows how long each month is", () => {
    expect(periodBounds("2026-02")).toMatchObject({ days: 28, from: "2026-02-01", to: "2026-02-28" });
    expect(periodBounds("2028-02").days).toBe(29);
    expect(periodBounds("2026-12")).toMatchObject({ days: 31, to: "2026-12-31" });
  });
});

describe("proration by calendar days", () => {
  it("pays a full month to somebody employed all month", () => {
    expect(employment({ hired_on: "2020-01-01" }, "2026-09")).toMatchObject({ days: 30, fraction: 1, joined: false, left: false });
    expect(buildInputs({ emp: EMP, periodCode: "2026-09" }).opts.base).toBe(300000);
  });

  it("pays a joiner from the day they start", () => {
    const b = buildInputs({ emp: { ...EMP, hired_on: "2026-09-10" }, periodCode: "2026-09" });
    expect(b.employed).toMatchObject({ days: 21, joined: true });
    expect(b.opts.base).toBe(210000); // 21/30
    // TDL is placed by the CONTRACTUAL base, not the prorated one.
    expect(b.opts.base_salary).toBe(300000);
  });

  it("pays a leaver up to and including their last day", () => {
    const b = buildInputs({ emp: { ...EMP, terminated_on: "2026-08-12" }, periodCode: "2026-08" });
    expect(b.employed).toMatchObject({ days: 12, left: true });
    expect(b.opts.base).toBe(Math.round(300000 * 12 / 31));
  });

  it("pays nothing to somebody not yet hired", () => {
    expect(buildInputs({ emp: { ...EMP, hired_on: "2026-10-01" }, periodCode: "2026-09" }).employed.days).toBe(0);
  });

  it("prorates a monthly allowance over its own days as well", () => {
    const employed = employment(EMP, "2026-09");
    const l = allowanceLine(line({ effective_on: "2026-09-16" }), "2026-09", employed);
    expect(l.amount).toBe(15000); // 15 of 30 days
    expect(l.prorated_days).toBe(15);
  });
});

describe("the days somebody was suspended (15640)", () => {
  const off = (from, to = null) => ({ ...EMP, hired_on: "2020-01-01", suspensions: [{ from, to }] });

  it("pays the days worked before a suspension, not nothing", () => {
    const b = buildInputs({ emp: off("2026-09-22"), periodCode: "2026-09" });
    expect(b.employed).toMatchObject({ days: 21, suspended_days: 9 });
    expect(b.opts.base).toBe(210000);
  });

  it("pays both sides of a suspension that ended in the month", () => {
    expect(employment(off("2026-09-10", "2026-09-14"), "2026-09").days).toBe(25);
    // One that ended last month takes nothing off this one.
    expect(employment(off("2026-08-01", "2026-08-31"), "2026-09").days).toBe(30);
  });

  it("takes the same days off a monthly allowance, whole months only counting once", () => {
    const e = employment(off("2026-09-22"), "2026-09");
    expect(allowanceLine(line({}), "2026-09", e).amount).toBe(21000);
    // An allowance that started mid-month loses only the suspended days it covers.
    expect(allowanceLine(line({ effective_on: "2026-09-16" }), "2026-09", e).amount).toBe(6000);
  });
});

describe("periodicity", () => {
  const employed = employment(EMP, "2026-12");
  it("pays an annual line once, in its month (December by default)", () => {
    expect(allowanceLine(line({ periodicity: "ANNUAL", amount: 300000 }), "2026-12", employed).amount).toBe(300000);
    expect(allowanceLine(line({ periodicity: "ANNUAL" }), "2026-11", employment(EMP, "2026-11"))).toBeNull();
    expect(allowanceLine(line({ periodicity: "ANNUAL", effective_on: "2025-06-01" }), "2026-06", employment(EMP, "2026-06"))).not.toBeNull();
  });

  it("pays a quarterly line every third month", () => {
    const due = ["2026-01", "2026-02", "2026-03", "2026-04", "2026-05", "2026-06"]
      .filter((p) => allowanceLine(line({ periodicity: "QUARTERLY" }), p, employment(EMP, p)));
    expect(due).toEqual(["2026-03", "2026-06"]);
  });

  it("pays a one-off in its month only, and never when it has no date", () => {
    expect(allowanceLine(line({ periodicity: "ONE_OFF", effective_on: "2026-12-05" }), "2026-12", employed)).not.toBeNull();
    expect(allowanceLine(line({ periodicity: "ONE_OFF", effective_on: "2026-11-05" }), "2026-12", employed)).toBeNull();
    const b = buildInputs({ emp: EMP, periodCode: "2026-12", allowances: [line({ periodicity: "ONE_OFF" })] });
    expect(b.opts.earnings).toEqual([]);
    expect(b.warnings.map((w) => w.code)).toContain("ONE_OFF_UNDATED");
  });
});

describe("what each standing line is", () => {
  it("carries its tax and CNPS flags into the engine", () => {
    const b = buildInputs({ emp: EMP, periodCode: "2026-09", allowances: [line({ is_taxable: false, in_cnps_base: false })] });
    const s = computePayslip(EMP, b.opts);
    expect(s.gross).toBe(330000);
    expect(s.taxable_gross).toBe(300000);
    expect(s.cnps_base).toBe(300000);
  });

  it("treats a benefit in kind as taxed and never paid", () => {
    const b = buildInputs({ emp: EMP, periodCode: "2026-09", allowances: [line({ kind: "BENEFIT_IN_KIND", label: "Housing", amount: 50000 })] });
    const s = computePayslip(EMP, b.opts);
    expect(s.gross).toBe(300000);
    expect(s.taxable_gross).toBe(350000);
  });

  it("takes a standing DEDUCTION line off net, inside the cap", () => {
    const b = buildInputs({ emp: EMP, periodCode: "2026-09", allowances: [line({ kind: "DEDUCTION", label: "Union dues", amount: 2000 })] });
    expect(b.opts.earnings).toEqual([]);
    expect(b.opts.post_tax_deductions).toEqual([expect.objectContaining({ kind: "STANDING", amount: 2000, capped: true })]);
  });
});

describe("every deduction plan, not one per person", () => {
  const plans = [
    { salary_advance_id: "p1", kind: "ACOMPTE", due: 50000, legal_warning: null },
    { salary_advance_id: "p2", kind: "ADVANCE", due: 40000, legal_warning: "NO_INSTRUMENT" },
    { salary_advance_id: "p3", kind: "DAMAGE", due: 20000, reason: "Broken laptop", legal_warning: "NO_INSTRUMENT" },
  ];

  it("passes all of them to the engine in order, the acompte outside the cap", () => {
    const b = buildInputs({ emp: EMP, periodCode: "2026-09", plans });
    expect(b.opts.post_tax_deductions.map((d) => [d.ref, d.capped])).toEqual([
      ["salary_advance:p1", false],
      ["salary_advance:p2", true],
      ["salary_advance:p3", true],
    ]);
    const s = computePayslip(EMP, b.opts);
    expect(s.post_tax_deductions.map((d) => d.amount)).toEqual([50000, 40000, 20000]);
    // The warning rides on the line for the run page; it is not a refusal.
    expect(s.post_tax_deductions[2]).toMatchObject({ legal_warning: "NO_INSTRUMENT", reason: "Broken laptop", label: "Damage recovery" });
  });
});

describe("the ledger entry", () => {
  const slip = computePayslip(EMP, {
    post_tax_deductions: [
      { label: "Salary advance", kind: "ADVANCE", amount: 40000 },
      { label: "Damage recovery", kind: "DAMAGE", amount: 10000 },
      { label: "Court attachment", kind: "GARNISHMENT", amount: 5000 },
    ],
  });
  const lines = entryLines([{ gross: slip.gross, net_pay: slip.net_pay, breakdown: slip }]);
  const by = (a) => lines.filter((l) => l.account_code === a);

  it("balances to the franc", () => {
    const dr = lines.reduce((s, l) => s + l.debit, 0);
    const cr = lines.reduce((s, l) => s + l.credit, 0);
    expect(dr).toBe(cr);
    expect(dr).toBe(slip.gross + slip.total_employer_charges);
  });

  it("brings the advance back to 4211 and the damage to 758, instead of paying them out", () => {
    expect(by("4211")[0].credit).toBe(40000);
    expect(by("758")[0].credit).toBe(10000);
    // 422 is the net plus what is paid on the employee's behalf (the attachment).
    expect(by("422")[0].credit).toBe(slip.net_pay + 5000);
  });

  it("recovers an overpayment off the wage, never as a credit on 661 (PAY-03)", () => {
    // The ledger refuses an account on both sides of one entry: one
    // overpayment stopped the whole company's payroll from being validated.
    const s = computePayslip(EMP, { post_tax_deductions: [{ label: "Overpayment recovered", kind: "OVERPAYMENT", amount: 15000 }] });
    const ls = entryLines([{ gross: s.gross, net_pay: s.net_pay, breakdown: s }]);
    const wage = ls.filter((l) => l.account_code === "661");
    expect(wage).toHaveLength(1);
    expect(wage[0]).toMatchObject({ debit: s.gross - 15000, credit: 0 });
    expect(ls.reduce((n, l) => n + l.debit - l.credit, 0)).toBe(0);
  });

  it("tells Finance who 422 is owed to, adding up to it exactly (PAY-10)", () => {
    const owed = payables([{ gross: slip.gross, net_pay: slip.net_pay, employee_name: "Awa", breakdown: { ...slip, post_tax_deductions: slip.post_tax_deductions.map((d) => ({ ...d, ref: `salary_advance:${d.kind}` })) } }]);
    expect(owed).toEqual([
      { key: "net", label: "Net pay", amount: slip.net_pay },
      { key: "salary_advance:GARNISHMENT", label: "Court attachment, Awa", amount: 5000, attachment_of: "Awa" },
    ]);
    expect(owed.reduce((n, l) => n + l.amount, 0)).toBe(by("422")[0].credit);
  });

  it("posts RAV and TDL with the other State withholdings", () => {
    const e = slip.employee;
    expect(by("4471")[0].credit).toBe(e.irpp + e.cac + e.cfc + e.rav + e.tdl + slip.employer.cfc + slip.employer.fne);
  });

  it("uses only accounts the seeded chart makes postable", () => {
    const seeds = path.join(__dirname, "..", "..", "migrations", "seeds");
    const sql = fs.readFileSync(path.join(seeds, "9000_seed_coa.sql"), "utf8");
    for (const code of ACCOUNTS) {
      const m = sql.match(new RegExp(`\\('${code}','[0-9]+','[^']*','[^']*',\\d,'[DC]',(true|false)`));
      expect([code, m && m[1]]).toEqual([code, "true"]);
    }
  });

  it("posts nothing for an empty run", () => {
    expect(entryLines([])).toEqual([]);
  });
});

describe("the deduction record (14790)", () => {
  const { legalWarning, KINDS } = require("../../src/modules/hr/payroll/salary_advance.service");
  const { schemas } = require("../../src/modules/hr/payroll/payroll.validator");
  const base = { employee_id: "00000000-0000-4000-8000-000000000001", amount: 30000, first_period_code: "2026-10" };

  it("has no fine, because Code du travail art. 30 forbids them", () => {
    expect(KINDS).not.toContain("FINE");
    expect(schemas.advance.safeParse({ ...base, kind: "FINE", reason: "Late" }).success).toBe(false);
  });

  it("takes an acompte first and a court attachment before anything agreed", () => {
    expect(KINDS.slice(0, 3)).toEqual(["ACOMPTE", "GARNISHMENT", "ADVANCE"]);
  });

  it("asks for a reason on anything the employee did not ask for", () => {
    expect(schemas.advance.safeParse({ ...base, kind: "DAMAGE" }).success).toBe(false);
    expect(schemas.advance.safeParse({ ...base, kind: "DAMAGE", reason: "Laptop dropped on 3 Nov" }).success).toBe(true);
    expect(schemas.advance.safeParse({ ...base, kind: "ADVANCE" }).success).toBe(true);
  });

  it("warns, never blocks, when the instrument the law asks for is missing", () => {
    expect(legalWarning({ kind: "DAMAGE", legal_basis: "NONE" })).toBe("NO_INSTRUMENT");
    expect(legalWarning({ kind: "DAMAGE", legal_basis: "ASSIGNMENT" })).toBeNull();
    expect(legalWarning({ kind: "GARNISHMENT", legal_basis: "ASSIGNMENT" })).toBe("COURT_ORDER_MISSING");
    expect(legalWarning({ kind: "GARNISHMENT", legal_basis: "COURT_ORDER" })).toBeNull();
    // An acompte is pay already earned: there is nothing to assign.
    expect(legalWarning({ kind: "ACOMPTE", legal_basis: "NONE" })).toBeNull();
    // A plan recorded before 14790 reads as an advance with nothing on file.
    expect(legalWarning({})).toBe("NO_INSTRUMENT");
  });
});
