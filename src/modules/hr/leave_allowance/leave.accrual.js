/**
 * Leave accrual for ONE employee and ONE leave type: the body of the nightly
 * job (src/jobs/handlers/leave-accrual.js), lifted out so the employee import
 * and Leave Settings can run it too. Kept beside the repo and rules it
 * composes, rather than in the job, so a module never has to require a job
 * handler.
 *
 * ── WHAT ONE RUN DOES (15450, owner decisions of 16 Dec 2026) ─────────────
 *
 *   1. CREDITS. A monthly type (annual leave) earns its rate for each month
 *      served this year; a yearly type (sick, maternity, compassionate) gets
 *      its whole allowance once, on 1 January or on the hire date in the first
 *      year. Both post an ACCRUAL line, at the company default, once.
 *   2. TOPS UP. A personal allowance (Leave Settings) or a changed yearly
 *      default is the difference between what a month should hold and what the
 *      ledger holds for it, posted as an ADJUSTMENT that names the month.
 *      Recomputed on every run, so setting, changing, re-dating or removing a
 *      personal allowance posts only the difference, and a re-run posts nothing.
 *   2b. FOLLOWS THE HIRE DATE (LEA-03, owner, 17 Dec 2026). A month served
 *      and never credited is credited; a month credited and no longer served
 *      (the hire date moved later) is taken back with an ADJUSTMENT naming
 *      it. A month up to an imported opening balance is never touched either
 *      way: the stated balance already counted it. See `rules.monthPlan`.
 *   3. CLOSES LAST YEAR (monthly types). Use it or lose it: what was left on
 *      31 December lapses (FORFEIT, on last year) above the type's carry-over
 *      limit, and the rest carries (CARRYOVER, on this year). Also converges:
 *      a re-run finds nothing left to move.
 *
 * Only the current year is topped up: a date in an earlier year reaches back to
 * 1 January, never into a closed year.
 */
"use strict";

const repo = require("./leave_allowance.repo");
const rules = require("./leave.rules");

const round = (n) => Math.round(n * 100) / 100;
const two = (n) => String(n).padStart(2, "0");

/** The note a top-up line carries: why this month moved, in words. */
function topUpNote({ kind, override, year, month, target }) {
  if (override && rules.overrideCovers(override, { kind, year, month })) {
    const unit = kind === "yearly" ? `${rules.dayCount(Number(override.days))} a year` : `${rules.dayCount(Number(override.days))} a month`;
    return `Own allowance from ${rules.dayFirst(override.effective_from)}: ${unit}`;
  }
  if (kind === "yearly") return `Allowance for ${year} changed to ${rules.dayCount(target)}`;
  return `Back to the company rate for ${two(month)}/${year}`;
}

/** The note a take-back line carries (LEA-03): the month was not served. */
function takeBackNote({ hired_on, year, month }) {
  return hired_on
    ? `Hire date moved to ${rules.dayFirst(hired_on)}: ${two(month)}/${year} not served`
    : `${two(month)}/${year} not served`;
}

/**
 * Bring one employee's ledger for one leave type up to date for `year`.
 * Returns how many lines were posted. `override` is the person's allowance
 * for this type: pass null for none, or leave it out to have it read here.
 */
