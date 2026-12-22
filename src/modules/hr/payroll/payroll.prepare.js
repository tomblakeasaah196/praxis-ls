/**
 * Work out a month's payslips without writing anything.
 *
 * `payroll.service.compute` stores what this returns. The same preparation
 * answers three other questions, so none of them can disagree with the run:
 *
 *   - has anything changed since this payroll was computed? (PAY-13)
 *   - what will the next payroll take for deductions? (PAY-27)
 *   - may payroll run for this company at all? (PAY-40, PAY-41)
 */
"use strict";
const repo = require("./payroll.repo");
const earningRepo = require("./earning.repo");
const advances = require("./salary_advance.service");
const inputs = require("./payroll.inputs");
const timeoff = require("./payroll.timeoff");
const { computePayslip, DEFAULTS } = require("./payroll.rules");
const payrollRates = require("../../../services/accounting/payroll-rates");
const leavePay = require("../leave_allowance/leave.pay");
const leaveCalendar = require("../leave_allowance/leave.calendar");
const { AppError } = require("../../../utils/errors");

/** What payroll is paid in, and the one country whose rules it knows. */
const CURRENCY = "XAF";
const COUNTRY = "CM";

const countryName = (code) => {
  try {
    return new Intl.DisplayNames(["en"], { type: "region" }).of(code) || code;
  } catch {
    return code; // @silent:parse not a region code: the code itself says enough
  }
};

/** "A", "A and B", "A, B and C", "A, B, C, D and 9 others": how a sentence names people. */
function names(list) {
  const all = list.filter(Boolean);
  const xs = all.length > 5 ? [...all.slice(0, 4), `${all.length - 4} others`] : all;
  if (xs.length < 2) return xs[0] || "";
  return `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`;
}

/**
 * Payroll knows Cameroon's CNPS, IRPP, CFC, FNE, RAV and TDL and nothing else.
 * A company in Germany was charged all six (PAY-41): refused, and told why.
 */
async function assertCountry(client, entityId) {
  const e = await repo.entityForPayroll(client, entityId);
  if (!e) throw new AppError("NOT_FOUND", "Company not found", 404);
  const country = String(e.payroll_country || e.country_code || COUNTRY).toUpperCase();
  if (country !== COUNTRY) {
    throw new AppError(
      "PAYROLL_COUNTRY",
      `Praxis prepares payroll only for companies in Cameroon. ${e.legal_name} is in ${countryName(country)}, where other contributions and taxes apply.`,
      422,
      { country, company: e.legal_name },
    );
  }
}

/**
 * A salary of 1,500 euros was paid as 1,500 francs (PAY-40). Payroll never
 * converts by itself: which rate, on which day, is somebody's decision.
 */
function assertCurrency(roster) {
  const other = roster.filter((e) => Number(e.base_salary) > 0 && e.salary_currency && String(e.salary_currency).trim().toUpperCase() !== CURRENCY);
  if (!other.length) return;
  const who = names(other.map((e) => `${e.full_name} (${String(e.salary_currency).trim().toUpperCase()})`));
  throw new AppError(
    "SALARY_CURRENCY",
    `Payroll is paid in ${CURRENCY}, and ${other.length === 1 ? "this salary is" : "these salaries are"} in another currency: ${who}. Change ${other.length === 1 ? "it" : "them"} on the employee page, then compute again.`,
    422,
    { employees: other.map((e) => ({ employee_id: e.employee_id, employee_name: e.full_name, currency: String(e.salary_currency).trim().toUpperCase() })) },
  );
}

/**
 * The rates in force for the run, in three layers.
 *
 *   DEFAULTS          the floor, so a tenant with no PAYROLL codes still computes
 *   tax_code          the law, versioned, resolved AT THE RUN'S PERIOD END so a
 *                     January run uses the January rate however late it is run
 *   payroll_config    the per-entity override, which still wins (G18): a
 *                     negotiated injury class is a deliberate decision and
 *                     overruling it silently would be the worse bug
 *
 * Only when NO stored config exists does a caller-supplied preview config fall
 * back in (fresh-tenant path), so two people can never compute the same run
 * differently once a config exists.
 */
