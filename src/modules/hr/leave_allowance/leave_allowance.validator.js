"use strict";
const { z } = require("zod");
const { AppError } = require("../../../utils/errors");

/** ISO calendar date. Leave is a calendar fact, never an instant — an accepted
 *  timestamp here would put a timezone between the request and the day count. */
const d = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a date in the form YYYY-MM-DD");

const KIND = ["leave", "salary_advance", "mission"];

/**
 * `employee_id` and the dates were all optional, and `kind` was any string at
 * all. That allowed a request attached to nobody, with no dates, of a kind
 * nothing understood — unapprovable and uncountable. They are required now, and
 * the service refuses a backwards range with the field named.
 */
const create = z.object({
  employee_id: z.string().guid(),
  kind: z.enum(KIND).default("leave"),
  // Which entitlement this draws on. Omitted for a salary advance or a mission,
  // and defaulted to ANNUAL by the service for a leave request that omits it.
  leave_type_id: z.string().guid().optional(),
  starts_on: d.optional(),
  ends_on: d.optional(),
  half_day_start: z.boolean().optional(),
  half_day_end: z.boolean().optional(),
  reason: z.string().max(2000).optional(),
  // The sick note, for types with requires_document.
  document_vault_id: z.string().guid().optional(),
  amount: z.number().nonnegative().optional(), // salary advance -> 4211 (posting deferred)
  // No `status`: a request is always stored as REQUESTED and moves only when
  // somebody decides it. It was accepted here, so a person could file their own
  // leave as already APPROVED (TIM-02). The service drops it as well.
});

/** Approve, or refuse with the reason the employee reads (TIM-26). */
const decisionShape = z.object({
  status: z.enum(["APPROVED", "REJECTED"]),
  note: z.string().trim().max(1000).optional(),
});
const withReason = (schema) => schema.refine(
  (b) => b.status !== "REJECTED" || String(b.note || "").trim().length >= 3,
  { path: ["note"], message: "Say why this is rejected, so the employee knows what to change." },
);
const decision = withReason(decisionShape);

/**
 * A cancellation carries a note (owner, 4 Dec 2026). It is shown to the
 * employee and kept on the ledger entry that returns their days, so an empty or
 * one-word note defeats the point: three characters is the floor, not the goal.
 */
const cancel = z.object({
  note: z.string().trim().min(3, "Say why this leave is being cancelled.").max(1000),
});
/** HR can also say that EVERY day goes back, the days already taken included
 *  (TIM-07). Left out, only the days not yet taken do. The employee's own
 *  cancel does not offer it: what was taken is HR's to correct. */
const deskCancel = cancel.extend({ give_back: z.enum(["UNTAKEN", "ALL"]).optional() });

/** What a request would cost, asked while the form is being filled in. The
 *  half days arrive as text: this is a query string. */
const flag = z.enum(["true", "false"]).optional().transform((v) => v === "true");
const mineQuote = z.object({
  leave_type_id: z.string().guid().optional(),
  starts_on: d.optional(),
  ends_on: d.optional(),
  half_day_start: flag,
  half_day_end: flag,
});
const quote = mineQuote.extend({ employee_id: z.string().guid("Choose who this is for.") });

/* ── Catalogues ─────────────────────────────────────────────────────────────
 *
 * `code` is settable on create and NOT on update: it is what the accrual job
 * and the seeded set resolve types by, so renaming it after the ledger points
 * at it would orphan every entry. The name is freely editable.
 */
const leaveType = z.object({
  code: z.string().min(1).max(40).regex(/^[A-Za-z0-9_]+$/, "Letters, numbers and underscores only"),
  name: z.string().min(1).max(120),
  is_paid: z.boolean().optional(),
  accrual_days_per_month: z.number().nonnegative().max(31).nullable().optional(),
  max_days_per_year: z.number().nonnegative().max(366).nullable().optional(),
  max_carryover_days: z.number().nonnegative().max(366).optional(),
  requires_document: z.boolean().optional(),
  counts_working_days: z.boolean().optional(),
  allow_negative: z.boolean().optional(),
  is_active: z.boolean().optional(),
});

const holiday = z.object({
  holiday_on: d,
  name: z.string().min(1).max(120),
  is_recurring: z.boolean().optional(),
});

/** A correction to someone's balance. Signed — a negative figure takes days
 *  away — and the reason is required by the service, not merely encouraged. */
const adjust = z.object({
  employee_id: z.string().guid(),
  leave_type_id: z.string().guid(),
  days: z.number().refine((n) => n !== 0, "An adjustment of zero days changes nothing"),
  note: z.string().min(1).max(500),
  period_year: z.number().int().min(2000).max(2200).optional(),
});

/**
 * One person's own allowance of one leave type (15450). `days` is in the
 * type's unit: a month for annual leave, a year for one granted on 1 January.
 * The reason is what the HR record shows beside it, so it must say something.
 */
const override = z.object({
  employee_id: z.string().guid("Choose who this is for."),
  leave_type_id: z.string().guid("Choose a leave type."),
  days: z.number({ invalid_type_error: "Enter a number of days." }).nonnegative("Enter 0 or more days.").max(366, "That is more than a year."),
  effective_from: d,
  reason: z.string().trim().min(3, "Say why, in a few words.").max(500),
});

/** Self-service create — same rules as `create`, but the employee is the
 *  caller (forced in the service), so the body must not name one. */
const mineCreate = create.omit({ employee_id: true });

const update = create.partial();
/** HR attaches a supporting document for someone else's request (multipart:
 *  the file rides beside this one field). */
const evidence = z.object({ employee_id: z.string().guid("Choose who this is for.") });
const leaveTypeUpdate = leaveType.partial().omit({ code: true });
// AI-facing: the record id travels IN the payload — the copilot has no route param.
const aiUpdate = update.extend({ leave_request_id: z.string().guid() });
const aiDecision = withReason(decisionShape.extend({ leave_request_id: z.string().guid() }));
const schemas = { create, mineCreate, update, evidence, decision, cancel, deskCancel, quote, mineQuote, leaveType, leaveTypeUpdate, holiday, adjust, override, aiUpdate, aiDecision };

const mw = (k) => (req, _res, next) => {
  const p = schemas[k].safeParse(req.body);
  if (!p.success) return next(new AppError("VALIDATION_ERROR", "Invalid body", 422, p.error.flatten().fieldErrors));
  req.body = p.data;
  return next();
};

const query = (k) => (req, _res, next) => {
  const p = schemas[k].safeParse(req.query);
  if (!p.success) return next(new AppError("VALIDATION_ERROR", "Check what was asked", 422, p.error.flatten().fieldErrors));
  req.quote = p.data;
  return next();
};

module.exports = {
  quote: query("quote"),
  mineQuote: query("mineQuote"),
  deskCancel: mw("deskCancel"),
  create: mw("create"),
  mineCreate: mw("mineCreate"),
  update: mw("update"),
  evidence: mw("evidence"),
  decision: mw("decision"),
  cancel: mw("cancel"),
  leaveType: mw("leaveType"),
  leaveTypeUpdate: mw("leaveTypeUpdate"),
  holiday: mw("holiday"),
  adjust: mw("adjust"),
  override: mw("override"),
  schemas,
};