async function accrueEmployee(client, { emp, type, upto, year, override }) {
  const kind = rules.grantKind(type);
  if (kind === "none") return 0;
  if (!rules.appliesTo(type, emp.gender)) return 0;
  const own = override === undefined
    ? await repo.findOverride(client, { employeeId: emp.employee_id, leaveTypeId: type.leave_type_id })
    : override;

  const ledger = () => repo.ledgerFor(client, { employeeId: emp.employee_id, leaveTypeId: type.leave_type_id, year });
  let posted = 0;

  /* ── 1. Credits ── */
  let months;
  if (kind === "monthly") {
    // LEA-03: which months to credit, and which to take back, under the hire
    // date as it stands now and any opening balance the import stated.
    const plan = rules.monthPlan({ entries: await ledger(), hired_on: emp.hired_on, upto, year });
    for (const m of plan.takeBack) {
      await repo.insertLedger(client, {
        employee_id: emp.employee_id,
        leave_type_id: type.leave_type_id,
        period_year: m.year,
        period_month: m.month,
        kind: "ADJUSTMENT",
        days: -round(m.days),
        note: takeBackNote({ hired_on: emp.hired_on, year: m.year, month: m.month }),
      });
      posted += 1;
    }
    months = plan.credit;
    const rate = Number(type.accrual_days_per_month);
    const cap = type.max_days_per_year === null ? null : Number(type.max_days_per_year);
    // What this employee has already earned this year, so the cap is enforced
    // against the ledger rather than against a count of months.
    let accrued = rules.balanceFrom(await ledger()).accrued;
    for (const m of months) {
      const room = cap === null ? rate : Math.min(rate, cap - accrued);
      // At the ceiling. Nothing to post, and nothing to record either, since
      // the ledger's CHECK refuses a zero movement. A later run re-evaluates
      // it, which is right: the cap can be raised.
      if (!(room > 0)) break;
      const row = await repo.insertAccrual(client, {
        employee_id: emp.employee_id,
        leave_type_id: type.leave_type_id,
        period_year: m.year,
        period_month: m.month,
        days: round(room),
        note: `Accrual ${two(m.month)}/${m.year}`,
      });
      // Null = this month was already posted (ON CONFLICT DO NOTHING). The
      // ledger read above already counted it, so `accrued` must not move.
      if (row) {
        posted += 1;
        accrued += Number(row.days);
      }
    }
  } else {
    // Yearly: the whole allowance, once, from 1 January or the hire date.
    // Not yet started (a hire recorded ahead of the first day) earns nothing
    // until that day. No hire date at all is treated as started.
    const hired = rules.parseDate(emp.hired_on);
    const startedIso = hired ? `${hired.y}-${two(hired.m)}-${two(hired.d)}` : null;
    months = !startedIso || (startedIso <= upto && hired.y <= year) ? [{ year, month: 1 }] : [];
    const allowance = Number(type.max_days_per_year);
    if (months.length && allowance > 0) {
      const row = await repo.insertAccrual(client, {
        employee_id: emp.employee_id,
        leave_type_id: type.leave_type_id,
        period_year: year,
        period_month: 1,
        days: round(allowance),
        note: `Allowance for ${year}`,
      });
      if (row) posted += 1;
    }
  }

  /* ── 2. Top-ups ── */
  if (months.length) {
    const entries = await ledger();
    const cap = kind === "monthly" && type.max_days_per_year !== null ? Number(type.max_days_per_year) : null;
    let accrued = rules.balanceFrom(entries).accrued;
    for (const m of months) {
      const inMonth = entries.filter((e) => Number(e.period_month) === m.month);
      const base = inMonth.filter((e) => e.kind === "ACCRUAL").reduce((s, e) => s + Number(e.days), 0);
      const topped = inMonth.filter((e) => e.kind === "ADJUSTMENT").reduce((s, e) => s + Number(e.days), 0);
      let diff = rules.topUpFor({
        kind, override: own, defaultDays: type.max_days_per_year, base, topped, year: m.year, month: m.month,
      });
      // A monthly cap still holds: a personal rate cannot earn past it.
      if (diff > 0 && cap !== null) diff = round(Math.min(diff, cap - accrued));
      if (!diff || Math.abs(diff) < 0.01) continue;
      await repo.insertLedger(client, {
        employee_id: emp.employee_id,
        leave_type_id: type.leave_type_id,
        period_year: m.year,
        period_month: m.month,
        kind: "ADJUSTMENT",
        days: diff,
        note: topUpNote({ kind, override: own, year: m.year, month: m.month, target: round(base + topped + diff) }),
      });
      accrued += diff;
      posted += 1;
    }
  }

  /* ── 3. Last year's close ── */
  if (kind === "monthly") posted += await closeYear(client, { emp, type, year });

  return posted;
}

/**
 * Use it or lose it (owner, 16 Dec 2026): on the first run of a new year, what
 * a monthly type left unused on 31 December lapses above its carry-over limit
 * (0 for annual leave) and the rest carries. A negative balance is left as it
 * is: a debt is not a lapse.
 */
async function closeYear(client, { emp, type, year }) {
  const prev = year - 1;
  const before = await repo.ledgerFor(client, { employeeId: emp.employee_id, leaveTypeId: type.leave_type_id, year: prev });
  if (!before.length) return 0;
  let left = rules.balanceFrom(before).balance;
  if (!(left > 0)) return 0;
  let posted = 0;
  const cap = Number(type.max_carryover_days) || 0;
  if (left - cap >= 0.01) {
    await repo.insertLedger(client, {
      employee_id: emp.employee_id,
      leave_type_id: type.leave_type_id,
      period_year: prev,
      kind: "FORFEIT",
      days: -round(left - cap),
      note: `Unused on 31/12/${prev}: lapsed`,
    });
    left = cap;
    posted += 1;
  }
  if (left >= 0.01) {
    const now = await repo.ledgerFor(client, { employeeId: emp.employee_id, leaveTypeId: type.leave_type_id, year });
    const carried = now.filter((e) => e.kind === "CARRYOVER").reduce((s, e) => s + Number(e.days), 0);
    const owed = round(left - carried);
    if (owed >= 0.01) {
      await repo.insertLedger(client, {
        employee_id: emp.employee_id,
        leave_type_id: type.leave_type_id,
        period_year: year,
        kind: "CARRYOVER",
        days: owed,
        note: `Carried over from ${prev}`,
      });
      posted += 1;
    }
  }
  return posted;
}

module.exports = { accrueEmployee, closeYear };
