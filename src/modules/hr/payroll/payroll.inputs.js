/**
 * What goes INTO one employee's payslip for a month (14790): pure, no I/O.
 *
 * payroll.rules turns inputs into withholdings. This file decides the inputs,
 * from what the database holds: the contract's base salary, the standing pay
 * lines (employee_allowance, 12765), the month's variable pay
 * (employee_earning, 0466), what attendance reconciled (0697), and the
 * deduction plans (salary_advance, 0698 and 14790). It is separate so the
 * rules about WHICH lines are paid THIS month can be tested without a
 * database, the same way the statutory arithmetic is.
 *
 * ── PRORATION: CALENDAR DAYS ───────────────────────────────────────────────
 *
 * Somebody who joins on the 10th of a 30-day month is paid 21/30 of the base;
 * somebody who leaves on the 12th, 12/30. Calendar days and not working days,
 * because the Cameroonian monthly salary is a « mensualisation » of the month
 * and the convention collective's daily rate is the monthly salary over 30
 * (here over the days the month actually has, which is the same figure in a
 * 30-day month and the one that adds up to the whole salary in every month).
 * A line that starts or ends inside the month is prorated over its own days in
 * the same way.
 *
 * ── PERIODICITY ────────────────────────────────────────────────────────────
 *
 *   MONTHLY    every month, prorated as above.
 *   QUARTERLY  every third month from its start month (March, June, September
 *              and December when it has none), in full.
 *   ANNUAL     once a year, in its start month (December when it has none,
 *              which is when a 13th month is paid), in full.
 *   ONE_OFF    in the month of its start date only, in full. A one-off with no
 *              date is never paid and is reported, rather than paid every month.
 *
 * Non-monthly lines are not prorated: a 13th-month bonus earned over the year
 * is not cut because December started on a Tuesday.
 */
"use strict";

const iso = (d) => (d instanceof Date ? d.toISOString().slice(0, 10) : d ? String(d).slice(0, 10) : null);
const num = (v) => (v === null || v === undefined || v === "" ? 0 : Number(v) || 0);
const round = (n) => Math.round(Number(n) || 0);

/** The English line label for a deduction plan; the PDF translates by `kind`. */
const DEDUCTION_LABEL = {
  ACOMPTE: "Acompte",
  GARNISHMENT: "Court attachment",
  ADVANCE: "Salary advance",
  LOAN: "Staff loan",
  DAMAGE: "Damage recovery",
  OVERPAYMENT: "Overpayment recovery",
  OTHER: "Deduction",
};

function periodBounds(periodCode) {
  const [y, m] = String(periodCode).split("-").map(Number);
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const mm = String(m).padStart(2, "0");
  return { year: y, month: m, days, from: `${y}-${mm}-01`, to: `${y}-${mm}-${String(days).padStart(2, "0")}` };
}

/** Inclusive day count of [from, to] ∩ [a, b]; 0 when they do not meet. */
function overlapDays(from, to, a, b) {
  const lo = a && a > from ? a : from;
  const hi = b && b < to ? b : to;
  if (lo > hi) return 0;
  return Math.round((Date.parse(hi + "T00:00:00Z") - Date.parse(lo + "T00:00:00Z")) / 86400000) + 1;
}

/** Days of [from, to] ∩ [a, b] that fall inside a suspension (employee_suspension, 15640). */
function suspendedDays(suspensions, from, to, a = null, b = null) {
  const lo = a && a > from ? a : from;
  const hi = b && b < to ? b : to;
  return (suspensions || []).reduce((n, s) => n + overlapDays(lo, hi, iso(s.from), iso(s.to)), 0);
}

/**
 * The days of the period this person is paid for: from hire and leaving dates,
 * less the days they were suspended. A suspension is unpaid, and the days
 * worked before it are owed.
 */
function employment(emp, periodCode) {
  const p = periodBounds(periodCode);
  const hired = iso(emp.hired_on);
  const left = iso(emp.terminated_on);
  const suspensions = Array.isArray(emp.suspensions) ? emp.suspensions : [];
  const suspended = suspendedDays(suspensions, p.from, p.to, hired, left);
  const days = overlapDays(p.from, p.to, hired, left) - suspended;
  return {
    from: hired && hired > p.from ? hired : p.from,
    to: left && left < p.to ? left : p.to,
    days,
    ...(suspended ? { suspended_days: suspended, suspensions } : {}),
    period_days: p.days,
    fraction: p.days ? days / p.days : 0,
    joined: !!(hired && hired > p.from && hired <= p.to),
    left: !!(left && left >= p.from && left < p.to),
  };
}

/** Is a non-monthly line due this month? */
function dueThisMonth(line, p) {
  const start = iso(line.effective_on);
  const startMonth = start ? Number(start.slice(5, 7)) : null;
  switch (line.periodicity) {
    case "QUARTERLY": {
      const anchor = startMonth || 3;
      return ((p.month - anchor) % 3 + 3) % 3 === 0;
    }
    case "ANNUAL":
      return p.month === (startMonth || 12);
    case "ONE_OFF":
      return !!start && start >= p.from && start <= p.to;
    default:
      return true;
  }
}

