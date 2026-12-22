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
 *     It falls at the END of a working day (22 Dec 2026): 48 hours counted to the
 *     minute gave deadlines at three in the morning and on Sundays.
 *
 * ── AND OF 22 DEC 2026 ─────────────────────────────────────────────────────
 *
 *   · Before the deadline, with no answer, a sanction needs a reason why it
 *     cannot wait: the query promised the employee until then to answer.
 *   · Three lateness queries in three months and Praxis PREPARES a formal
 *     warning (PROPOSED). HR issues it, picks another sanction or drops it
 *     (DROPPED). Nothing prepared reaches the employee until HR issues it.
 *   · A suspension ends by itself after its last day (ENDED).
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
const SANCTION_STATUSES = ["PROPOSED", "PENDING_APPROVAL", "ACTIVE", "ENDED", "LIFTED", "REJECTED", "DROPPED"];
/** These never took effect: the query they followed speaks for the case. */
const VOID_SANCTION_STATUSES = ["REJECTED", "DROPPED"];
const DEFAULT_RESPONSE_HOURS = 48;
/** When a working day ends, for a deadline. */
const DEADLINE_TIME = "17:00";

const isSeriousSanction = (type) => SERIOUS_SANCTION_TYPES.includes(type);

const pad = (n) => String(n).padStart(2, "0");

/** The wall clock at `at` in `timeZone` (the reader's own when absent). */
function wallAt(at, timeZone) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric",
  }).formatToParts(at);
  const g = (type) => Number(parts.find((p) => p.type === type).value);
  return { y: g("year"), m: g("month"), d: g("day"), minutes: g("hour") * 60 + g("minute") };
}

/** The instant a wall-clock time on a date falls at, in `timeZone`. */
function instantAt({ y, m, d }, hhmm, timeZone) {
  const [h, min] = hhmm.split(":").map(Number);
  const guess = Date.UTC(y, m - 1, d, h, min);
  const seen = wallAt(new Date(guess), timeZone);
  return new Date(guess - (Date.UTC(seen.y, seen.m - 1, seen.d, 0, seen.minutes) - guess));
}

/**
 * The default deadline for a query raised at `from`: the end of the first
 * working day that leaves at least DEFAULT_RESPONSE_HOURS to answer.
 *
 * `isWorkingDay(iso)` lets the API ask the Working Calendar; without it,
 * Saturday and Sunday are off, which is what the form knows.
 */
function defaultDueAt(from = new Date(), { hours = DEFAULT_RESPONSE_HOURS, timeZone, time = DEADLINE_TIME, isWorkingDay } = {}) {
  const earliest = new Date(from.getTime() + hours * 3600 * 1000);
  const works = isWorkingDay || ((iso) => ![0, 6].includes(new Date(`${iso}T00:00:00Z`).getUTCDay()));
  const start = wallAt(earliest, timeZone);
  for (let i = 0; i < 31; i += 1) {
    const day = new Date(Date.UTC(start.y, start.m - 1, start.d + i));
    const date = { y: day.getUTCFullYear(), m: day.getUTCMonth() + 1, d: day.getUTCDate() };
    if (!works(`${date.y}-${pad(date.m)}-${pad(date.d)}`)) continue;
    const at = instantAt(date, time, timeZone);
    if (at >= earliest) return at;
  }
  return earliest;
}

/** Can the employee still answer this query, having not done so yet? Until
 *  they have, or the deadline has passed, a sanction needs a reason. */
function stillAnswerable(query, now = new Date()) {
  return !!query && query.status === "OPEN" && !query.response && !!query.due_at && new Date(query.due_at) > now;
}

/**
 * Where a case stands, from the query and the sanction that followed it.
 * The API computes the same thing in SQL for the list (hr_discipline.repo.js);
 * this is the copy the case dialog and the tests read.
 */