async function ratesFor(client, run, preview = null) {
  const asOf = inputs.periodBounds(run.period_code).to;
  const fromTax = await payrollRates.fromTaxCodes(client, asOf);
  const stored = await repo.configForPeriod(client, run.entity_id, asOf);
  const override = stored ? stored.config : preview || {};
  return { ...DEFAULTS, ...fromTax, ...override };
}

/** `(employee_id) => working days in the month`, on each person's own calendar. */
async function workingDaysIn(client, employeeIds) {
  if (!employeeIds.length) return () => 0;
  const people = await repo.calendarFacts(client, employeeIds, leaveCalendar.FACTS);
  const working = await leaveCalendar.workingDaysOf(client, people);
  const memo = new Map();
  const countOf = (id, period) => {
    const key = `${id}|${period}`;
    if (!memo.has(key)) {
      const isWorking = working.get(id);
      const b = inputs.periodBounds(period);
      let n = 0;
      for (let d = 1; isWorking && d <= b.days; d += 1) if (isWorking(`${period}-${String(d).padStart(2, "0")}`)) n += 1;
      memo.set(key, n);
    }
    return memo.get(key);
  };
  return countOf;
}

/**
 * How much of the month attendance has settled for this company: "18 of 22
 * working days". One settled day used to turn the check green (PAY-05), and so
 * did none at all (PAY-44).
 */
async function attendanceCover(client, { entityId, periodCode }) {
  const b = inputs.periodBounds(periodCode);
  const isWorking = await leaveCalendar.workingDayOf(client, { employee_id: null, entity_id: entityId });
  const settled = new Set(await repo.settledDates(client, { entityId, from: b.from, to: b.to }));
  let total = 0;
  let read = 0;
  for (let d = 1; d <= b.days; d += 1) {
    const date = `${periodCode}-${String(d).padStart(2, "0")}`;
    if (!isWorking(date)) continue;
    total += 1;
    if (settled.has(date)) read += 1;
  }
  return { read, total, complete: total > 0 && read >= total };
}

/**
 * Everybody's payslip for the month, as it would be computed now.
 *
 * @returns {{ cfg, cover, lines: [{ emp, slip, instalments: [{ advanceId, amount }] }] }}
 */