/**
 * One standing pay line, as the engine wants it, or null when nothing is due.
 * `employed` is the employment window from `employment()`.
 */
function allowanceLine(line, periodCode, employed) {
  const p = periodBounds(periodCode);
  if (!dueThisMonth(line, p)) return null;
  let amount = num(line.amount);
  let days = null;
  if ((line.periodicity || "MONTHLY") === "MONTHLY") {
    days = overlapDays(employed.from, employed.to, iso(line.effective_on), iso(line.ends_on))
      - suspendedDays(employed.suspensions, employed.from, employed.to, iso(line.effective_on), iso(line.ends_on));
    amount = (amount * days) / p.days;
  } else if (employed.days <= 0) {
    return null;
  }
  amount = round(amount);
  if (amount <= 0) return null;
  const inKind = line.kind === "BENEFIT_IN_KIND" || line.in_gross === false;
  return {
    label: line.label,
    kind: line.kind || "ALLOWANCE",
    code: line.periodicity || "MONTHLY",
    ref: line.employee_allowance_id ? `employee_allowance:${line.employee_allowance_id}` : null,
    amount,
    taxable: line.is_taxable !== false,
    cnps: line.in_cnps_base !== false,
    cash: !inKind,
    prorated_days: days !== null && days < p.days ? days : null,
  };
}

/**
 * Everything the engine needs for one employee and month.
 *
 * @param emp         payroll roster row (base_salary, hired_on, terminated_on, …)
 * @param allowances  employee_allowance rows in force during the period
 * @param earnings    [{label, kind, amount}] variable pay for the period
 * @param attendance  attendanceInputs row (deductions priced on the day)
 * @param lateTimeOff what paid months owe or are owed since (payroll.timeoff)
 * @param plans       plansForPeriod `due` rows for this employee, already in the order
 *                    the cap is to be spent in
 */
function buildInputs({ emp, periodCode, allowances = [], earnings = [], attendance = {}, lateTimeOff = [], plans = [] }) {
  const employed = employment(emp, periodCode);
  const baseSalary = round(num(emp.base_salary));
  const base = round(baseSalary * employed.fraction);
  const warnings = [];

  const lines = [];
  const standing = [];
  for (const a of allowances) {
    if (a.kind === "DEDUCTION") {
      // A standing deduction (union dues, a mutual) is a debt-style deduction:
      // inside the cap, not prorated, taken every month it is in force.
      const p = periodBounds(periodCode);
      if (dueThisMonth(a, p) && employed.days > 0 && num(a.amount) > 0) {
        standing.push({ label: a.label, kind: "STANDING", amount: round(num(a.amount)), capped: true, ref: `employee_allowance:${a.employee_allowance_id}` });
      }
      continue;
    }
    if (a.periodicity === "ONE_OFF" && !iso(a.effective_on)) {
      warnings.push({ code: "ONE_OFF_UNDATED", label: a.label });
      continue;
    }
    const line = allowanceLine(a, periodCode, employed);
    if (line) lines.push(line);
  }
  for (const e of earnings || []) {
    const amount = round(num(e.amount));
    if (amount > 0) lines.push({ label: e.label || e.kind || "Bonus", kind: e.kind || "BONUS", code: "VARIABLE", ref: e.earning_id ? `employee_earning:${e.earning_id}` : null, amount, taxable: true, cnps: true, cash: true });
  }

  const post = [];
  for (const plan of plans) {
    const kind = plan.kind || "ADVANCE";
    post.push({
      label: DEDUCTION_LABEL[kind] || "Deduction",
      kind,
      reason: plan.reason || null,
      amount: num(plan.due),
      // Art. 75(2): pay already earned and paid early is not an advance, and is
      // settled in full, outside the décret 94/197 cap.
      capped: plan.kind !== "ACOMPTE",
      ref: `salary_advance:${plan.salary_advance_id}`,
      legal_warning: plan.legal_warning || null,
    });
  }
  post.push(...standing);

  if (!baseSalary) warnings.push({ code: "NO_BASE_SALARY" });
  if (!emp.cnps_number) warnings.push({ code: "NO_CNPS_NUMBER" });

  return {
    employed,
    opts: {
      base,
      base_salary: baseSalary,
      earnings: lines,
      absence_deduction: round(num(attendance.attendance_deduction)),
      unpaid_leave_deduction: round(num(attendance.unpaid_leave_deduction)),
      late_time_off: lateTimeOff,
      post_tax_deductions: post,
    },
    warnings,
  };
}

module.exports = { DEDUCTION_LABEL, periodBounds, overlapDays, suspendedDays, employment, dueThisMonth, allowanceLine, buildInputs };
