/** Payroll (MOD-17) Zod validators. */
"use strict";
const { z } = require("zod");
const { AppError } = require("../../../utils/errors");
const { signingProofSchema } = require("../../vault/document_signature/signing-proof.schema");

const createRun = z.object({
  entity_id: z.string().guid(),
  // A month of the calendar: 2026-13 used to be accepted (PAY-16).
  period_code: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Choose a month"),
});
const compute = z.object({ config: z.record(z.string(), z.any()).optional() });

// G18 — saving an effective-dated rate config. Keys are checked against the
// known rate keys in the service (a typo must not silently ride along).
const saveConfig = z.object({
  entity_id: z.string().guid(),
  effective_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  config: z.record(z.string(), z.any()).default({}),
});
const status = z.object({
  // DISBURSED is not a button (15530): the run's payment request marks it paid.
  status: z.enum(["OPEN", "COMPUTED", "SUBMITTED", "APPROVED", "VALIDATED", "REJECTED"]),
  // The validator's one confirmation for the run's seals (14820). Its shape is
  // signing-proof's (passkey, password, code or the window), read there.
  proof: z.any().optional(),
});
// The employee's acknowledgement of their own payslip (14820): a proof only.
const acknowledge = z.object({ proof: z.any() }).strict();
// Send the run's payslips again: nothing in the body.
const sendPayslips = z.object({}).strict();
// Post to the Ledger on a run validated without its entry (PAY-01): no body.
const postMissed = z.object({}).strict();
const aiPostMissed = z.object({ payroll_run_id: z.string().guid() });
/* Cancel a validated payroll nobody has been paid for, and discard one started
 * by mistake (owner, 22/12/2026). The reason goes on the reversing entry, the
 * withdrawn payment request and the payslips' seals. */
const why = z.string().trim().min(1, "Say why").max(1000);
const cancelRun = z.object({ reason: why }).strict();
const aiCancelRun = z.object({ payroll_run_id: z.string().guid(), reason: why });
/* A paid payslip is put right on the next one: arrears are paid, an
 * overpayment is taken back, over several months when it is large. */
const correction = z.object({
  kind: z.enum(["ARREARS", "OVERPAYMENT"]),
  amount: z.number().int("Whole francs").positive().max(1e12),
  reason: why,
  instalments: z.number().int().min(1).max(60).optional(),
}).strict();
const aiCorrection = correction.extend({ payroll_run_item_id: z.string().guid() });
const payListQuery = z.object({ format: z.enum(["json", "xlsx", "pdf"]).default("json"), lang: z.enum(["en", "fr"]).optional() });

/* ── Salary advances (0698) ────────────────────────────────────────────────
 *
 * `instalment_amount` is optional and derived from amount ÷ instalments when
 * omitted: an employer agreeing "300,000 over three months" should not have to
 * do the division. The service refuses a schedule whose instalments cannot
 * reach the amount — a plan that never finishes is worse than no plan.
 */
/* ── Deductions (14790) ──────────────────────────────────────────────────
 *
 * The same plan carries every kind of deduction from net pay. The value lists
 * live here and in salary_advance.service rather than in a CHECK, because
 * `salary_advance` predates 13791 and may only gain plain columns.
 *
 * A REASON is required for every kind the employee did not ask for: a damage
 * recovery, a court attachment, an overpayment or anything else must say what
 * happened, because it is what the employee will ask about and what the labour
 * inspector will read. An advance, a loan or an acompte is its own reason. */
const DEDUCTION_KINDS = ["ACOMPTE", "GARNISHMENT", "ADVANCE", "LOAN", "DAMAGE", "OVERPAYMENT", "OTHER"];
const NEEDS_REASON = new Set(["GARNISHMENT", "DAMAGE", "OVERPAYMENT", "OTHER"]);
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD");
const legal = {
  reason: z.string().trim().max(2000).optional().nullable(),
  incident_on: day.optional().nullable(),
  legal_basis: z.enum(["NONE", "ASSIGNMENT", "COURT_ORDER"]).optional(),
  legal_ref: z.string().trim().max(200).optional().nullable(),
  legal_verified_on: day.optional().nullable(),
  evidence_document_id: z.string().guid().optional().nullable(),
};
const advance = z.object({
  employee_id: z.string().guid(),
  entity_id: z.string().guid().optional(),
  leave_request_id: z.string().guid().optional(),
  kind: z.enum(DEDUCTION_KINDS).optional(),
  amount: z.number().positive(),
  instalments: z.number().int().min(1).max(60).optional(),
  instalment_amount: z.number().positive().optional(),
  first_period_code: z.string().regex(/^\d{4}-\d{2}$/, "first_period_code must be YYYY-MM"),
  status: z.enum(["ACTIVE", "SUSPENDED"]).optional(),
  note: z.string().max(1000).optional(),
  // The money was handed over without a payment request (PAY-06): payroll
  // takes an advance back only once it has gone out, one way or the other.
  paid_outside: z.boolean().optional(),
  paid_outside_on: day.optional().nullable(),
  ...legal,
}).superRefine((v, ctx) => {
  if (NEEDS_REASON.has(v.kind) && !(v.reason && v.reason.trim())) {
    ctx.addIssue({ code: "custom", path: ["reason"], message: "Say what happened." });
  }
});
const advanceUpdate = z.object({
  instalments: z.number().int().min(1).max(60).optional(),
  instalment_amount: z.number().positive().optional(),
  first_period_code: z.string().regex(/^\d{4}-\d{2}$/).optional(),
  // SETTLED is absent on purpose: a plan settles when it is fully recovered,
  // not because somebody said so. Writing one off is the deliberate act.
  status: z.enum(["ACTIVE", "SUSPENDED", "WRITTEN_OFF"]).optional(),
  // Nullable: emptying the note on the schedule form clears it (absent keeps it).
  note: z.string().max(1000).optional().nullable(),
  paid_outside: z.literal(true).optional(),
  paid_outside_on: day.optional().nullable(),
  ...legal,
});
const cancelAdvance = z.object({ reason: why }).strict();
const aiCancelAdvance = z.object({ salary_advance_id: z.string().guid(), reason: why });

