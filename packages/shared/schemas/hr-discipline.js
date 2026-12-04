"use strict";
/**
 * HR discipline: a query, the employee's answer, the sanction (tracker I-07).
 *
 * ── WHY THIS IS SHARED ─────────────────────────────────────────────────────
 *
 * The Discipline tab offers the sanction types, marks the serious ones as
 * "needs the CEO's approval", and pre-fills the answer deadline. The API
 * refuses a type it no longer issues and decides which sanctions wait for
 * approval. Two copies of either list disagree, and the visible failure is a
 * sanction the dialog said would take effect at once arriving as "awaiting
 * approval", or a type the dialog offered refused with a 422.
 *
 * ── THE OWNER'S RULES (4 Dec 2026) ─────────────────────────────────────────
 *
 *   · Types offered: Warning, Reprimand, Suspension, Demotion, Dismissal.
 *     FINE is not offered: a deduction from pay goes through the payroll
 *     deductions engine. Fines already on file stay readable (LEGACY).
 *   · A Suspension or Dismissal needs the CEO's approval unless the person
 *     issuing it may approve it.
 *   · A query's answer deadline defaults to 48 hours; each query may set its own.
 */

const { z } = require("zod");

const uuid = z.string().guid();
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
/** An instant: ISO with a time, as `DateTimeField` or `toISOString()` gives it. */
const instant = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/);

const QUERY_SEVERITIES = ["INFO", "WARNING", "SERIOUS"];
const SANCTION_TYPES = ["WARNING", "REPRIMAND", "SUSPENSION", "DEMOTION", "DISMISSAL"];
/** Still on file, no longer issued. */
const LEGACY_SANCTION_TYPES = ["FINE"];
/** These wait for the CEO's approval unless the issuer may approve. */
const SERIOUS_SANCTION_TYPES = ["SUSPENSION", "DISMISSAL"];
const SANCTION_STATUSES = ["PENDING_APPROVAL", "ACTIVE", "LIFTED", "REJECTED"];
const DEFAULT_RESPONSE_HOURS = 48;

const isSeriousSanction = (type) => SERIOUS_SANCTION_TYPES.includes(type);

/** The default deadline for a query raised at `from`. */
function defaultDueAt(from = new Date()) {
  return new Date(from.getTime() + DEFAULT_RESPONSE_HOURS * 3600 * 1000);
}

/**
 * Where a case stands, from the query and the sanction that followed it.
 * The API computes the same thing in SQL for the list (hr_discipline.repo.js);
 * this is the copy the case dialog and the tests read.
 */
function caseStage({ query = null, sanction = null, now = new Date() } = {}) {
  if (sanction && sanction.status !== "REJECTED") {
    if (sanction.status === "PENDING_APPROVAL") return "AWAITING_APPROVAL";
    if (sanction.status === "LIFTED") return "LIFTED";
    return "SANCTIONED";
  }
  if (!query) return sanction ? "REJECTED" : "CLOSED";
  if (query.status === "CLOSED") return "CLOSED";
  if (query.status === "RESPONDED") return "TO_DECIDE";
  if (query.due_at && new Date(query.due_at) < now) return "OVERDUE";
  return "AWAITING_ANSWER";
}
const OPEN_STAGES = ["TO_DECIDE", "OVERDUE", "AWAITING_APPROVAL", "AWAITING_ANSWER"];
const CASE_STAGES = [...OPEN_STAGES, "SANCTIONED", "LIFTED", "CLOSED", "REJECTED"];

const text = (max) => z.string().trim().min(1).max(max);

const queryCreate = z.object({
  employee_id: uuid,
  subject: text(200),
  body: text(5000),
  severity: z.enum(QUERY_SEVERITIES).optional(),
  // Omitted: the API sets it DEFAULT_RESPONSE_HOURS from now.
  due_at: instant.optional().nullable(),
});
const queryUpdate = queryCreate.partial();
const queryRespond = z.object({ response: text(5000) });
const queryClose = z.object({ note: z.string().trim().max(2000).optional().nullable() });

const sanctionShape = z.object({
  employee_id: uuid,
  hr_query_id: uuid.optional().nullable(),
  type: z.enum(SANCTION_TYPES),
  reason: text(5000),
  effective_date: day.optional(),
  end_date: day.optional().nullable(),
});
function datesInOrder(v, ctx) {
  if (v.effective_date && v.end_date && v.end_date < v.effective_date) {
    ctx.addIssue({ code: "custom", path: ["end_date"], message: "The end date is before the start date" });
  }
}
const sanctionCreate = sanctionShape.superRefine((v, ctx) => {
  datesInOrder(v, ctx);
  if (v.type === "SUSPENSION" && !v.end_date) {
    ctx.addIssue({ code: "custom", path: ["end_date"], message: "A suspension needs an end date" });
  }
});
/** Who, what kind and which query are fixed once recorded: changing the type
 *  would step around the approval a serious sanction needs. */
const sanctionUpdate = sanctionShape
  .pick({ reason: true, effective_date: true, end_date: true })
  .partial()
  .superRefine(datesInOrder);
const sanctionDecide = z.object({ note: z.string().trim().max(2000).optional().nullable() });
/** One sanction by id: the assistant's writes carry it in the payload. */
const sanctionRef = z.object({ hr_sanction_id: uuid });

/** The Discipline list's filter: which group of stages. */
const CASE_VIEWS = ["open", "closed", "all"];

exports.QUERY_SEVERITIES = QUERY_SEVERITIES;
exports.SANCTION_TYPES = SANCTION_TYPES;
exports.LEGACY_SANCTION_TYPES = LEGACY_SANCTION_TYPES;
exports.SERIOUS_SANCTION_TYPES = SERIOUS_SANCTION_TYPES;
exports.SANCTION_STATUSES = SANCTION_STATUSES;
exports.DEFAULT_RESPONSE_HOURS = DEFAULT_RESPONSE_HOURS;
exports.OPEN_STAGES = OPEN_STAGES;
exports.CASE_STAGES = CASE_STAGES;
exports.CASE_VIEWS = CASE_VIEWS;
exports.isSeriousSanction = isSeriousSanction;
exports.defaultDueAt = defaultDueAt;
exports.caseStage = caseStage;
exports.queryCreate = queryCreate;
exports.queryUpdate = queryUpdate;
exports.queryRespond = queryRespond;
exports.queryClose = queryClose;
exports.sanctionCreate = sanctionCreate;
exports.sanctionUpdate = sanctionUpdate;
exports.sanctionDecide = sanctionDecide;
exports.sanctionRef = sanctionRef;
