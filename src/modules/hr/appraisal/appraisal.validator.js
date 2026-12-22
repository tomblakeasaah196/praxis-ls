"use strict";
const { z } = require("zod");
const { AppError } = require("../../../utils/errors");
const kpi = require("./appraisal.kpi");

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

// The same scope, on its own: who a round would reach before it starts.
const reach = z.object({ scope });

// Three stages and an archive flag (owner, 5 Dec 2026). Draft and Calibration are gone.
const cycleStatus = z.object({
  status: z.enum(["SCORING", "RELEASED", "CLOSED"]),
});

/**
 * One KPI line: on a template, or on a person's targets. A number (a target in
 * a unit, perhaps scored from evidence) or words (what good looks like, rated
 * by hand). The service makes the two consistent (appraisal.kpi.cleanLine).
 */
const kpiLine = z.object({
  metric: z.string().trim().min(1).max(160),
  kind: z.enum(kpi.KINDS).optional(),
  target_value: z.number().nullable().optional(),
  target_unit: z.enum(kpi.UNITS).nullable().optional(),
  target_text: z.string().trim().max(500).nullable().optional(),
  weight: z.number().min(0).max(100).nullable().optional(),
  auto_source: z.enum(kpi.SOURCES).nullable().optional(),
  scale_max: z.number().positive().max(100).optional(),
});
const target = kpiLine.extend({ employee_id: z.string().guid() });
const targetUpdate = kpiLine.partial();
/** A template: every KPI weighted, and the weights add up to 100. */
const template = z
  .object({
    name: z.string().trim().min(1).max(120),
    job_title: z.string().trim().max(120).nullable().optional(),
    is_default: z.boolean().optional(),
    // Where it came from, when HR saves a proposal: shown on the template.
    origin: z.enum(["manual", "library", "ai"]).optional(),
    lines: z.array(kpiLine).min(1).max(30),
  })
  .superRefine((v, ctx) => {
    const total = kpi.weightTotal(v.lines);
    if (total !== 100) {
      ctx.addIssue({ code: "custom", path: ["lines"], message: `Make the weights add up to 100. They add up to ${total} now.` });
    }
  });
/** Draft with AI: a proposal for one job title, saved only when HR presses Save. */
const templateDraft = z.object({ job_title: z.string().trim().min(1).max(120) });

/** The employee's own rating of one of their KPI lines (`null` clears it). */
const selfRate = z.object({
  rating: z.number().min(0).max(1000).nullable(),
  note: z.string().max(2000).nullable().optional(),
});

const reviewOpen = z.object({ employee_id: z.string().guid() });
const reviewSubmit = z.object({ manager_comment: z.string().max(8000).optional() });

/** The manager's comment on its own, saved when they leave the box. */
const reviewComment = z.object({ manager_comment: z.string().max(8000).nullable() });
/** The figure reached on a KPI scored from its target; `null` clears it. */
const lineActual = z.object({ actual_value: z.number().min(0).max(1e15).nullable() });
/** The one answer to a disputed review, with any rating it corrects. */
const disputeAnswer = z.object({
  answer: z.string().trim().min(3, "Write an answer. The employee reads it.").max(8000),
  ratings: z.array(z.object({ appraisal_id: z.string().guid(), rating: z.number().min(0).max(1000) })).max(60).optional(),
});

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
    message: "Say why you disagree. This is the part that gets read later.",
  });

const scoreRun = z.object({ employee_id: z.string().guid().optional() });

const update = create.partial();
// AI-facing: the record id travels IN the payload — the copilot has no route param.
const aiUpdate = update.extend({ appraisal_id: z.string().guid() });
const schemas = { create, update, reward, cycle, reach, cycleStatus, reviewOpen, reviewSubmit, lineRate, reviewComment, lineActual, disputeAnswer, reviewRespond, scoreRun, aiUpdate, target, targetUpdate, template, templateDraft, selfRate };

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
  reach: mw("reach"),
  cycleStatus: mw("cycleStatus"),
  reviewOpen: mw("reviewOpen"),
  reviewSubmit: mw("reviewSubmit"),
  lineRate: mw("lineRate"),
  reviewComment: mw("reviewComment"),
  lineActual: mw("lineActual"),
  disputeAnswer: mw("disputeAnswer"),
  reviewRespond: mw("reviewRespond"),
  scoreRun: mw("scoreRun"),
  target: mw("target"),
  targetUpdate: mw("targetUpdate"),
  template: mw("template"),
  templateDraft: mw("templateDraft"),
  selfRate: mw("selfRate"),
  schemas,
};