function caseStage({ query = null, sanction = null, now = new Date() } = {}) {
  if (sanction && !VOID_SANCTION_STATUSES.includes(sanction.status)) {
    // A warning Praxis prepared waits for HR, exactly as an answer does.
    if (sanction.status === "PROPOSED") return "TO_DECIDE";
    if (sanction.status === "PENDING_APPROVAL") return "AWAITING_APPROVAL";
    if (sanction.status === "LIFTED") return "LIFTED";
    return "SANCTIONED";
  }
  if (!query) return sanction && sanction.status === "REJECTED" ? "REJECTED" : "CLOSED";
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
const queryClose = z.object({
  note: z.string().trim().max(2000).optional().nullable(),
  /** The explanation is accepted, so the days it is about cost nothing. */
  waive_deduction: z.boolean().optional(),
});
/** An answer given on paper or in person, recorded by HR for somebody who
 *  cannot give it in My HR. */
const queryAnswer = z.object({
  response: text(5000),
  /** The day they gave it. Today when absent. */
  answered_on: day.optional().nullable(),
});

const sanctionShape = z.object({
  employee_id: uuid,
  hr_query_id: uuid.optional().nullable(),
  type: z.enum(SANCTION_TYPES),
  reason: text(5000),
  effective_date: day.optional(),
  end_date: day.optional().nullable(),
  /** Why this cannot wait for the answer. Asked for only while the employee
   *  still has time to give one. */
  early_reason: z.string().trim().max(2000).optional().nullable(),
});
function datesInOrder(v, ctx) {
  if (v.effective_date && v.end_date && v.end_date < v.effective_date) {
    ctx.addIssue({ code: "custom", path: ["end_date"], message: "The end date is before the start date" });
  }
}
function suspensionEnds(v, ctx) {
  datesInOrder(v, ctx);
  if (v.type === "SUSPENSION" && !v.end_date) {
    ctx.addIssue({ code: "custom", path: ["end_date"], message: "A suspension needs an end date" });
  }
}
const sanctionCreate = sanctionShape.superRefine(suspensionEnds);
/** Issue a warning Praxis prepared: as it is, or changed first. Who it is for
 *  and the queries behind it are fixed. */
const sanctionIssue = sanctionShape.omit({ employee_id: true, hr_query_id: true }).partial().superRefine(suspensionEnds);
/** Drop a prepared warning. The reason stays on file for the next one. */
const sanctionDrop = z.object({ note: z.string().trim().min(3, "Say why it is dropped").max(2000) });
/** Who, what kind and which query are fixed once recorded: changing the type
 *  would step around the approval a serious sanction needs. */
const sanctionUpdate = sanctionShape
  .pick({ reason: true, effective_date: true, end_date: true })
  .partial()
  .superRefine(datesInOrder);
const sanctionDecide = z.object({ note: z.string().trim().max(2000).optional().nullable() });
/** One sanction by id: the assistant's writes carry it in the payload. */
const sanctionRef = z.object({ hr_sanction_id: uuid });
/** One person by id: the exemption is read and set per employee. */
const employeeRef = z.object({ employee_id: uuid });

/** Take one person out of lateness queries, or put them back. */
const latenessExemption = z.object({
  exempt: z.boolean(),
  note: z.string().trim().max(500).optional().nullable(),
}).refine((v) => !v.exempt || (v.note && v.note.length >= 3), {
  path: ["note"], message: "Say why this person gets no lateness queries",
});

/** The Discipline list's filter: which group of stages. */
const CASE_VIEWS = ["open", "closed", "all"];

exports.QUERY_SEVERITIES = QUERY_SEVERITIES;
exports.SANCTION_TYPES = SANCTION_TYPES;
exports.LEGACY_SANCTION_TYPES = LEGACY_SANCTION_TYPES;
exports.SERIOUS_SANCTION_TYPES = SERIOUS_SANCTION_TYPES;
exports.SANCTION_STATUSES = SANCTION_STATUSES;
exports.VOID_SANCTION_STATUSES = VOID_SANCTION_STATUSES;
exports.DEFAULT_RESPONSE_HOURS = DEFAULT_RESPONSE_HOURS;
exports.OPEN_STAGES = OPEN_STAGES;
exports.CASE_STAGES = CASE_STAGES;
exports.CASE_VIEWS = CASE_VIEWS;
exports.isSeriousSanction = isSeriousSanction;
exports.defaultDueAt = defaultDueAt;
exports.stillAnswerable = stillAnswerable;
exports.caseStage = caseStage;
exports.queryCreate = queryCreate;
exports.queryUpdate = queryUpdate;
exports.queryRespond = queryRespond;
exports.queryClose = queryClose;
exports.queryAnswer = queryAnswer;
exports.sanctionCreate = sanctionCreate;
exports.sanctionUpdate = sanctionUpdate;
exports.sanctionIssue = sanctionIssue;
exports.sanctionDrop = sanctionDrop;
exports.sanctionDecide = sanctionDecide;
exports.sanctionRef = sanctionRef;
exports.employeeRef = employeeRef;
exports.latenessExemption = latenessExemption;
