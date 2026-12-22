"use strict";
/**
 * When a query has to be answered by, when nobody chose a date.
 *
 * The end of a working day that leaves the person at least 48 hours. The day is
 * asked of the calendar Attendance and Leave use, for that person: a query
 * raised on 22 December gave Christmas Day as its deadline, because the default
 * knew weekends and nothing else (22/12/2026).
 */
const { hrDiscipline } = require("@praxis/shared");
const leaveCalendar = require("../leave_allowance/leave.calendar");

/**
 * The deadline as an ISO instant. `employeeId` null asks the company's own week.
 * `hours` defaults to the 48 the shared rule gives.
 */
async function answerBy(client, { employeeId = null, hours, timeZone, now = new Date() } = {}) {
  let person = null;
  if (employeeId) {
    const { rows } = await client.query(
      `SELECT ${leaveCalendar.FACTS} FROM employee WHERE employee_id = $1`,
      [employeeId],
    );
    person = rows[0] || null;
  }
  const isWorkingDay = await leaveCalendar.workingDayOf(client, person);
  return hrDiscipline.defaultDueAt(now, { ...(hours ? { hours } : {}), timeZone, isWorkingDay }).toISOString();
}

module.exports = { answerBy };
