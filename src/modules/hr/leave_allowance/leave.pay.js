/**
 * Approved unpaid leave, for payroll: the one answer to "how many working days
 * does this period take off this person's pay?"
 *
 * Payroll read it off `attendance_day` before, which only knows days that have
 * already been settled: unpaid leave approved for next week, or approved after
 * the day had passed, never reached the payslip. This reads the leave itself.
 *
 *   - APPROVED unpaid leave only; a cancelled request is not in it, and one
 *     ended early counts the days that were taken;
 *   - WORKING days: the Working Calendar and the person's own week, the same
 *     resolver Attendance uses. A holiday or a day off inside the leave takes
 *     nothing, because the person was not going to be paid for working it;
 *   - half days at half;
 *   - days to come included: the period is the only limit.
 */
"use strict";

const rules = require("./leave.rules");
const leaveCalendar = require("./leave.calendar");

/**
 * @param {object} client
 * @param {object} o
 * @param {string} o.from  ISO date, inclusive
 * @param {string} o.to    ISO date, inclusive
 * @param {string[]} [o.employeeIds]  only these people; everyone when left out
 * @returns {Promise<Array<{
 *   employee_id: string,
 *   days: number,
 *   dates: Array<{ date: string, days: number, leave_request_id: string }>,
 *   requests: Array<{ leave_request_id: string, leave_type_name: string, starts_on: string, ends_on: string, days: number }>,
 * }>>}  one row per person with at least one such day, `days` summed
 */
async function unpaidDaysInPeriod(client, { from, to, employeeIds = null } = {}) {
  const start = rules.isoOf(from);
  const end = rules.isoOf(to);
  if (!start || !end || end < start) throw new Error(`unpaidDaysInPeriod: unusable period ${from} to ${to}`);
  const only = Array.isArray(employeeIds) ? employeeIds.filter(Boolean) : null;
  if (only && !only.length) return [];

  const params = [start, end];
  if (only) params.push(only);
  const { rows } = await client.query(
    `SELECT lr.leave_request_id, lr.employee_id, lr.starts_on, lr.ends_on,
            lr.half_day_start, lr.half_day_end, lt.name AS leave_type_name
       FROM leave_request lr
       JOIN leave_type lt ON lt.leave_type_id = lr.leave_type_id
      WHERE lr.status IN ('APPROVED','TAKEN')
        AND COALESCE(lr.kind, 'leave') = 'leave'
        AND lt.is_paid = false
        AND lr.starts_on <= $2::date AND lr.ends_on >= $1::date
        ${only ? "AND lr.employee_id = ANY($3::uuid[])" : ""}
      ORDER BY lr.employee_id, lr.starts_on, lr.leave_request_id`,
    params,
  );
  if (!rows.length) return [];

  const ids = [...new Set(rows.map((r) => r.employee_id))];
  const { rows: people } = await client.query(
    `SELECT ${leaveCalendar.FACTS} FROM employee WHERE employee_id = ANY($1::uuid[])`,
    [ids],
  );
  const working = await leaveCalendar.workingDaysOf(client, people);

  const byPerson = new Map();
  for (const r of rows) {
    const isWorking = working.get(r.employee_id);
    if (!isWorking) continue;
    const inside = (rules.dayPortions({
      starts_on: r.starts_on, ends_on: r.ends_on,
      half_day_start: r.half_day_start, half_day_end: r.half_day_end,
      // Pay is taken per working day whatever the type counts for its balance.
      counts_working_days: true, isWorking,
    }) || []).filter((p) => p.date >= start && p.date <= end);
    if (!inside.length) continue;
    const person = byPerson.get(r.employee_id) || { employee_id: r.employee_id, days: 0, dates: [], requests: [] };
    for (const p of inside) {
      // Two approvals over the same date cannot take it twice.
      if (person.dates.some((d) => d.date === p.date)) continue;
      person.dates.push({ date: p.date, days: p.days, leave_request_id: r.leave_request_id });
    }
    person.requests.push({
      leave_request_id: r.leave_request_id,
      leave_type_name: r.leave_type_name,
      starts_on: rules.isoOf(r.starts_on),
      ends_on: rules.isoOf(r.ends_on),
      days: rules.sumDays(inside),
    });
    person.days = rules.sumDays(person.dates);
    byPerson.set(r.employee_id, person);
  }
  return [...byPerson.values()];
}

module.exports = { unpaidDaysInPeriod };
