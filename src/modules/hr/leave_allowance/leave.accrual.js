/**
 * Leave accrual for ONE employee and ONE leave type: the body of the nightly
 * job (src/jobs/handlers/leave-accrual.js), lifted out so the employee import
 * can run it too. Kept beside the repo and rules it composes, rather than in
 * the job, so a module never has to require a job handler.
 */
"use strict";

const repo = require("./leave_allowance.repo");
const rules = require("./leave.rules");

/**
 * Post every month this employee has earned of one leave type this year and
 * not yet been credited. Returns how many months were posted. Shared with the
 * employee import, which must bring a person's ledger up to date BEFORE it
 * records an opening balance: otherwise the next nightly run would backfill the
 * same months on top of a balance that already counted them.
 */
async function accrueEmployee(client, { emp, type, upto, year }) {
  let posted = 0;
  const rate = Number(type.accrual_days_per_month);
  if (!(rate > 0)) return 0;
  const cap = type.max_days_per_year === null ? null : Number(type.max_days_per_year);

  // What this employee has already accrued this year, so the cap is
  // enforced against the ledger rather than against a count of months.
  const entries = await repo.ledgerFor(client, {
    employeeId: emp.employee_id,
    leaveTypeId: type.leave_type_id,
    year,
  });
  let accrued = rules.balanceFrom(entries).accrued;

  const months = rules.accrualMonths({ hired_on: emp.hired_on, upto, year });
  for (const m of months) {
    const room = cap === null ? rate : Math.min(rate, cap - accrued);
    // At the ceiling. Nothing to post — and nothing to record either, since
    // the ledger's CHECK refuses a zero movement. A later run re-evaluates
    // it, which is right: the cap can be raised.
    if (!(room > 0)) break;
    const row = await repo.insertAccrual(client, {
      employee_id: emp.employee_id,
      leave_type_id: type.leave_type_id,
      period_year: m.year,
      period_month: m.month,
      days: Math.round(room * 100) / 100,
      note: `Accrual ${String(m.month).padStart(2, "0")}/${m.year}`,
    });
    // Null = this month was already posted (the ON CONFLICT above). The
    // ledger read at the top already counted it, so `accrued` must not move.
    if (row) {
      posted += 1;
      accrued += Number(row.days);
    }
  }
  return posted;
}

module.exports = { accrueEmployee };
