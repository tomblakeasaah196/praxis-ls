/**
 * Time not worked, as payroll takes it: this month's, and what a month already
 * paid did not know about yet (owner, 22/12/2026).
 *
 * ── THIS MONTH ─────────────────────────────────────────────────────────────
 *
 * UNPAID LEAVE is read from the approved requests (leave.pay), days still to
 * come included, in WORKING days, and priced over the working days this person
 * has in the month. A Friday to Monday costs two days, a half day costs half.
 * It used to be read from the settled attendance days, which knew nothing of
 * next week, priced a weekend like a working day, and in a company that does
 * not clock in were never written at all.
 *
 * LATENESS AND ABSENCE are what attendance settled, priced on the day.
 *
 * ── A MONTH ALREADY PAID ───────────────────────────────────────────────────
 *
 * Payroll is often prepared before the month ends, and something that happened
 * after it was never taken, that month or the next. So for each of the months
 * just before this one, what the month owes TODAY is compared with what its
 * payslip and the payslips since have taken for it. The difference is its own
 * line on this month's payslip, naming the month. It goes both ways: a lateness
 * waived after the salaries went out is given back.
 *
 * Nothing is stored about the comparison. The payslips are the record, so a
 * payroll that is cancelled and run again carries the right figures by itself.
 *
 * Pure: `payroll.prepare` reads the database and hands the rows in.
 */
"use strict";

const round = (n) => Math.round(Number(n) || 0);
const num = (v) => Number(v) || 0;

/** How many months back a late change is still looked for. */
const LOOK_BACK = 3;

/** "2027-01" and 2 → ["2026-11", "2026-12"], oldest first. */
function monthsBefore(periodCode, count = LOOK_BACK) {
  const [y, m] = String(periodCode).split("-").map(Number);
  const out = [];
  for (let i = count; i >= 1; i -= 1) {
    const d = new Date(Date.UTC(y, m - 1 - i, 1));
    out.push(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`);
  }
  return out;
}

/** Unpaid leave days, priced over this person's working days in that month. */
function leaveAmount(baseSalary, days, workingDays) {
  if (!(num(days) !== 0) || !(num(workingDays) > 0)) return 0;
  return round((num(baseSalary) * Math.min(num(days), num(workingDays))) / num(workingDays));
}

/** What the payslips since have already taken (or given back) for `period`. */
function carriedFor(slips, period, kind) {
  let amount = 0;
  let days = 0;
  for (const s of slips || []) {
    for (const l of s.late_time_off || []) {
      if (l.period !== period || l.kind !== kind) continue;
      amount += num(l.amount);
      days += num(l.days);
    }
  }
  return { amount, days };
}

/**
 * One person's late changes.
 *
 * @param months      [{ period, slip, attendance, leave_days, working_days }], the
 *                    paid months to look at, oldest first. `slip` is the
 *                    payslip of that month (absent when they were not on it),
 *                    `attendance` what the month owes today.
 * @param laterSlips  every payslip of theirs in those paid months, for what was
 *                    already carried
 * @returns [{ period, kind, days, amount }], amount positive when it is taken
 */
function lateChanges({ months = [], laterSlips = [] }) {
  const out = [];
  for (const m of months) {
    // Not on that payroll: nothing was paid, so there is nothing to take back.
    if (!m.slip) continue;
    const taken = carriedFor(laterSlips, m.period, "ATTENDANCE");
    const owed = round(num(m.attendance && m.attendance.attendance_deduction));
    const time = owed - round(num(m.slip.absence_deduction)) - taken.amount;
    if (time) {
      const att = m.slip.attendance || {};
      const now = num(m.attendance && m.attendance.late_days) + num(m.attendance && m.attendance.absent_days);
      out.push({ period: m.period, kind: "ATTENDANCE", days: now - num(att.late_days) - num(att.absent_days) - taken.days, amount: time });
    }
    const leaveTaken = carriedFor(laterSlips, m.period, "UNPAID_LEAVE");
    const days = Math.round((num(m.leave_days) - num(m.slip.attendance && m.slip.attendance.unpaid_leave_days) - leaveTaken.days) * 100) / 100;
    if (days) {
      const amount = Math.sign(days) * leaveAmount(m.slip.base_salary, Math.abs(days), m.working_days);
      if (amount) out.push({ period: m.period, kind: "UNPAID_LEAVE", days, amount });
    }
  }
  return out;
}

module.exports = { LOOK_BACK, monthsBefore, leaveAmount, lateChanges };
