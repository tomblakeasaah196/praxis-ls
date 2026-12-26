/**
 * The way back of an empty container (owner, 26/12/2026).
 *
 * The shipping line gives a number of days, counted from the day the full
 * container leaves the port, and charges for every day after. They are agreed file
 * by file, so somebody types them on the file. Nothing here ever blocks anybody.
 *
 *   days typed      the last free day: the day it left the port, and that many days
 *   nothing typed   one day after the delivery in the company's own country, and no
 *                   date at all abroad, where the road takes the time it takes
 *
 * Only a last free day that has passed is late. A date the app worked out is an
 * idea of when, nobody's promise: once behind us it is no longer said.
 */
"use strict";

const cal = require("./milestone.calendar");

const DAY = 86400000;
/** The codes every service ships with, and the ones a stage added by hand gets. */
const RETURN = /^EMPTY_(CONTAINER_)?(RETURN|RELEASE)/;
const EXIT = /^(TERMINAL_EXIT|GATE_OUT)/;

const isReturn = (stage) => RETURN.test(String(stage.code || "")) && !stage.is_target_lock;
const isExit = (stage) => EXIT.test(String(stage.code || ""));

/** "2027-01-03" and 10 days: "2027-01-13". Days of the calendar, as the shipping line counts. */
const plusDays = (day, days) => new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);

/**
 * What is known of this file's way back, for one of its stages.
 *
 * @param {object} stage   the stage's row
 * @param {object} known   `{ stages, facts, policy, dayOf, isoDate }`: the file's rows,
 *   `repo.returnFacts`, the company's policy, and how a moment and a date are read
 * @returns {object|null}  null when the stage is not an empty container coming back
 */
function wayBack(stage, { stages, facts, policy, dayOf, isoDate }) {
  if (!isReturn(stage)) return null;
  const { left_on: box, delivery_country: there, home_country: home, free_days: days = null } = facts || {};
  const exit = stages.findLast((s) => isExit(s) && s.status === "DONE" && s.completed_at);
  return {
    days: days === null ? null : Number(days),
    // What a person typed, then the first container still out, then the stage itself.
    leftOn: isoDate(stage.free_from) || isoDate(box) || (exit ? dayOf(exit.completed_at) : null),
    abroad: !!there && !!home && String(there).trim().toUpperCase() !== String(home).trim().toUpperCase(),
    after: policy.emptyReturnDays,
  };
}

/** The last day before the shipping line charges, or null while either half is missing. */
const lastFreeDay = ({ days, leftOn }) => (days !== null && leftOn ? plusDays(leftOn, days) : null);

/**
 * The day it is due back, or null when nobody can say.
 *
 * @param {object} way       what `wayBack` answered
 * @param {Date}   [leaves]  when it is expected to leave the port, until it has
 * @param {Date}   [arrives] when the goods are delivered, or expected to be
 */
function dueBack(spec, way, { leaves = null, arrives = null, now }) {
  const last = lastFreeDay(way);
  if (last) return cal.dueBy(spec, last);
  let day = null;
  if (way.days !== null) day = leaves && plusDays(cal.localDate(spec, leaves), way.days);
  else if (!way.abroad && arrives) day = cal.localDate(spec, cal.addWorkingDays(spec, arrives, way.after));
  const due = day ? cal.dueBy(spec, day) : null;
  return due && now <= due ? due : null;
}

module.exports = { RETURN, EXIT, isReturn, isExit, wayBack, lastFreeDay, dueBack, plusDays };
