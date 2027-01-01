"use strict";
const { z } = require("zod");
const { fileClosing } = require("@praxis/shared");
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
/** The chain segments (milestone.schedule): a normal chain is MAIN; an open-ended service has what comes before its STEADY work and after it. */
const { CHAIN_SEGMENTS } = fileClosing;

const stage = z.object({
  code: z.string().trim().min(1).max(64),
  label_fr: z.string().trim().min(1).max(200),
  label_en: z.string().trim().max(200).nullable().optional(),
  default_offset_days: z.number().int().optional(),
  // Its share of the time of its part of the work.
  weight: z.number().int().min(0).max(100).optional(),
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
  // A delivery note is refused until it is done (16701). Left out, it stays as it was.
  is_before_goods_leave: z.boolean().optional(),
  // One of those a shipped chain uses (ST-10). Free text let a typo ("MIAN")
  // open a segment of its own that then had to total 100.
  chain_segment: z.enum(CHAIN_SEGMENTS, { message: `The segment must be one of ${CHAIN_SEGMENTS.join(", ")}` }).optional(),
  cadence: CADENCE.optional(),
  required_evidence_doc_type: z.string().max(64).optional(),
  auto_advance_on_event: z.string().max(120).optional(),
});

/**
 * The stages a service opens its files with, in order. Their shares are balanced to
 * 100 by the server, whatever they come to. 15 at most: a DB trigger (0650) says so
 * too, and here it has words.
 */
const serviceStages = z.object({
  stages: z.array(stage).min(1, "a service keeps at least one stage").max(15, "a service can have 15 stages at most")
    .refine((list) => new Set(list.map((s) => s.code)).size === list.length, "two stages have the same code"),
  // The first stage of the list the person had on screen, null when there was none.
  seen: z.string().guid().nullable().optional(),
}).strict();

/** D6 (ST-05): one service type's open files without a chain. */
const applyToOpenFiles = z.object({
  service_type_id: z.string().guid(),
}).strict();

const instantiate = z.object({
  dossier_id: z.string().guid(),
  service_type_id: z.string().guid(),
  base_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});

/** The document a milestone asks for, or why it has none: one rule with the screen. */
const { advance, stageDocument } = fileClosing;

/** Reopening a completed stage is governed: the reason is the whole point. */
const reopen = z.object({ reason: z.string().min(3).max(500) });

const addStage = z.object({
  after_seq: z.number().min(0),
  code: z.string().min(1).max(64),
  label: z.string().min(1).max(200),
  label_en: z.string().max(200).optional(),
  // Its share of the time, in percent. Left out, an even one.
  weight: z.number().int().min(0).max(100).optional(),
  owner_tier: OWNER_CODE.optional(),
  is_client_visible: z.boolean().optional(),
});

/** Right after another stage of the file, or first when there is none. */
const moveStage = z.object({ after_id: z.string().guid().nullable() }).strict();

/** One stage of one file, in the person's own words and shares. */
const editStage = z.object({
  label_fr: z.string().trim().min(1).max(200).optional(),
  label_en: z.string().trim().max(200).nullable().optional(),
  weight: z.number().int().min(0).max(100).optional(),
  owner_tier: OWNER_CODE.optional(),
  is_client_visible: z.boolean().optional(),
}).strict().refine((v) => Object.keys(v).length > 0, "say what changes");

/** The reason is read by colleagues under the list, never by the client. */
const takeStageOff = z.object({ reason: z.string().trim().min(3, "say why this file does not need the stage").max(500) }).strict();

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
  // Asked for by the service whenever a date was already given to the client.
  reason: z.string().trim().max(500).optional(),
}).strict();

/** One note a stage: for the team, or for the client to read as well. */
const stageNote = z.object({
  note: z.string().trim().max(1000),
  show_to_client: z.boolean().optional(),
}).strict();

/** Whether the client may open the milestone's document from their portal (15971). */
const documentShown = z.object({ show_to_client: z.boolean() }).strict();

/** The days agreed with the shipping line; none takes them away. The day it left the
 *  port is only sent when a person had to say it. */
const freeDays = z.object({
  days: z.number().int().min(0).max(365).nullable(),
  left_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "enter a date as YYYY-MM-DD").nullable().optional(),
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
const aiStageDocument = stageDocument.extend({ milestone_instance_id: z.string().guid() });
const aiDocumentShown = documentShown.extend({ milestone_instance_id: z.string().guid() });
const aiStageNote = stageNote.extend({ milestone_instance_id: z.string().guid() });
const aiFreeDays = freeDays.extend({ milestone_instance_id: z.string().guid() });
const aiServiceStages = z.object({ service_type_id: z.string().guid(), stages: serviceStages.shape.stages }).strict();
const aiAddStage = addStage.extend({ dossier_id: z.string().guid() });
const aiStage = z.object({ milestone_instance_id: z.string().guid() }).strict();
const aiMoveStage = moveStage.extend({ milestone_instance_id: z.string().guid() });
const aiEditStage = z.object({ ...editStage.shape, milestone_instance_id: z.string().guid() }).strict();
const aiTakeStageOff = takeStageOff.extend({ milestone_instance_id: z.string().guid() });
const schemas = { serviceStages, aiServiceStages, instantiate, applyToOpenFiles, advance, aiAdvance, stageDocument, aiStageDocument, documentShown, aiDocumentShown, reopen, stageNote, aiStageNote, freeDays, aiFreeDays, addStage, aiAddStage, moveStage, aiMoveStage, editStage, aiEditStage, takeStageOff, aiTakeStageOff, aiStage, recalculate, committedDate, aiCommittedDate, saveAssumptions, publicDetails };
const mw = (k) => (req, _res, next) => { const p = schemas[k].safeParse(req.body); if (!p.success) return next(new AppError("VALIDATION_ERROR", "Invalid body", 422, p.error.flatten().fieldErrors)); req.body = p.data; return next(); };
/** What an edit asks for, by the column that holds it. An English name left empty is none. */
const stageChanges = ({ label_fr: label, label_en: labelEn, weight, owner_tier, is_client_visible }) =>
  Object.fromEntries(Object.entries({ label, label_en: labelEn === undefined ? undefined : labelEn || null, weight, owner_tier, is_client_visible })
    .filter(([, v]) => v !== undefined));

module.exports = {
  stageChanges,
  saveStages: mw("serviceStages"),
  instantiate: mw("instantiate"),
  applyToOpenFiles: mw("applyToOpenFiles"),
  advance: mw("advance"),
  stageDocument: mw("stageDocument"),
  reopen: mw("reopen"),
  addStage: mw("addStage"),
  stageNote: mw("stageNote"),
  documentShown: mw("documentShown"),
  freeDays: mw("freeDays"),
  moveStage: mw("moveStage"),
  editStage: mw("editStage"),
  takeStageOff: mw("takeStageOff"),
  recalculate: mw("recalculate"),
  committedDate: mw("committedDate"),
  saveAssumptions: mw("saveAssumptions"),
  publicDetails: mw("publicDetails"),
  schemas, CHAIN_SEGMENTS,
};
