"use strict";
const { z } = require("zod");
const { AppError } = require("../../../utils/errors");

/**
 * A stage owner is a CODE in the `milestone_owner` registry (14400), not a fixed
 * enum — meeting 7, 01:57:20: "we should have the possibility of adding".
 *
 * This checks the SHAPE only. Whether the code exists and is active is checked
 * against the registry in milestone.service (`assertOwnersExist`), because the
 * answer lives in the tenant's database and a zod schema cannot reach it. 14400's
 * header says why there is no FK either (the 13791 rule), which makes those two
 * checks the whole of the enforcement — do not remove one without the other.
 */
const OWNER_CODE = z.string().regex(/^[A-Z][A-Z0-9_]{1,31}$/, "an owner code is uppercase letters, digits and underscores");
const CADENCE = z.enum(["DAILY", "WEEKLY", "MONTHLY", "QUARTERLY", "ANNUAL"]);
/** The chain segments (milestone.schedule): a normal chain is MAIN; open-ended services add INBOUND, STEADY and OUTBOUND. */
const CHAIN_SEGMENTS = ["MAIN", "INBOUND", "STEADY", "OUTBOUND"];

const stage = z.object({
  stage_seq: z.number().optional(),
  code: z.string().min(1),
  label_fr: z.string().min(1),
  label_en: z.string().optional(),
  default_offset_days: z.number().int().optional(),
  // The scheduling half. Weight is a share of the chain's horizon, so it is
  // bounded at 100 per stage; min_duration_hours is the compression floor that
  // stops a locked SLA from generating a physically impossible schedule.
  weight: z.number().int().min(0).max(100).optional(),
  min_duration_hours: z.number().int().min(0).max(2000).optional(),
  owner_tier: OWNER_CODE.optional(),
  is_anchor: z.boolean().optional(),
  is_target_lock: z.boolean().optional(),
  is_client_visible: z.boolean().optional(),
  // The clearance clock (12754). A property of the stage's ROLE in the chain,
  // like the three above — which is why they live together. At most one of
  // each per template; the partial unique indexes refuse the ambiguity.
  is_clearance_start: z.boolean().optional(),
  is_clearance_end: z.boolean().optional(),
  is_optional: z.boolean().optional(),
  // One of the four the scheduler knows (ST-10). Free text let a typo ("MIAN")
  // open a fifth segment that then had to total 100 on its own.
  chain_segment: z.enum(CHAIN_SEGMENTS, { message: "The segment must be MAIN, INBOUND, STEADY or OUTBOUND" }).optional(),
  cadence: CADENCE.optional(),
  required_evidence_doc_type: z.string().max(64).optional(),
  auto_advance_on_event: z.string().max(120).optional(),
});

/**
 * 3..15 stages. The ceiling is also a DB trigger (0650) — this exists so the
 * user gets a named error instead of a check_violation, and so the floor is
 * enforced at all: stages arrive one INSERT at a time, so a minimum cannot be a
 * row-level DB constraint.
 */
const publishTemplate = z.object({
  service_type_id: z.string().guid(),
  stages: z.array(stage).min(3, "a template needs at least 3 stages").max(15, "a template cannot exceed 15 stages"),
});

/** D6 (ST-05): one service type's open files without a chain. */
const applyToOpenFiles = z.object({
  service_type_id: z.string().guid(),
}).strict();

const instantiate = z.object({
  dossier_id: z.string().guid(),
  service_type_id: z.string().guid(),
  base_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});

const advance = z.object({
  to: z.enum(["IN_PROGRESS", "DONE", "BLOCKED", "PENDING"]),
  evidence_vault_id: z.string().guid().optional(),
  // Force majeure. Recorded alongside the measured variance, never instead of
  // it, so an excused delay is still a delay in the numbers.
  cause_reason_code: z.string().max(64).optional(),
  cause_note: z.string().max(500).optional(),
});

/** Reopening a completed stage is governed: the reason is the whole point. */
const reopen = z.object({ reason: z.string().min(3).max(500) });

