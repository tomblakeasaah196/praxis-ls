/**
 * Who is NOT expected at work on a day although their calendar says they are:
 * on approved leave, away on a mission, or suspended.
 *
 * One read for the five places that ask (the nightly run, Not In Yet, the
 * reminders, the question asked at the clock, the settled day), because each of
 * them had its own idea. The reminders knew about leave and not about
 * suspensions; the clock knew about neither, and somebody on approved leave who
 * came in to sign a paper was sent a lateness query (TIM-16, TIM-19, TIM-20).
 */
"use strict";

const LEAVE = "ON_LEAVE";
const MISSION = "ON_MISSION";
const SUSPENDED = "SUSPENDED";

/**
 * Map of employee_id to { status, leave_request_id, is_paid, half_day } for
 * everyone away on `day`. Leave outranks a mission, and both outrank a
 * suspension: a day somebody was granted stays the day they were granted.
 */
async function awayOn(client, day, { employeeIds = null } = {}) {
  const only = Array.isArray(employeeIds) && employeeIds.length ? employeeIds : null;
  const { rows } = await client.query(
    `SELECT lr.employee_id, lr.leave_request_id, lr.kind,
            coalesce(lt.is_paid, true) AS is_paid,
            (lr.half_day_start AND lr.starts_on = $1::date) OR (lr.half_day_end AND lr.ends_on = $1::date) AS half_day
       FROM leave_request lr
       LEFT JOIN leave_type lt ON lt.leave_type_id = lr.leave_type_id
      WHERE lr.status IN ('APPROVED','TAKEN')
        AND coalesce(lr.kind, 'leave') <> 'salary_advance'
        AND lr.starts_on <= $1::date AND lr.ends_on >= $1::date
        AND ($2::uuid[] IS NULL OR lr.employee_id = ANY($2::uuid[]))
      ORDER BY (coalesce(lr.kind, 'leave') = 'mission')`,
    [day, only],
  );
  const away = new Map();
  for (const r of rows) {
    if (away.has(r.employee_id)) continue;
    away.set(r.employee_id, {
      status: r.kind === "mission" ? MISSION : LEAVE,
      leave_request_id: r.leave_request_id,
      is_paid: r.is_paid,
      half_day: r.half_day === true,
    });
  }
  for (const id of await suspendedOn(client, day, { employeeIds: only })) {
    if (!away.has(id)) away.set(id, { status: SUSPENDED, leave_request_id: null, is_paid: true, half_day: false });
  }
  return away;
}

/**
 * The people whose suspension covers `day`, whichever of the two ways HR
 * suspended them: a sanction in Discipline, or Suspend on the employee page
 * (employee_suspension, 15640). Without the second, somebody brought back after
 * a week off would have that week written as absences by the catch-up.
 *
 * A sanction that has run its course still covers the days it did cover, so
 * its status is not asked: only one the CEO never approved does not count.
 * Lifting ends it on the day it was lifted, which `end_date` records.
 */
async function suspendedOn(client, day, { employeeIds = null } = {}) {
  const { rows } = await client.query(
    `SELECT employee_id
       FROM hr_sanction
      WHERE type = 'SUSPENSION'
        AND status IN ('ACTIVE','ENDED','LIFTED')
        AND effective_date <= $1::date
        AND (end_date IS NULL OR end_date >= $1::date)
        AND ($2::uuid[] IS NULL OR employee_id = ANY($2::uuid[]))
      UNION
     SELECT employee_id
       FROM employee_suspension
      WHERE starts_on <= $1::date
        AND (ends_on IS NULL OR ends_on >= $1::date)
        AND ($2::uuid[] IS NULL OR employee_id = ANY($2::uuid[]))`,
    [day, employeeIds],
  );
  return rows.map((r) => r.employee_id);
}

module.exports = { LEAVE, MISSION, SUSPENDED, awayOn, suspendedOn };
