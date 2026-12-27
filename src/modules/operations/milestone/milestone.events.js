"use strict";
/**
 * MOD-31 event keys.
 *
 * The scheduling events exist so that "the schedule moved" is something the
 * notification engine, the Control Tower and (later) the client portal can
 * subscribe to, rather than something a user discovers by reopening the file.
 * SLA_BREACH_FORECAST is the important one: it fires when the remaining floors
 * no longer fit before a locked commitment — i.e. while the date can still be
 * renegotiated, not on the day it is missed.
 */
module.exports = {
  MODULE: "MOD-31",
  /* The stages a service opens its files with, as they were and as they are now.
   * Audit only: nothing subscribes to it. */
  SERVICE_STAGES_SAVED: "milestone.service_stages_saved",
  INSTANTIATED: "milestone.instantiated",
  ADVANCED: "milestone.advanced",
  REOPENED: "milestone.reopened",
  /* 15758: the document a milestone asked for, added after it was completed
   * without one. Audit only: nothing subscribes to it. */
  DOCUMENT_ADDED: "milestone.document_added",
  DOCUMENT_SHOWN: "milestone.document_shown",
  STAGE_INSERTED: "milestone.stage_inserted",
  /* 15920: one file's own stages, changed by a person. Audit only. */
  STAGE_MOVED: "milestone.stage_moved",
  STAGE_EDITED: "milestone.stage_edited",
  STAGE_TAKEN_OFF: "milestone.stage_taken_off",
  STAGE_PUT_BACK: "milestone.stage_put_back",
  /* 15921: the stage's note, the team's or the client's. Audit only. */
  NOTE_SAVED: "milestone.note_saved",
  /* 15922: the days agreed with the shipping line for an empty container (audit
   * only), and the reminder before the last one. */
  FREE_DAYS_SAVED: "milestone.free_days_saved",
  EMPTY_DUE: "milestone.empty_due",
  /* 15070 — a PERSON moved the delivery promise (the Milestones screen, the
   * file's form, or Praxis AI). Not REBASELINED: that is the engine re-forecasting
   * on its own. The payload carries the two dates and the source, never the
   * reason, so nothing subscribed to it can leak the internal why to a client. */
  COMMITTED_DATE_CHANGED: "milestone.committed_date_changed",
  REBASELINED: "milestone.rebaselined",
  OVERDUE: "milestone.overdue",
  SLA_BREACH_FORECAST: "milestone.sla_breach_forecast",
  LOCK_RELEASED: "milestone.lock_released",
};