async function prepare(client, run, { preview = null, cfg: given = null } = {}) {
  await assertCountry(client, run.entity_id);
  const period = run.period_code;
  const bounds = inputs.periodBounds(period);
  // Employed for at least one day of the month: a leaver's last days are owed
  // and a hire for next month is not (repo.payrollRoster).
  const roster = await repo.payrollRoster(client, { entityId: run.entity_id, from: bounds.from, to: bounds.to });
  assertCurrency(roster);
  const cfg = given || (await ratesFor(client, run, preview));
  const ids = roster.map((e) => e.employee_id);

  // Variable pay (appraisal rewards, arrears): taxed and contributory like
  // salary. Read-only here; the run marks it APPLIED when it is validated.
  const earnings = await earningRepo.pendingByEntityPeriod(client, run.entity_id, period);
  const earningsOf = {};
  for (const e of earnings) earningsOf[e.employee_id] = e.lines || [];
  // Standing pay lines (12765): transport, housing, responsibility.
  const allowances = await repo.allowancesForPeriod(client, { employeeIds: ids, from: bounds.from, to: bounds.to });

  /* ── What the month actually did (0697/0698) ────────────────────────────
   *
   * TIME NOT WORKED comes off GROSS (the employee did not earn it, so CNPS and
   * IRPP are computed on the smaller figure), while a DEDUCTION comes off NET
   * (they earned the full salary and were taxed on it). Getting it backwards
   * overtaxes or undertaxes every affected employee.
   */
  const cover = await attendanceCover(client, { entityId: run.entity_id, periodCode: period });
  const paid = await repo.paidMonths(client, { entityId: run.entity_id, employeeIds: ids, periods: timeoff.monthsBefore(period) });
  const paidPeriods = [...new Set(paid.map((p) => p.period_code))].sort();
  const attendance = {};
  for (const p of [...paidPeriods, period]) attendance[p] = await repo.attendanceInputs(client, p);
  const leave = ids.length
    ? await leavePay.unpaidDaysInPeriod(client, { from: `${paidPeriods[0] || period}-01`, to: bounds.to, employeeIds: ids })
    : [];
  const leaveDays = {};
  for (const person of leave) {
    for (const d of person.dates) {
      const key = `${person.employee_id}|${d.date.slice(0, 7)}`;
      leaveDays[key] = (leaveDays[key] || 0) + d.days;
    }
  }
  const slipsOf = {};
  for (const p of paid) (slipsOf[p.employee_id] ||= {})[p.period_code] = p.breakdown || {};
  // Counted only for whoever has unpaid leave to price, or had some priced.
  const pricing = ids.filter((id) => leave.some((l) => l.employee_id === id)
    || Object.values(slipsOf[id] || {}).some((s) => s.attendance && Number(s.attendance.unpaid_leave_days)));
  const workingDays = await workingDaysIn(client, pricing);

  // EVERY plan due, in the order the cap is spent in. Keyed by employee as a
  // list: somebody repaying an advance and a loan has both.
  const { due, waiting } = await advances.plansForPeriod(client, { periodCode: period, entityId: run.entity_id });
  const plansOf = {};
  for (const a of due) (plansOf[a.employee_id] ||= []).push(a);
  const waitingOf = {};
  for (const a of waiting) (waitingOf[a.employee_id] ||= []).push(a);
  const ytdBefore = await repo.yearToDate(client, { employeeIds: ids, entityId: run.entity_id, periodCode: period });

  const lines = [];
  for (const emp of roster) {
    const id = emp.employee_id;
    const att = attendance[period][id] || {};
    const unpaidDays = Math.round((leaveDays[`${id}|${period}`] || 0) * 100) / 100;
    const mineByMonth = slipsOf[id] || {};
    const late = timeoff.lateChanges({
      months: paidPeriods.map((p) => ({
        period: p, slip: mineByMonth[p], attendance: (attendance[p] || {})[id] || {},
        leave_days: leaveDays[`${id}|${p}`] || 0, working_days: mineByMonth[p] ? workingDays(id, p) : 0,
      })),
      laterSlips: Object.values(mineByMonth),
    });
    const plans = plansOf[id] || [];
    const built = inputs.buildInputs({
      emp,
      periodCode: period,
      allowances: allowances[id] || [],
      earnings: earningsOf[id] || [],
      attendance: {
        attendance_deduction: att.attendance_deduction,
        unpaid_leave_deduction: unpaidDays ? timeoff.leaveAmount(emp.base_salary, unpaidDays, workingDays(id, period)) : 0,
      },
      lateTimeOff: late,
      plans,
    });
    if (built.employed.days <= 0) continue;
    const slip = computePayslip(emp, { ...built.opts, config: cfg });
    slip.employment = built.employed;
    // The counts behind the figures, so a payslip explains itself without a
    // second query.
    slip.attendance = {
      reconciled: cover.complete,
      days_read: cover.read,
      days_expected: cover.total,
      late_days: Number(att.late_days || 0),
      absent_days: Number(att.absent_days || 0),
      unpaid_leave_days: unpaidDays,
      waived_days: Number(att.waived_days || 0),
    };
    const ytd = ytdBefore[id] || {};
    // Year to date INCLUDING this month, which is what a payslip prints.
    slip.ytd = {
      gross: Math.round(Number(ytd.gross || 0)) + slip.gross,
      taxable: Math.round(Number(ytd.taxable || 0)) + slip.taxable_gross,
      cnps: Math.round(Number(ytd.cnps || 0)) + slip.employee.cnps_pension,
      irpp: Math.round(Number(ytd.irpp || 0)) + slip.employee.irpp + slip.employee.cac,
      net: Math.round(Number(ytd.net || 0)) + slip.net_pay,
    };

    // What the run intends to take from each plan. PENDING until validated.
    const instalments = [];
    for (const d of slip.post_tax_deductions) {
      const planId = d.ref && d.ref.startsWith("salary_advance:") ? d.ref.slice("salary_advance:".length) : null;
      if (!planId) continue;
      if (d.amount > 0) instalments.push({ advanceId: planId, amount: d.amount });
      const plan = plans.find((x) => x.salary_advance_id === planId);
      // What the plan still holds once this month is taken: the payslip prints
      // it beside the line, and the employee reads it as "still owed".
      if (plan) Object.assign(d, { outstanding_after: Math.max(0, Math.round(Number(plan.outstanding) - d.amount)) });
    }

    // What the run page lists before anybody submits: each one names the
    // employee, so the screen can link straight to the line.
    const mine = [...built.warnings];
    for (const d of slip.post_tax_deductions) {
      if (d.legal_warning) mine.push({ code: d.legal_warning, label: d.label, ref: d.ref });
      if (d.limited_by && d.amount < d.requested) mine.push({ code: d.limited_by === "LEGAL_CAP" ? "CAPPED_BY_LAW" : "CAPPED_BY_NET", label: d.label, ref: d.ref, requested: d.requested, amount: d.amount });
    }
    for (const w of waitingOf[id] || []) mine.push({ code: "ADVANCE_NOT_PAID", label: inputs.DEDUCTION_LABEL[w.kind] || "Deduction", ref: `salary_advance:${w.salary_advance_id}` });
    if (slip.withholding_shortfall > 0) mine.push({ code: "WITHHOLDING_SHORTFALL", amount: slip.withholding_shortfall });
    slip.warnings = mine;
    lines.push({ emp, slip, instalments });
  }
  return { cfg, cover, lines };
}

