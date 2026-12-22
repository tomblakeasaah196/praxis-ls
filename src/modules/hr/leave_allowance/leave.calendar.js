/**
 * Which days a person works, for leave (TIM-08).
 *
 * Leave used to count Saturday and Sunday off for everyone and knew only the
 * holidays on its own list, while Attendance asked the Working Calendar and the
 * person's own week. So a holiday entered in Master Data still cost a day of
 * leave, somebody who works Saturdays was charged five days for a six-day week,
 * and a part-timer paid for days they never work.
 *
 * One calendar now: the resolver Attendance settles a day with
 * (`attendance.calendar.forEmployee`). Leave asks it the same question, so the
 * day a request does not count is the day Attendance does not expect.
 */
"use strict";

const calendar = require("../attendance/attendance.calendar");

/** What the resolver reads about a person. */
const FACTS = "employee_id, full_name, hired_on, gender, is_active, entity_id, work_days, work_schedule, expected_start_time, grace_minutes";

/**
 * `(iso) => boolean` for each of these people: does this person work on this
 * date? `employees` carry the FACTS columns. One read of the calendars for all.
 */
async function workingDaysOf(client, employees = []) {
  const ctx = await calendar.loadContext(client, { entityIds: employees.map((e) => e && e.entity_id) });
  const out = new Map();
  for (const emp of employees) {
    if (!emp) continue;
    out.set(emp.employee_id, (iso) => {
      const day = calendar.forEmployee(ctx, emp, iso);
      return day.isWorkingDay && !day.isHoliday;
    });
  }
  return out;
}

/** The same for one person. An unknown person gets the company's own week. */
async function workingDayOf(client, employee) {
  const emp = employee || { employee_id: null };
  return (await workingDaysOf(client, [emp])).get(emp.employee_id);
}

module.exports = { FACTS, workingDaysOf, workingDayOf };
