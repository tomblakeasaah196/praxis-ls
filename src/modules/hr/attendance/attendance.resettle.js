/**
 * Something decided late changes what a past day was: Monday's sick leave
 * approved on Wednesday turns Monday's Absent into On Leave (TIM-06), and a
 * suspension recorded with an earlier start does the same (TIM-16).
 *
 * The nightly run only settles yesterday, so the person's own past days in the
 * span are settled again here, and nobody else's.
 *
 * Best effort inside the decision: a day that cannot be settled must not undo
 * the approval, and Run a Day Again still can.
 */
"use strict";

const { bestEffort } = require("./attendance.best-effort");
const { addDays } = require("./attendance.shift");
const { localDate } = require("./attendance.rules");
const { isoOf } = require("../leave_allowance/leave.rules");
const { logger } = require("../../../config/logger");

/** A year is the longest span there is; a mistyped 2016 must not run ten. */
const LONGEST = 366;

async function resettleDays(client, { employeeId, from, to, actor = {} }) {
  const start = isoOf(from);
  const end = isoOf(to);
  if (!employeeId || !start || !end) return 0;
  const reconcile = require("./attendance.reconcile");
  try {
    return await bestEffort(client, "attendance_resettle", async () => {
      const yesterday = addDays(localDate(new Date(), await reconcile.timezoneOf(client)), -1);
      const last = end < yesterday ? end : yesterday;
      let done = 0;
      for (let day = start; day <= last && done < LONGEST; day = addDays(day, 1)) {
        await reconcile.reconcileDate(client, { date: day, actor, employeeIds: [employeeId], quiet: true });
        done += 1;
      }
      return done;
    });
  } catch (err) {
    logger.error({ err, employeeId, from: start, to: end }, "[attendance] could not settle the days a late decision changed");
    return 0;
  }
}

module.exports = { resettleDays };
