"use strict";
module.exports = {
  MODULE: "MOD-14",
  CREATED: "attendance.created",
  UPDATED: "attendance.updated",
  ARCHIVED: "attendance.archived",
  CLOCKED_IN: "attendance.clocked_in",
  CLOCKED_OUT: "attendance.clocked_out",
  OFFSITE: "attendance.offsite_clock_in",
  SITE_CHANGED: "work_site.changed",
  // A punch from a device that is PENDING or REVOKED. Emitted even when the
  // policy accepted it — under `warn` this event is the only trace.
  UNTRUSTED_DEVICE: "attendance.untrusted_device",
  DEVICE_CHANGED: "hr_device.changed",
  // 14403. A punch a `block` policy used to refuse, written and held instead.
  HELD: "attendance.held_for_review",
  // A manager approved or rejected a held punch.
  REVIEWED: "attendance.reviewed",
  // A location reading that reached the server after its punch.
  LOCATION_ATTACHED: "attendance.location_attached",
  // The employee took back their own clock-out inside the two minutes.
  CLOCK_OUT_UNDONE: "attendance.clock_out_undone",
  // A manager removed a clock-out so the shift runs again.
  REOPENED: "attendance.reopened",
  // A manager entered the time a shift ended, in place of a wrong one.
  CLOCK_OUT_CORRECTED: "attendance.clock_out_corrected",
  // 15120. The system closed an open shift about two hours after the person's
  // end time, at their last recorded activity.
  AUTO_CLOSED: "attendance.auto_closed",
  // HR switched lateness and absence charges on or off.
  CHARGES_CHANGED: "attendance.charges_changed",
  CLOCK_RULES_CHANGED: "attendance.clock_rules_changed",
  // The attendance bonus (PPL-04): its rule, and each name HR confirmed or took back.
  BONUS_RULE_CHANGED: "attendance.bonus_rule_changed",
  BONUS_CONFIRMED: "attendance.bonus_confirmed",
  BONUS_WITHDRAWN: "attendance.bonus_withdrawn",
};