/**
 * Who would be paid something else if this payroll were computed again now
 * (PAY-13): a lateness waived, a salary changed, a deduction paused, somebody
 * added or gone. Compares the figures themselves, so nothing has to remember
 * to say that it changed. Empty when the payroll still stands.
 */
async function changedSince(client, run, items) {
  const cfg = run.config_snapshot && Object.keys(run.config_snapshot).length ? run.config_snapshot : null;
  const { lines } = await prepare(client, run, { cfg });
  const n = (v) => Math.round(Number(v) || 0);
  const stored = new Map(items.map((i) => [String(i.employee_id), i]));
  const out = [];
  for (const { emp, slip, instalments } of lines) {
    const was = stored.get(String(emp.employee_id));
    stored.delete(String(emp.employee_id));
    const b = (was && was.breakdown) || {};
    const plans = (b.post_tax_deductions || []).filter((d) => String(d.ref || "").startsWith("salary_advance:") && n(d.amount) > 0)
      .map((d) => `${d.ref}=${n(d.amount)}`).sort().join();
    const nowPlans = instalments.map((x) => `salary_advance:${x.advanceId}=${n(x.amount)}`).sort().join();
    if (!was || n(was.gross) !== slip.gross || n(was.net_pay) !== slip.net_pay
      || n(b.total_employer_charges) !== slip.total_employer_charges || plans !== nowPlans) {
      out.push({ employee_id: emp.employee_id, employee_name: emp.full_name });
    }
  }
  for (const left of stored.values()) out.push({ employee_id: left.employee_id, employee_name: left.employee_name || null });
  return out;
}

module.exports = { prepare, ratesFor, changedSince, assertCountry, assertCurrency, names, CURRENCY };
