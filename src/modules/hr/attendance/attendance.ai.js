/** AI action manifest (AI_READINESS Rule 1) for attendance. */
"use strict";

const service = require("./attendance.service");
const bonus = require("./attendance.bonus");
const reconcile = require("./attendance.reconcile");
const validator = require("./attendance.validator");
const { z } = require("zod");
const { asks, idFrom, ids, day, word, flag } = require("../../../services/ai/read-facts");

module.exports = {
  entity: "attendance",
  module_key: "MOD-14",
  screens: ["attendance"],

  reads: [
    {
      key: "list_attendance", service: service.list,
      schema: asks({
        employee_id: idFrom("list_employees").optional(),
        employee_ids: ids("Several people, by the ids list_employees gives").optional(),
        department: word("One department, as list_employees gives it").optional(),
        date: day("One day only").optional(),
        from: day("The first day").optional(),
        to: day("The last day").optional(),
        open: flag("Only the people still clocked in").optional(),
        q: word("Part of a person's name").optional(),
      }),
      permission: { module: "MOD-14", action: "view" }, describe: "List attendance logs (clock-in/out), of one person or everybody, on one day or between two.",
    },
    { key: "get_attendance", service: service.get, permission: { module: "MOD-14", action: "view" }, describe: "Get one attendance log by id." },
    {
      key: "list_held_punches",
      service: (c) => service.reviewQueue(c),
      permission: { module: "MOD-14", action: "view" },
      describe: "List clock-ins held for a manager's decision (off-site or unapproved device under a block policy, or an offline time that does not add up). A held punch is not paid until approved.",
    },
    {
      key: "get_attendance_charges",
      service: (c) => service.charges(c),
      permission: { module: "MOD-14", action: "view" },
      describe: "Say whether this company charges for lateness and absence (the company-wide switch, off by default) and how many lateness or absence house rules are switched on behind it.",
    },
    {
      key: "get_clock_in_rules",
      service: (c) => service.clockRules(c),
      permission: { module: "MOD-14", action: "view" },
      describe: "Say what happens to a clock-in away from every worksite (`away`) and to one from a device nobody has approved (`device`): off = it counts, warn = it counts and is flagged, block = it is held until a manager approves it.",
    },
    {
      key: "get_attendance_bonus_rule",
      service: (c) => bonus.rule(c),
      permission: { module: "MOD-14", action: "view" },
      describe: "Say whether this company gives an attendance bonus (off by default), the two marks a person must reach in the month (share of working days attended, share of attended days on time) and the amount.",
    },
    {
      key: "get_attendance_bonus_month",
      service: (c, p, actor) => bonus.month(c, { month: p.month, actor }),
      schema: asks({ month: word("The month, YYYY-MM") }),
      permission: { module: "MOD-14", action: "approve" },
      describe: "List who reached the attendance bonus in a month, with both percentages and whether the bonus is confirmed or paid. Confirming a name is done by a person, on Attendance, Bonus. Params: month (YYYY-MM).",
    },
  ],

  writes: [
    {
      key: "set_attendance_charges",
      service: (c, p, actor) => service.setCharges(c, { enabled: p.enabled === true, actor }),
      schema: validator.schemas.chargesSwitch,
      permission: { module: "MOD-14", action: "approve" },
      confirm: true,
      describe: "Switch lateness and absence charges on or off for the whole company. Off, days still read Late or Absent but cost nothing; days already charged stay as they are and the house rules are kept.",
    },
    {
      key: "set_clock_in_rules",
      service: (c, p, actor) => service.setClockRules(c, { away: p.away, device: p.device, actor }),
      schema: validator.schemas.clockRules,
      permission: { module: "MOD-14", action: "approve" },
      confirm: true,
      describe: "Choose what happens to a clock-in away from every worksite (`away`) or from a device nobody has approved (`device`), for the whole company: off = it counts, warn = it counts and is flagged, block = it is held until a manager approves it. Clock-ins already made stay as they are.",
    },
    {
      key: "create_attendance",
      service: (c, p, actor) => service.create(c, { data: p, actor }),
      schema: validator.schemas.create,
      permission: { module: "MOD-14", action: "create" },
      confirm: true,
      describe: "Log a clock-in for an employee (optional GPS).",
    },
    {
      key: "update_attendance",
      service: (c, p, actor) => (({ attendance_id, ...patch }) => service.update(c, { id: attendance_id, patch, actor }))(p),
      schema: validator.schemas.aiUpdate,
      permission: { module: "MOD-14", action: "edit" },
      confirm: true,
      describe: "Correct one clock-in by id: its clock-in time, clock-out time or employee. Not one's own.",
    },
    {
      key: "review_held_punch",
      service: (c, p, actor) => service.reviewPunch(c, { id: p.attendance_id, decision: p.decision, note: p.note || null, actor }),
      schema: validator.schemas.reviewDecision.extend({ attendance_id: z.string().guid() }),
      permission: { module: "MOD-14", action: "approve" },
      confirm: true,
      describe: "Approve or reject a held clock-in. Approving makes the day count for pay; rejecting needs a reason.",
    },
    {
      key: "correct_attendance_day",
      service: (c, p, actor) => reconcile.correctDay(c, { id: p.attendance_day_id, status: p.status, reason: p.reason || null, actor }),
      schema: validator.schemas.correctDay.and(z.object({ attendance_day_id: z.string().guid() })),
      permission: { module: "MOD-14", action: "approve" },
      confirm: true,
      describe: "Change one employee's settled attendance day to Present, Absent, On leave or Day off, with a reason (status null undoes the change). The nightly run keeps the change; Absent carries the absence deduction, the others none.",
    },
    {
      key: "reopen_attendance",
      service: (c, p, actor) => service.reopen(c, { id: p.attendance_id, clock_out_at: p.clock_out_at || null, actor }),
      schema: validator.schemas.reopen.extend({ attendance_id: z.string().guid() }),
      permission: { module: "MOD-14", action: "edit" },
      confirm: true,
      describe: "Correct how a shift ended. Give clock_out_at (with its time zone) to record the time it really ended; leave it out to remove the clock-out so a shift of today runs again. A shift of an earlier day needs the time.",
    },
    {
      key: "clock_out_attendance",
      service: (c, p, actor) => service.clockOut(c, { id: p.id || null, employeeId: p.employee_id || null, latitude: p.latitude, longitude: p.longitude, actor }),
      schema: validator.schemas.clockOut,
      permission: { module: "MOD-14", action: "edit" },
      confirm: true,
      describe: "Stamp clock-out on an open attendance row.",
    },
  ],
};