/* ── An employee's own advance request (14810) ────────────────────────────
 *
 * The employee states the amount, the months and the first month; the
 * instalment is derived (whole francs, rounded up) so what they sign is what
 * payroll will take. Signing applies the employee's OWN saved signature (My
 * Signature, 14800), loaded server-side from the session, never an image in
 * the body; the body carries only the proof and whether to add their name
 * stamp. Strict, so a stale client still posting a drawn image is told so
 * rather than having it silently ignored. */
const period = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Use YYYY-MM");
const advanceRequest = z.object({
  amount: z.number().positive().max(1e12),
  instalments: z.number().int().min(1).max(60).default(1),
  first_period_code: period,
});
const advanceRequestSign = z.object({
  add_name_stamp: z.boolean().optional(),
  proof: signingProofSchema,
  // The language the employee read the agreement in, and so signed it in (B-09).
  language: z.enum(["en", "fr"]).optional(),
}).strict();
// Which printing of the agreement to read or download (B-09): one language, or
// both side by side. Absent means the language it was signed in.
const agreementQuery = z.object({ lang: z.enum(["en", "fr", "both"]).optional() });
const advanceRequestDecline = z.object({ reason: z.string().trim().min(1, "Say why").max(1000) });
// Approve and withdraw carry no body; validated so nothing else rides along.
const advanceRequestNoBody = z.object({});

// AI-facing: payroll_run_id in the payload → list_payroll_runs picker.
const aiStatus = status.extend({ payroll_run_id: z.string().guid() });
const aiCompute = compute.extend({ payroll_run_id: z.string().guid() });
const aiAdvanceUpdate = advanceUpdate.extend({ salary_advance_id: z.string().guid() });
const aiAdvanceRequestApprove = z.object({ salary_advance_request_id: z.string().guid() });
const aiAdvanceRequestDecline = advanceRequestDecline.extend({ salary_advance_request_id: z.string().guid() });
const schemas = {
  createRun, compute, saveConfig, status, acknowledge, sendPayslips, postMissed, aiPostMissed, aiStatus, aiCompute, advance, advanceUpdate, aiAdvanceUpdate,
  advanceRequest, advanceRequestSign, advanceRequestDecline, advanceRequestNoBody, agreementQuery,
  aiAdvanceRequestApprove, aiAdvanceRequestDecline,
  cancelRun, aiCancelRun, correction, aiCorrection, payListQuery, cancelAdvance, aiCancelAdvance,
};
const mw = (k) => (req, _res, next) => {
  const p = schemas[k].safeParse(req.body || {});
  if (!p.success) return next(new AppError("VALIDATION_ERROR", "Invalid body", 422, p.error.flatten().fieldErrors));
  req.body = p.data;
  return next();
};
/** Same as `mw`, against req.query: the body middleware would reject every GET. */
const qmw = (k) => (req, _res, next) => {
  const p = schemas[k].safeParse(req.query || {});
  if (!p.success) return next(new AppError("VALIDATION_ERROR", "Invalid query", 422, p.error.flatten().fieldErrors));
  req.validatedQuery = p.data;
  return next();
};
module.exports = {
  createRun: mw("createRun"),
  compute: mw("compute"),
  saveConfig: mw("saveConfig"),
  status: mw("status"),
  acknowledge: mw("acknowledge"),
  sendPayslips: mw("sendPayslips"),
  postMissed: mw("postMissed"),
  advance: mw("advance"),
  advanceUpdate: mw("advanceUpdate"),
  advanceRequest: mw("advanceRequest"),
  advanceRequestSign: mw("advanceRequestSign"),
  advanceRequestDecline: mw("advanceRequestDecline"),
  advanceRequestNoBody: mw("advanceRequestNoBody"),
  agreementQuery: qmw("agreementQuery"),
  cancelRun: mw("cancelRun"),
  correction: mw("correction"),
  cancelAdvance: mw("cancelAdvance"),
  payListQuery: qmw("payListQuery"),
  schemas,
};
