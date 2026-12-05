"use strict";
const { z } = require("zod");
const { AppError } = require("../../../utils/errors");

const create = z.object({
  kpi_target_id: z.string().guid().optional(),
  employee_id: z.string().guid().optional(),
  period_code: z.string().min(1),
  actual_value: z.number().optional(),
  rating: z.number().optional(),
  comments: z.string().optional(),
});
const reward = z.object({ amount: z.number().nonnegative(), label: z.string().optional() });

/* ── Cycles + reviews (0701) ───────────────────────────────────────────────── */
const d = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a date in the form YYYY-MM-DD");

/** Who a round covers: everyone, some departments, or picked people. */
const scope = z
  .object({
    mode: z.enum(["all", "departments", "people"]),
    departments: z.array(z.string().min(1).max(120)).max(100).optional(),
    employee_ids: z.array(z.string().guid()).max(2000).optional(),
  })
  .superRefine((v, ctx) => {
    if (v.mode === "departments" && !(v.departments || []).length) {
      ctx.addIssue({ code: "custom", path: ["departments"], message: "Choose at least one department." });
    }
    if (v.mode === "people" && !(v.employee_ids || []).length) {
      ctx.addIssue({ code: "custom", path: ["employee_ids"], message: "Choose at least one person." });
    }
  });

/**
 * Starting a round (the wizard): a name, the period, and who is in it. The code
 * is optional and made from the name when it is left out. A round is created
 * OPEN: there is no Draft stage, so there is no status to choose.
 */
const cycle = z
  .object({
    code: z.string().min(1).max(40).regex(/^[A-Za-z0-9_-]+$/, "Letters, numbers, dashes and underscores only").optional(),
    name: z.string().min(1).max(160),
    starts_on: d,
    ends_on: d,
    scope: scope.optional(),
  })
  .refine((v) => v.ends_on >= v.starts_on, { path: ["ends_on"], message: "The round must not end before it starts." });

// Three stages and an archive flag (owner, 5 Dec 2026). Draft and Calibration are gone.
const cycleStatus = z.object({
  status: z.enum(["SCORING", "RELEASED", "CLOSED"]),
});

/** One KPI line: on a template, or on a person's targets. */
const kpiLine = z.object({
  metric: z.string().trim().min(1).max(160),
  target_value: z.number().nullable().optional(),
  weight: z.number().min(0).max(100).nullable().optional(),
  auto_source: z.enum(["attendance_punctuality", "attendance_absence", "rule_breaches", "training_completion", "kpi_attainment"]).nullable().optional(),
  scale_max: z.number().positive().max(100).optional(),
});
const target = kpiLine.extend({ employee_id: z.string().guid() });
const targetUpdate = kpiLine.partial();
const template = z.object({
  name: z.string().trim().min(1).max(120),
  job_title: z.string().trim().max(120).nullable().optional(),
  is_default: z.boolean().optional(),
  lines: z.array(kpiLine).max(30),
});

/** The employee's own rating of one of their KPI lines (`null` clears it). */
const selfRate = z.object({
  rating: z.number().min(0).max(1000).nullable(),
  note: z.string().max(2000).nullable().optional(),
});

const reviewOpen = z.object({ employee_id: z.string().guid() });
const reviewSubmit = z.object({ manager_comment: z.string().max(8000).optional() });

/**
 * The manager's own rating for one line (10708). `null` CLEARS the decision —
 * the row falls back to the evidence suggestion and reopens to the scorer. The
 * upper bound is checked against the line's own scale in the service, not
 * here: a KPI's scale_max is data, and a validator should not need a query to
 * know it.
 */
const lineRate = z.object({
  rating: z.number().min(0).max(1000).nullable(),
  comments: z.string().max(4000).optional().nullable(),
  // Required, by the service, when the rating differs from the evidence.
  override_note: z.string().max(1000).optional().nullable(),
});

/** The employee's answer. A dispute needs words — the service insists too, but
 *  the message belongs on the field the form is showing. */
const reviewRespond = z
  .object({ agree: z.boolean(), comment: z.string().max(8000).optional() })
  .refine((v) => v.agree || !!(v.comment && v.comment.trim()), {
    path: ["comment"],
    message: "Say why you disagree — this is the part that gets read later.",
  });

const scoreRun = z.object({ employee_id: z.string().guid().optional() });

const update = create.partial();
// AI-facing: the record id travels IN the payload — the copilot has no route param.
const aiUpdate = update.extend({ appraisal_id: z.string().guid() });
const schemas = { create, update, reward, cycle, cycleStatus, reviewOpen, reviewSubmit, lineRate, reviewRespond, scoreRun, aiUpdate, target, targetUpdate, template, selfRate };

const mw = (k) => (req, _res, next) => {
  const p = schemas[k].safeParse(req.body);
  if (!p.success) return next(new AppError("VALIDATION_ERROR", "Invalid body", 422, p.error.flatten().fieldErrors));
  req.body = p.data;
  return next();
};

module.exports = {
  create: mw("create"),
  update: mw("update"),
  reward: mw("reward"),
  cycle: mw("cycle"),
  cycleStatus: mw("cycleStatus"),
  reviewOpen: mw("reviewOpen"),
  reviewSubmit: mw("reviewSubmit"),
  lineRate: mw("lineRate"),
  reviewRespond: mw("reviewRespond"),
  scoreRun: mw("scoreRun"),
  target: mw("target"),
  targetUpdate: mw("targetUpdate"),
  template: mw("template"),
  selfRate: mw("selfRate"),
  schemas,
};