const addStage = z.object({
  after_seq: z.number().min(0),
  code: z.string().min(1).max(64),
  label: z.string().min(1).max(200),
  label_en: z.string().max(200).optional(),
  weight: z.number().int().min(0).max(100).optional(),
  min_duration_hours: z.number().int().min(0).max(2000).optional(),
  owner_tier: OWNER_CODE.optional(),
  is_client_visible: z.boolean().optional(),
});

/**
 * Correct a stage's wording on the version that is LIVE, without publishing a new
 * one (meeting 7, 01:35:55: "I think I have to make such a way that you can even
 * edit the names directly like you pick a particular line and you edit it").
 *
 * LABELS ONLY, and that is the whole safety argument. A weight, an owner or the
 * stage list changes the SCHEDULE, and a file in flight was stamped with the
 * stages it opened under — moving those under it is what publishing a version
 * exists to avoid. Wording carries no schedule, so a typo can be fixed in place
 * and propagated to open files, which is what the person correcting it expects.
 *
 * At least one of the two is required: a call that sets neither is a no-op that
 * would still write an audit row.
 */
const renameStage = z.object({
  label_fr: z.string().min(1).max(200).optional(),
  label_en: z.string().max(200).nullable().optional(),
}).strict().refine(
  (v) => v.label_fr !== undefined || v.label_en !== undefined,
  "give a French label, an English label, or both",
);

/**
 * The published assumptions register. `text_fr` is required and `text_en`
 * optional because the client-facing rendering is French-first in this market;
 * both are shown when present.
 */
const assumption = z.object({
  code: z.string().min(1).max(64),
  text_fr: z.string().min(1).max(1000),
  text_en: z.string().max(1000).optional(),
  is_client_visible: z.boolean().optional(),
});
const saveAssumptions = z.object({ assumptions: z.array(assumption).max(40) });

const recalculate = z.object({ trigger: z.enum(["MANUAL", "TARGET_CHANGED"]).optional() });

/**
 * Moving the delivery promise (15070). The reason is required and trimmed: a
 * promise made to a client does not move without somebody saying why, and
 * "  " must not count. 500 matches `reopen` and the cause note beside it.
 * `.strict()` so a stray field (a client email, say) is refused, not ignored.
 */
const committedDate = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "enter a date as YYYY-MM-DD"),
  reason: z.string().trim().min(3, "say why the date is moving").max(500),
}).strict();

// F14: these are intentionally separate from operational cause/health fields.
// Empty strings are accepted so staff can clear previously published copy.
const publicDetails = z.object({
  public_location: z.string().max(200).nullable().optional(),
  public_stage_reference: z.string().max(120).nullable().optional(),
  public_progress_note: z.string().max(1000).nullable().optional(),
}).strict().refine((value) => Object.keys(value).length > 0, "at least one public field is required");

// AI-facing: the stage instance is in the URL for HTTP, in the payload for the copilot.
const aiAdvance = advance.extend({ milestone_instance_id: z.string().guid() });
const aiCommittedDate = committedDate.extend({ dossier_id: z.string().guid() });
const schemas = { publishTemplate, instantiate, applyToOpenFiles, advance, aiAdvance, reopen, addStage, renameStage, recalculate, committedDate, aiCommittedDate, saveAssumptions, publicDetails };
const mw = (k) => (req, _res, next) => { const p = schemas[k].safeParse(req.body); if (!p.success) return next(new AppError("VALIDATION_ERROR", "Invalid body", 422, p.error.flatten().fieldErrors)); req.body = p.data; return next(); };
module.exports = {
  publishTemplate: mw("publishTemplate"),
  instantiate: mw("instantiate"),
  applyToOpenFiles: mw("applyToOpenFiles"),
  advance: mw("advance"),
  reopen: mw("reopen"),
  addStage: mw("addStage"),
  renameStage: mw("renameStage"),
  recalculate: mw("recalculate"),
  committedDate: mw("committedDate"),
  saveAssumptions: mw("saveAssumptions"),
  publicDetails: mw("publicDetails"),
  schemas, CHAIN_SEGMENTS,
};
