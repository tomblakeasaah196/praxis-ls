/**
 * Milestone engine (MOD-31).
 *
 * Versioned templates per service_type; instantiate the active template onto a
 * dossier; advance stages with evidence; and — new in the weighted engine —
 * re-baseline the whole chain every time reality moves, attributing the slip to
 * whoever caused it.
 *
 * WHAT LIVES WHERE, deliberately: all scheduling decisions are made by the pure
 * functions in milestone.schedule.js and milestone.calendar.js. This file's job
 * is to resolve the INPUTS (which calendar, which target date, which policy),
 * persist the OUTPUTS, and emit the events. That split is what lets the rules a
 * client is judged on be tested without a database.
 *
 * THE TARGET-DATE CASCADE, resolved here in `resolveTarget`:
 *   1. the file's own `promised_delivery_date` — the client SLA;
 *   2. `eta` — the carrier's estimate, which is NOT the same promise;
 *   3. the service type's `default_duration_days`, in working days.
 * A dossier with none of the three keeps the offset dates and is scheduled with
 * no horizon, rather than being given an invented one.
 */
"use strict";
const repo = require("./milestone.repo");
const ownerRegistry = require("../../master/milestone_owner/milestone_owner.repo");
const events = require("./milestone.events");
const fileEvents = require("../operations_file/operations_file.events");
const { isTerminal, closedFile } = require("../operations_file/operations_file.rules");
const { fileClosing } = require("@praxis/shared");
const { computeDue, stageDays, shareOut, canAdvance, allotDocuments, CLOSES_WITH_FILE } = require("./milestone.rules");
const { codeWords } = require("../../../utils/code-words");
const cal = require("./milestone.calendar");
const scheduler = require("./milestone.schedule");
const { getSetting } = require("../../../shared/config/settings");
const { emitEvent, audit, resolveActorId } = require("../../../shared/events/emit");
const { AppError } = require("../../../utils/errors");
const { atomically } = require("../../../shared/db/tx");
const { assertServiceTypesOnLive } = require("../_shared/live-service-types");

const MIN_STAGES = 3;
const MAX_STAGES = 15;
/** One file may need more than its service foresaw. A sea import opens with 14. */
const MAX_FILE_STAGES = 40;

const isoDate = (d) => (d ? new Date(d).toISOString().slice(0, 10) : null);

/* ── Input resolution ───────────────────────────────────────────────────── */

/**
 * The scheduling policy in force, resolved in three layers.
 *
 *   engine defaults  →  the tenant's setting  →  this service type's override
 *
 * Per-service override matters because the answers genuinely differ by service:
 * a sea import wants the delivery date held and the breach shouted about, while
 * a warehousing retainer would rather auto-release and re-plan. Storing the
 * overrides INSIDE the one setting (`by_service`) rather than as a second
 * settings key keeps "what is my scheduling policy" a single read, and a single
 * thing to edit.
 */
async function resolvePolicy(client, serviceTypeId = null) {
  const raw = await getSetting(client, "operations", "milestone_policy", null);
  const stored = raw && typeof raw === "object" ? raw : {};
  const { by_service: byService, ...tenantWide } = stored;
  const override = serviceTypeId && byService && typeof byService === "object"
    ? byService[serviceTypeId]
    : null;
  return {
    ...scheduler.DEFAULT_POLICY,
    ...tenantWide,
    ...(override && typeof override === "object" ? override : {}),
  };
}

/** The calendar governing this dossier, compiled into a spec. */
async function resolveCalendar(client, entityId) {
  const rows = await repo.workingCalendar(client, entityId || null);
  if (!rows) return cal.DEFAULT_CALENDAR;
  try {
    return cal.buildCalendar(rows);
  } catch {
    // A calendar configured with no open day would otherwise take every
    // schedule down with it. Fall back rather than fail the operation.
    return cal.DEFAULT_CALENDAR;
  }
}

/** The moment a file opened, and the day an instant is stored as. */
const openedAtOf = (ctx) => new Date((ctx && ctx.created_at) || Date.now());
const dayOf = (calendar, instant) => (instant ? cal.localDate(calendar, instant) : null);

/**
 * What a file's chain is scheduled against.
 *
 *   targetDate  the date the file was given: the delivery promised, else the ETA
 *   promised    a person gave the client that date. Anything else is an estimate
 *   usual       with neither, how long the service usually takes, which the
 *               scheduler counts from whenever the work begins
 *
 * Neither, when the service has no duration: the scheduler then keeps the offset
 * dates, which is honest.
 */
function resolveTarget(ctx, calendar) {
  const given = ctx && (ctx.promised_delivery_date || ctx.eta);
  const count = Number((ctx && ctx.default_duration_days) || 0);
  return {
    targetDate: given ? cal.dueBy(calendar, isoDate(given)) : null,
    promised: !!(ctx && ctx.promised_delivery_date),
    usual: count ? { count, basis: ctx.duration_basis } : null,
  };
}

/** Map a stored instance row onto the shape the pure scheduler expects. */
function toStageInput(calendar, row) {
  const dueBy = (date) => (date ? cal.dueBy(calendar, isoDate(date)) : null);
  return {
    key: row.milestone_instance_id,
    seq: Number(row.stage_seq),
    code: row.code,
    weight: Number(row.weight || 0),
    ownerTier: row.owner_tier || null,
    isAnchor: !!row.is_anchor,
    isTargetLock: !!row.is_target_lock,
    segment: row.chain_segment || "MAIN",
    cadence: row.cadence || null,
    status: row.status,
    completedAt: row.completed_at || null,
    baselineDue: dueBy(row.baseline_due),
    plannedDue: dueBy(row.planned_due),
    forecastDue: dueBy(row.forecast_due),
    manualDueOverride: dueBy(row.manual_due_override),
  };
}

/* ── Owner codes ────────────────────────────────────────────────────────── */

/**
 * Every owner code on these stages must be an ACTIVE row in `milestone_owner`.
 *
 * This is the referential check an FK would have done. 14400 explains why there
 * is no FK: adding a REFERENCES to `milestone_template_stage` — a table that
 * already exists — aborts provisioning a fresh tenant at 13791. So the registry
 * table is fully constrained, the validator checks the code's SHAPE, and this
 * checks that it exists. Removing this without re-instating an FK lets a typo
 * ("CUSTOMSS") publish, and a stage owned by nobody is a stage whose delay the
 * attribution report silently drops.
 *
 * Reported as one error naming every unknown code, not one error per stage: a
 * chain is published in one call and a person fixing it wants the whole list.
 */
async function assertOwnersExist(client, stages = []) {
  const codes = stages.map((s) => s && s.owner_tier).filter(Boolean);
  if (!codes.length) return;
  const unknown = await ownerRegistry.repo.unknownCodes(client, codes);
  if (unknown.length) {
    throw new AppError(
      "UNKNOWN_MILESTONE_OWNER",
      `Not an active milestone owner: ${unknown.join(", ")}. Add it under Milestone Owners, or pick one that exists.`,
      422,
      { owner_tier: unknown },
    );
  }
}

/* ── Templates ──────────────────────────────────────────────────────────── */

/** Publish a NEW active version of a template for a service_type (supersedes older). */
async function publishTemplate(client, { serviceTypeId, stages, actor = {} }) {
  await assertServiceTypesOnLive(client);
  if (!Array.isArray(stages) || stages.length < MIN_STAGES) {
    throw new AppError("TOO_FEW_STAGES", `A chain needs at least ${MIN_STAGES} stages.`, 422);
  }
  // The DB trigger caps this too (0650), but failing here names the rule to the
  // user instead of surfacing a check_violation from a trigger.
  if (stages.length > MAX_STAGES) {
    throw new AppError("TOO_MANY_STAGES", `A chain cannot have more than ${MAX_STAGES} stages.`, 422);
  }
  // Before the transaction: a bad owner code is the caller's mistake, and
  // naming it costs nothing. Inside, it would roll back a half-written chain.
  await assertOwnersExist(client, stages);
  await client.query("BEGIN");
  try {
    const current = await repo.activeTemplate(client, serviceTypeId);
    const days = stageDays(
      stages,
      current ? await repo.stages(client, current.milestone_template_id) : [],
      await repo.usualDuration(client, serviceTypeId),
    );
    const version = await repo.nextVersion(client, serviceTypeId);
    const tpl = await repo.insertTemplate(client, {
      service_type_id: serviceTypeId, version, is_active: true,
      published_by: await resolveActorId(client, actor.user_id), published_at: new Date().toISOString(),
    });
    for (let i = 0; i < stages.length; i += 1) {
      const s = stages[i];
      await repo.insertStage(client, {
        milestone_template_id: tpl.milestone_template_id,
        stage_seq: typeof s.stage_seq === "number" ? s.stage_seq : i + 1,
        code: s.code, label_fr: s.label_fr, label_en: s.label_en || null,
        default_offset_days: s.default_offset_days ?? days[i],
        weight: s.weight || 0,
        min_duration_hours: s.min_duration_hours || 0,
        owner_tier: s.owner_tier || null,
        is_anchor: !!s.is_anchor,
        is_target_lock: !!s.is_target_lock,
        is_client_visible: s.is_client_visible !== false,
        is_clearance_start: !!s.is_clearance_start,
        is_clearance_end: !!s.is_clearance_end,
        is_optional: !!s.is_optional,
        chain_segment: s.chain_segment || "MAIN",
        cadence: s.cadence || null,
        required_evidence_doc_type: s.required_evidence_doc_type || null,
        auto_advance_on_event: s.auto_advance_on_event || null,
      });
    }
    await repo.deactivateOthers(client, serviceTypeId, tpl.milestone_template_id);
    await emitEvent(client, { eventTypeKey: events.TEMPLATE_PUBLISHED, moduleKey: events.MODULE, entityRef: "milestone_template:" + tpl.milestone_template_id, actorUserId: actor.user_id || null });
    await audit(client, { actorUserId: actor.user_id || null, action: events.TEMPLATE_PUBLISHED, moduleKey: events.MODULE, entityRef: "milestone_template:" + tpl.milestone_template_id, after: tpl });
    await client.query("COMMIT");
    return getTemplate(client, tpl.milestone_template_id);
  } catch (err) { await client.query("ROLLBACK"); throw err; }
}

/**
 * Re-activate a superseded version (10708b) — the rollback the register could
 * never express.
 *
 * Publishing a new version deactivates the old one; until now the only way
 * back was to publish ANOTHER new version, which bumps the version counter
 * and leaves a "v4" that is byte-identical to v2 — a lie in the ledger. This
 * instead re-activates the existing version and deactivates whatever is
 * currently active, so the register stays an honest history.
 *
 * Already active is idempotent (the button can be pressed twice), and
 * existing dossiers are untouched either way: a dossier keeps the chain it
 * was stamped with, so a rollback only changes what FUTURE dossiers open
 * with.
 */
async function activateTemplate(client, { id, actor = {} }) {
  await assertServiceTypesOnLive(client);
  const before = await repo.getTemplate(client, id);
  if (!before) return null;
  if (before.is_active) return getTemplate(client, id);

  await client.query("BEGIN");
  try {
    await repo.updateTemplate(client, id, { is_active: true });
    await repo.deactivateOthers(client, before.service_type_id, id);
    const row = await repo.getTemplate(client, id);
    await emitEvent(client, {
      eventTypeKey: events.TEMPLATE_ACTIVATED, moduleKey: events.MODULE,
      entityRef: "milestone_template:" + id, actorUserId: actor.user_id || null,
      payload: { service_type_id: before.service_type_id, version: before.version },
    });
    await audit(client, {
      actorUserId: actor.user_id || null, action: events.TEMPLATE_ACTIVATED,
      moduleKey: events.MODULE, entityRef: "milestone_template:" + id,
      before: { is_active: before.is_active }, after: { is_active: true },
    });
    await client.query("COMMIT");
    return row;
  } catch (err) { await client.query("ROLLBACK"); throw err; }
}

/* ── Instantiation ──────────────────────────────────────────────────────── */

/**
 * Take a file's milestones away, because it is moving to another service type.
 *
 * Only while NOTHING on them has happened. A step somebody marked done is a fact
 * about this file, with a date, a name and perhaps a proof; replacing the chain
 * would erase it, so from then on the service type is fixed.
 *
 * A client's question about a step stays on the file, without the step. Joins
 * the caller's transaction, so the chain goes only if the file is saved.
 */
async function dropUnstartedChain(client, { dossierId }) {
  if (await repo.chainHasMoved(client, dossierId)) {
    throw new AppError("SERVICE_TYPE_FIXED", "Work has started on this file's milestones, so its service type can no longer be changed.", 409);
  }
  return repo.dropChain(client, dossierId);
}

/**
 * Stamp the active template onto a dossier, with all three dates computed.
 *
 * The first milestone starts there and then (owner, 23/12/2026): opening a file
 * IS the beginning of its work, and a chain of fourteen "Pending" said nobody
 * had taken it up.
 *
 * Stage config is SNAPSHOTTED onto each instance rather than read through to the
 * template. A template is versioned and editable; a chain in flight must not
 * silently change weight or ownership underneath the file it is scheduling.
 */
async function instantiate(client, { dossierId, serviceTypeId, baseDate, actor = {} }) {
  if ((await repo.existingInstances(client, dossierId)) > 0) throw new AppError("ALREADY_INSTANTIATED", "This operations file already has milestones", 409);
  const tpl = await repo.activeTemplate(client, serviceTypeId);
  if (!tpl) throw new AppError("NO_TEMPLATE", "No active milestone template for this service type", 422);
  const stageRows = await repo.stages(client, tpl.milestone_template_id);

  const ctx = await repo.scheduleContext(client, dossierId);
  if (ctx && isTerminal(ctx.status)) throw closedFile(ctx.status);
  const calendar = await resolveCalendar(client, ctx && ctx.entity_id);
  const policy = await resolvePolicy(client, serviceTypeId);
  // From the moment the file was opened, not that morning: a file opened in the
  // evening had its first milestone due that same day, and was born late.
  const openedAt = baseDate ? new Date(`${baseDate}T08:00:00Z`) : openedAtOf(ctx);

  const planned = scheduler.computeSchedule({
    stages: stageRows.map((s) => ({
      key: s.stage_id,
      seq: Number(s.stage_seq),
      code: s.code,
      weight: Number(s.weight || 0),
      offsetDays: Number(s.default_offset_days || 0),
      ownerTier: s.owner_tier || null,
      isAnchor: !!s.is_anchor,
      isTargetLock: !!s.is_target_lock,
      segment: s.chain_segment || "MAIN",
      cadence: s.cadence || null,
      status: "PENDING",
    })),
    now: new Date(),
    openedAt,
    ...resolveTarget(ctx, calendar),
    calendar,
    policy,
  });
  const decisions = new Map(planned.stages.map((d) => [d.key, d]));
  // With no horizon, the template's offsets, which is exactly what they are for.
  // A chain that has none is left without dates: "all of it today" is not a plan.
  const base = dayOf(calendar, openedAt);
  const hasOffsets = stageRows.some((s) => Number(s.default_offset_days) > 0);

  await client.query("BEGIN");
  try {
    const out = [];
    for (const s of stageRows) {
      const first = s === stageRows[0];
      const d = decisions.get(s.stage_id);
      const plannedDue = d.noHorizon && hasOffsets ? computeDue(base, s.default_offset_days) : dayOf(calendar, d.plannedDue);
      const inst = await repo.insertInstance(client, {
        dossier_id: dossierId, stage_seq: s.stage_seq, code: s.code,
        label: s.label_fr, label_en: s.label_en || null,
        // `due_date` stays populated and equal to the commitment: the Control
        // Tower, the 360° tab and the portal have always read it, and this
        // engine must not break them to introduce its own columns.
        due_date: plannedDue,
        baseline_due: dayOf(calendar, d.baselineDue) || plannedDue,
        planned_due: plannedDue,
        forecast_due: dayOf(calendar, d.forecastDue) || plannedDue,
        status: first ? "IN_PROGRESS" : "PENDING",
        actual_start: first ? new Date().toISOString() : null,
        health: d.health,
        weight: s.weight || 0,
        min_duration_hours: s.min_duration_hours || 0,
        owner_tier: s.owner_tier || null,
        responsible_role_id: s.responsible_role_id || null,
        is_anchor: !!s.is_anchor,
        is_target_lock: !!s.is_target_lock,
        is_client_visible: s.is_client_visible !== false,
        is_optional: !!s.is_optional,
        chain_segment: s.chain_segment || "MAIN",
        cadence: s.cadence || null,
        required_evidence_doc_type: s.required_evidence_doc_type || null,
        auto_advance_on_event: s.auto_advance_on_event || null,
      });
      out.push(inst);
    }
    await emitEvent(client, { eventTypeKey: events.INSTANTIATED, moduleKey: events.MODULE, entityRef: "dossier:" + dossierId, actorUserId: actor.user_id || null });
    if (planned.meta.breached) await reportBreach(client, { dossierId, meta: planned.meta, actor });
    await audit(client, { actorUserId: actor.user_id || null, action: events.INSTANTIATED, moduleKey: events.MODULE, entityRef: "dossier:" + dossierId, after: { count: out.length, provisional: planned.meta.provisional } });
    await client.query("COMMIT");
    return out;
  } catch (err) { await client.query("ROLLBACK"); throw err; }
}

/**
 * Give the service's active chain to its open files that have none (D6, ST-05).
 *
 * Files opened before a service had a chain never got one: instantiation runs
 * when a file is created, and nothing ran it again once the chain existed. This
 * is the "Apply to N open files without a chain" that publishing the first chain
 * offers. Open and in-progress files only; completed and cancelled ones are left
 * alone, and a file that already has a chain is never touched.
 *
 * One file per transaction (`instantiate` owns its own): a failure on one file
 * does not undo the others, and is reported by reference rather than swallowed.
 * Each chain is scheduled from when its file was opened, as it would have been
 * had the chain existed then.
 */
async function applyToOpenFiles(client, { serviceTypeId, actor = {} }) {
  const tpl = await repo.activeTemplate(client, serviceTypeId);
  if (!tpl) throw new AppError("NO_TEMPLATE", "This service type has no published milestone chain yet", 422);
  const files = await repo.filesWithoutChain(client, serviceTypeId);
  let applied = 0;
  const failed = [];
  for (const f of files) {
    try {
      await instantiate(client, { dossierId: f.dossier_id, serviceTypeId, actor });
      applied += 1;
    } catch (err) {
      // Raced by another request that gave the file its chain first: nothing to do.
      if (err && err.code === "ALREADY_INSTANTIATED") continue;
      failed.push({ dossier_id: f.dossier_id, ref: f.ref, message: (err && err.message) || "Could not apply the chain" });
    }
  }
  return { applied, failed, version: tpl.version };
}

/* ── Re-baselining ──────────────────────────────────────────────────────── */

/**
 * Recompute a dossier's chain and persist what moved.
 *
 * Writes only what CHANGED, and logs each movement to milestone_rebaseline_log
 * — that log is what turns "the carrier costs us four days a file" from an
 * assertion into a query, and it is the audit trail behind every date a client
 * was shown.
 *
 * `replan` is for a person who changed the plan itself: see `computeSchedule`.
 */
async function recalculate(client, { dossierId, trigger = "SCAN", replan = null, actor = {} }) {
  const rows = await repo.listByDossier(client, dossierId);
  if (!rows.length) return { changed: 0, meta: null };

  const ctx = await repo.scheduleContext(client, dossierId);
  // A closed file keeps the dates it was closed with: nothing on it is still to come.
  if (ctx && isTerminal(ctx.status)) return { changed: 0, meta: null };
  const calendar = await resolveCalendar(client, ctx && ctx.entity_id);
  const policy = await resolvePolicy(client, ctx && ctx.service_type_id);

  const result = scheduler.computeSchedule({
    stages: rows.map((r) => toStageInput(calendar, r)),
    now: new Date(),
    openedAt: openedAtOf(ctx),
    ...resolveTarget(ctx, calendar),
    replan,
    calendar,
    policy,
  });

  const byId = new Map(rows.map((r) => [r.milestone_instance_id, r]));
  let changed = 0;

  for (const d of result.stages) {
    const row = byId.get(d.key);
    if (!row || row.status === "DONE") continue;   // guardrail 1: frozen.

    // No date is an answer too: a stage nobody can date loses the one it had.
    const nextPlanned = dayOf(calendar, d.plannedDue);
    const nextForecast = dayOf(calendar, d.forecastDue);
    const nextBaseline = dayOf(calendar, d.baselineDue);
    const movedPlanned = nextPlanned !== isoDate(row.planned_due);
    const movedForecast = nextForecast !== isoDate(row.forecast_due);
    const healthChanged = d.health && d.health !== row.health;
    if (!movedPlanned && !movedForecast && !healthChanged) continue;

    await repo.updateInstance(client, row.milestone_instance_id, {
      planned_due: nextPlanned,
      forecast_due: nextForecast,
      // Written once, then never again — see guardrail 1.
      baseline_due: row.baseline_due ? isoDate(row.baseline_due) : nextBaseline,
      due_date: nextPlanned,
      health: d.health,
      last_rebaselined_at: new Date().toISOString(),
    });
    changed += 1;

    if (movedPlanned || movedForecast) {
      await repo.logRebaseline(client, {
        dossier_id: dossierId,
        milestone_instance_id: row.milestone_instance_id,
        trigger_event: trigger,
        old_planned_due: isoDate(row.planned_due),
        new_planned_due: nextPlanned,
        old_forecast_due: isoDate(row.forecast_due),
        new_forecast_due: nextForecast,
        outcome: d.outcome || null,
        actor_user_id: await resolveActorId(client, actor.user_id),
      });
    }
  }

  if (changed) {
    await emitEvent(client, {
      eventTypeKey: events.REBASELINED, moduleKey: events.MODULE,
      entityRef: "dossier:" + dossierId, actorUserId: actor.user_id || null,
      payload: { changed, breached: result.meta.breached, trigger },
    });
  }
  // Said when it becomes true, not at every scan for as long as it stays so.
  const known = rows.some((r) => r.status !== "DONE" && r.health === scheduler.HEALTH.BREACH);
  if (result.meta.breached && !known) await reportBreach(client, { dossierId, meta: result.meta, actor });
  if (result.meta.lockReleased) {
    await emitEvent(client, {
      eventTypeKey: events.LOCK_RELEASED, moduleKey: events.MODULE,
      entityRef: "dossier:" + dossierId, actorUserId: actor.user_id || null,
    });
  }
  return { changed, meta: result.meta };
}

function reportBreach(client, { dossierId, meta, actor }) {
  return emitEvent(client, {
    eventTypeKey: events.SLA_BREACH_FORECAST, moduleKey: events.MODULE,
    entityRef: "dossier:" + dossierId, actorUserId: actor.user_id || null,
    payload: { horizon_hours: meta.horizonHours },
  });
}

/* ── Advancing ──────────────────────────────────────────────────────────── */

/**
 * A milestone of a file that is still being worked on, with its file held.
 *
 * Everything that moves a chain comes through here, so "a closed file no longer
 * changes" is said once. The file is taken before the milestone is read again:
 * the one this answers with cannot have moved since.
 */
async function openStage(client, instanceId) {
  const found = await repo.getInstance(client, instanceId);
  if (!found) throw new AppError("NOT_FOUND", "Milestone not found", 404);
  await assertFileOpen(client, found.dossier_id);
  return repo.getInstance(client, instanceId);
}

async function assertFileOpen(client, dossierId) {
  const file = await repo.lockFile(client, dossierId);
  if (file && isTerminal(file.status)) throw closedFile(file.status);
}

/** One of the file's documents, by id, or the refusal somebody can act on. */
async function documentOnFile(client, dossierId, docId) {
  const doc = (await repo.fileDocuments(client, dossierId)).find((d) => d.doc_id === docId);
  if (!doc) throw new AppError("EVIDENCE_NOT_ON_FILE", "That document is not on this file any more. Choose another one.", 422, { evidence_vault_id: ["not on this file"] });
  return doc;
}

/**
 * What a milestone is completed with: its document, or why it has none (15758).
 *
 * The document somebody chose, whatever its type; else the one already on the
 * file that fits; else the reason. Completed by an event, a milestone is never
 * refused: the paper that proves the work is signed, and the gap shows on the
 * milestone and when the file is closed.
 */
async function proofOf(client, inst, { evidenceVaultId, missingReason, fromEvent }) {
  if (evidenceVaultId) {
    const doc = await documentOnFile(client, inst.dossier_id, evidenceVaultId);
    return { evidence_vault_id: doc.doc_id, evidence_missing_reason: null };
  }
  if (!inst.required_evidence_doc_type) return {};
  const stages = await repo.listByDossier(client, inst.dossier_id);
  const doc = allotDocuments(stages, await repo.fileDocuments(client, inst.dossier_id)).get(inst.milestone_instance_id);
  if (doc) return { evidence_vault_id: doc.doc_id, evidence_missing_reason: null };
  if (fileClosing.isReason(missingReason)) return { evidence_missing_reason: String(missingReason).trim() };
  if (fromEvent) return {};
  throw new AppError(
    "EVIDENCE_REQUIRED",
    "This milestone asks for a document that is not on the file. Add it, or say why it is missing.",
    422,
    { evidence_missing_reason: ["required"], required_evidence_doc_type: inst.required_evidence_doc_type },
  );
}

/**
 * A file starts being worked on when its chain moves past opening it: its first
 * milestone completed, or another one started. Nobody has to press Start.
 */
async function startFile(client, dossierId, actor) {
  const file = await repo.startFile(client, dossierId);
  if (!file) return;
  const entityRef = "dossier:" + dossierId;
  await emitEvent(client, { eventTypeKey: fileEvents.UPDATED, moduleKey: fileEvents.MODULE, entityRef, actorUserId: actor.user_id || null });
  await audit(client, { actorUserId: actor.user_id || null, action: fileEvents.statusChange(file.status), moduleKey: fileEvents.MODULE, entityRef, before: { status: "OPEN" }, after: { status: file.status } });
}

/**
 * The milestone the person said to start with this one completed.
 *
 * When somebody else began it in between there is nothing left to do, and that is
 * no reason to refuse the completion they came for.
 */
async function startNext(client, { dossierId, instanceId, actor }) {
  const next = await repo.getInstance(client, instanceId);
  if (!next || next.dossier_id !== dossierId) {
    throw new AppError("NOT_ON_FILE", "The milestone to start next is not on this file.", 422, { start_next_id: ["not on this file"] });
  }
  if (next.status === "PENDING") await advance(client, { instanceId, to: "IN_PROGRESS", actor });
}

/**
 * Move a milestone along.
 *
 * @param startNextId completing: the milestone to start with it. Said by a person
 *   each time (owner, 23/12/2026), so one completed by another record starts none
 * @param fromEvent the work was proved by another record (a transit order
 *   lodged, a delivery note signed, the file itself closed), not said by a person
 */
async function advance(client, { instanceId, to, evidenceVaultId = null, missingReason = null, causeReasonCode = null, causeNote = null, startNextId = null, fromEvent = false, actor = {} }) {
  return atomically(client, async () => {
    const inst = await openStage(client, instanceId);
    if (!canAdvance(inst.status, to)) throw new AppError("BAD_TRANSITION", `This milestone cannot go from "${codeWords(inst.status)}" to "${codeWords(to)}"`, 422);
    // "File closed" is only true once the file is.
    if (to === "DONE" && !fromEvent && inst.auto_advance_on_event === CLOSES_WITH_FILE) {
      throw new AppError("CLOSES_WITH_FILE", "This milestone completes itself when the file is completed.", 422);
    }

    const fields = { status: to };
    if (to === "IN_PROGRESS" && !inst.actual_start) fields.actual_start = new Date().toISOString();
    if (to === "DONE") {
      Object.assign(fields, await proofOf(client, inst, { evidenceVaultId, missingReason, fromEvent }));
      const completedAt = new Date();
      fields.completed_at = completedAt.toISOString();
      // completed_by is REFERENCES app_user(user_id) in the schema being written
      // to. Under TEST that's the sandbox schema while the user lives in LIVE, so
      // a raw id raises 23503 and the milestone can never be completed — Start
      // worked (no actor column) and Complete didn't. Record the completion even
      // when the actor can't be validated here.
      fields.completed_by = await resolveActorId(client, actor.user_id);
      fields.health = "DONE";
      const ctx = await repo.scheduleContext(client, inst.dossier_id);
      const calendar = await resolveCalendar(client, ctx && ctx.entity_id);
      // A completed stage's forecast IS its actual — leaving the last prediction
      // frozen in place would leave the row disagreeing with itself forever.
      // `planned_due` is untouched: that is the promise, and whether it was kept
      // is precisely what `variance_hours` below records.
      fields.forecast_due = dayOf(calendar, completedAt);

      // GUARDRAIL 4 — attribute the slip to the tier that owns THIS stage.
      const variance = scheduler.attributeVariance({
        stage: toStageInput(calendar, inst), completedAt, calendar, causeReasonCode,
      });
      fields.variance_hours = variance.varianceHours;
      fields.attributed_to = variance.attributedTo;
      fields.cause_reason_code = variance.causeReasonCode;
      if (causeNote) fields.cause_note = causeNote;
    } else if (evidenceVaultId) {
      fields.evidence_vault_id = (await documentOnFile(client, inst.dossier_id, evidenceVaultId)).doc_id;
    }

    const row = await repo.updateInstance(client, instanceId, fields);

    // The first milestone was started by opening the file; any other move is work.
    if (to === "DONE" || (to === "IN_PROGRESS" && inst.status === "PENDING")) await startFile(client, inst.dossier_id, actor);

    // Reality moved, so the rest of the chain is re-forecast from the ACTUAL
    // completion rather than left pointing at dates that are now fiction.
    if (to === "DONE") {
      await recalculate(client, { dossierId: inst.dossier_id, trigger: "ADVANCE", actor });
    }

    // Emit on the DOSSIER ref so orchestration can react (e.g. all-milestones-done
    // → dossier.milestones_completed). Previously advance only audited.
    await emitEvent(client, { eventTypeKey: events.ADVANCED, moduleKey: events.MODULE, entityRef: "dossier:" + inst.dossier_id, actorUserId: actor.user_id || null, payload: { milestone_instance_id: instanceId, code: inst.code, to, variance_hours: row.variance_hours, attributed_to: row.attributed_to } });
    await audit(client, { actorUserId: actor.user_id || null, action: events.ADVANCED, moduleKey: events.MODULE, entityRef: "milestone_instance:" + instanceId, before: inst, after: row });
    if (to === "DONE" && startNextId) await startNext(client, { dossierId: inst.dossier_id, instanceId: startNextId, actor });
    return row;
  });
}

/**
 * Complete the milestones that closing the file completes (15758): "File closed"
 * at the end of a chain no invoice ends. Called while the file is being closed,
 * before it is, so the record of it is an ordinary milestone's.
 */
async function completeWithFile(client, { dossierId, actor = {} }) {
  const stages = (await repo.listByDossier(client, dossierId))
    .filter((s) => s.auto_advance_on_event === CLOSES_WITH_FILE && s.status !== "DONE");
  for (const s of stages) {
    const move = (to) => advance(client, { instanceId: s.milestone_instance_id, to, fromEvent: true, actor });
    if (s.status !== "IN_PROGRESS") await move("IN_PROGRESS");
    await move("DONE");
  }
  return stages.length;
}

/**
 * The document a milestone asked for, added after it was completed without one.
 *
 * Allowed on a closed file too: a late paper is exactly what the closing record
 * says is missing, and refusing it would leave the file wrong for good.
 */
async function addDocument(client, { instanceId, evidenceVaultId, actor = {} }) {
  return atomically(client, async () => {
    const before = await repo.getInstance(client, instanceId);
    if (!before) throw new AppError("NOT_FOUND", "Milestone not found", 404);
    const doc = await documentOnFile(client, before.dossier_id, evidenceVaultId);
    const row = await repo.updateInstance(client, instanceId, { evidence_vault_id: doc.doc_id, evidence_missing_reason: null });
    await audit(client, {
      actorUserId: actor.user_id || null, action: events.DOCUMENT_ADDED, moduleKey: events.MODULE,
      entityRef: "milestone_instance:" + instanceId,
      before: { evidence_vault_id: before.evidence_vault_id || null, evidence_missing_reason: before.evidence_missing_reason || null },
      after: { evidence_vault_id: doc.doc_id, document: doc.name || doc.type_code || null },
    });
    return row;
  });
}

/**
 * Un-complete a stage that was marked DONE in error.
 *
 * Frozen-DONE is what makes variance measurable, so this is the ONLY way back —
 * governed, reasoned and audited, rather than an ordinary transition. Without
 * it a fat-fingered Complete would poison a chain's anchor permanently.
 *
 * Its document stays with it; why it had none does not, because that was about
 * the completion being undone.
 */
async function reopen(client, { instanceId, reason, actor = {} }) {
  return atomically(client, async () => {
    const inst = await openStage(client, instanceId);
    if (inst.status !== "DONE") throw new AppError("NOT_DONE", "Only a completed milestone can be reopened", 422);
    if (!reason || !String(reason).trim()) throw new AppError("REASON_REQUIRED", "A reason is required to reopen a milestone", 422);

    const row = await repo.updateInstance(client, instanceId, {
      status: "IN_PROGRESS",
      completed_at: null,
      completed_by: null,
      health: "OK",
      variance_hours: null,
      attributed_to: null,
      evidence_missing_reason: null,
      reopened_at: new Date().toISOString(),
      reopened_by: await resolveActorId(client, actor.user_id),
      reopen_reason: String(reason).trim(),
    });
    await recalculate(client, { dossierId: inst.dossier_id, trigger: "REOPEN", actor });
    await emitEvent(client, { eventTypeKey: events.REOPENED, moduleKey: events.MODULE, entityRef: "dossier:" + inst.dossier_id, actorUserId: actor.user_id || null, payload: { milestone_instance_id: instanceId, code: inst.code } });
    await audit(client, { actorUserId: actor.user_id || null, action: events.REOPENED, moduleKey: events.MODULE, entityRef: "milestone_instance:" + instanceId, before: inst, after: row });
    return row;
  });
}

/** Shares `points` out among the stages of one part, as they stood to each other. */
async function reshare(client, stages, points) {
  if (points < stages.length) {
    throw new AppError("SHARE_TOO_LARGE", `This share leaves nothing for the other stages. It can be ${100 - stages.length} % at most.`, 422, { weight: ["too large"] });
  }
  const shares = shareOut(stages.map((s) => Number(s.weight)), points);
  for (const [i, s] of stages.entries()) {
    if (Number(s.weight) !== shares[i]) await repo.updateInstance(client, s.milestone_instance_id, { weight: shares[i] });
  }
}

const partOf = (r) => r.chain_segment || "MAIN";
/** The stages a stage shares the time of its part with. Work that repeats has none to share. */
const sharingWith = (rows, segment, exceptId = null) =>
  rows.filter((r) => partOf(r) === segment && Number(r.weight) > 0 && r.milestone_instance_id !== exceptId);

/** Below this, half the way between two stages rounds onto one of them (numeric(10,4)). */
const NO_ROOM = 0.0002;

/**
 * The sequence that puts a stage right after another one, or first. Halving the
 * gap fits a dozen stages in one place; past that the chain is numbered again.
 */
async function seqAfter(client, rows, afterId) {
  const place = (list) => {
    const at = afterId ? list.findIndex((r) => r.milestone_instance_id === afterId) : -1;
    const before = at < 0 ? 0 : Number(list[at].stage_seq);
    const next = list[at + 1];
    return { seq: next ? (before + Number(next.stage_seq)) / 2 : before + 1, room: next ? Number(next.stage_seq) - before : 1 };
  };
  const found = place(rows);
  if (found.room >= NO_ROOM) return found.seq;
  const again = rows.map((r, i) => ({ ...r, stage_seq: i + 1 }));
  for (const r of again) await repo.updateInstance(client, r.milestone_instance_id, { stage_seq: r.stage_seq });
  return place(again).seq;
}

const tooManyStages = () => new AppError("TOO_MANY_STAGES", `A file cannot have more than ${MAX_FILE_STAGES} stages.`, 422);

/**
 * Insert an ad-hoc milestone into a live chain, between two existing stages.
 *
 * The kickoff asked for this by name: a problem arises before the next
 * milestone, so a stage is inserted and the schedule downstream recalculates
 * itself.
 *
 * It comes with a share of the time and nothing else (owner, 25/12/2026), an even
 * one when nobody says, and the others give it up in proportion: 100 in all.
 */
async function addStage(client, { dossierId, afterSeq, code, label, labelEn = null, weight = null, ownerTier = null, isClientVisible = true, actor = {} }) {
  await assertOwnersExist(client, [{ owner_tier: ownerTier }]);
  return atomically(client, async () => {
    await assertFileOpen(client, dossierId);
    const rows = await repo.listByDossier(client, dossierId);
    if (rows.length >= MAX_FILE_STAGES) throw tooManyStages();
    // Part of the work it was inserted into: receiving goods, or sending them out.
    const after = rows.findLast((r) => Number(r.stage_seq) <= Number(afterSeq || 0));
    const beside = after || rows[0];
    const segment = beside ? partOf(beside) : "MAIN";
    // A chain that gives no shares gives this one none either.
    const sharing = sharingWith(rows, segment);
    const share = sharing.length ? weight ?? Math.round(100 / (sharing.length + 1)) : 0;
    await reshare(client, sharing, 100 - share);
    const row = await repo.insertInstance(client, {
      dossier_id: dossierId, stage_seq: await seqAfter(client, rows, after ? after.milestone_instance_id : null), code, label, label_en: labelEn,
      status: "PENDING", is_ad_hoc: true, weight: share,
      owner_tier: ownerTier, is_client_visible: isClientVisible,
      chain_segment: segment,
    });
    await settle(client, { dossierId, trigger: "INSERT", action: events.STAGE_INSERTED, entityRef: "dossier:" + dossierId, after: row, actor });
    return repo.getInstance(client, row.milestone_instance_id);
  });
}

/** What every change to one file's own stages does once it is made. */
async function settle(client, { dossierId, trigger, action, entityRef, before, after, actor }) {
  await recalculate(client, { dossierId, trigger, replan: "SHARES", actor });
  await audit(client, { actorUserId: actor.user_id || null, action, moduleKey: events.MODULE, entityRef, before, after });
}

/** Puts a stage right after another one of its part, or first in it (`afterId` null). */
async function moveStage(client, { instanceId, afterId = null, actor = {} }) {
  return atomically(client, async () => {
    const inst = await openStage(client, instanceId);
    const rows = (await repo.listByDossier(client, inst.dossier_id)).filter((r) => r.milestone_instance_id !== instanceId);
    const after = afterId ? rows.find((r) => r.milestone_instance_id === afterId) : null;
    if (afterId && !after) throw new AppError("NOT_ON_FILE", "The stage to put it after is not on this file.", 422, { after_id: ["not on this file"] });
    const next = rows[after ? rows.indexOf(after) + 1 : 0];
    // Its share is one of its part's hundred, so it stays in it.
    if (rows.length && ![after, next].some((r) => r && partOf(r) === partOf(inst))) {
      throw new AppError("OTHER_PART", "This stage belongs to another part of the work and cannot be moved there.", 422, { after_id: ["another part"] });
    }
    const row = await repo.updateInstance(client, instanceId, { stage_seq: await seqAfter(client, rows, afterId) });
    await settle(client, {
      dossierId: inst.dossier_id, trigger: "MOVE", action: events.STAGE_MOVED, entityRef: "milestone_instance:" + instanceId,
      before: { stage_seq: inst.stage_seq }, after: { stage_seq: row.stage_seq, after: after ? after.code : null }, actor,
    });
    return repo.getInstance(client, instanceId);
  });
}

/**
 * Change one stage of one file: its names, its share of the time, who owns it,
 * whether the client sees it. The service's own stages do not change, and only a
 * new share moves dates.
 */
async function editStage(client, { instanceId, changes, actor = {} }) {
  if (changes.owner_tier) await assertOwnersExist(client, [{ owner_tier: changes.owner_tier }]);
  return atomically(client, async () => {
    const inst = await openStage(client, instanceId);
    if (inst.status === "DONE") throw new AppError("STAGE_DONE", "This stage is done, so it no longer changes. Reopen it first if it was completed by mistake.", 422);
    const reweighed = changes.weight !== undefined && changes.weight !== Number(inst.weight);
    if (reweighed) {
      const others = sharingWith(await repo.listByDossier(client, inst.dossier_id), partOf(inst), instanceId);
      if (!others.length) throw new AppError("NO_SHARE", "No other stage shares the time with this one, so its share cannot change.", 422, { weight: ["no others"] });
      await reshare(client, others, 100 - changes.weight);
    }
    const row = await repo.updateInstance(client, instanceId, changes);
    if (reweighed) await recalculate(client, { dossierId: inst.dossier_id, trigger: "EDIT", replan: "SHARES", actor });
    const only = (r) => Object.fromEntries(Object.keys(changes).map((k) => [k, r[k]]));
    await audit(client, {
      actorUserId: actor.user_id || null, action: events.STAGE_EDITED, moduleKey: events.MODULE,
      entityRef: "milestone_instance:" + instanceId, before: only(inst), after: only(row),
    });
    return repo.getInstance(client, instanceId);
  });
}

/**
 * Take a stage off one file, because this file does not need it (15920). It leaves
 * the list for everybody, the client included, and the others share its time.
 *
 * Not a stage already done, which is what happened, and not the one that carries
 * the date promised to the client.
 */
async function takeStageOff(client, { instanceId, reason, actor = {} }) {
  const why = String(reason || "").trim();
  if (why.length < 3) throw new AppError("REASON_REQUIRED", "Say why this file does not need the stage.", 422, { reason: ["required"] });
  return atomically(client, async () => {
    const inst = await openStage(client, instanceId);
    if (inst.status === "DONE") throw new AppError("STAGE_DONE", "This stage is done, so it stays on the file. Reopen it first if it was completed by mistake.", 422);
    if (inst.is_target_lock) throw new AppError("STAGE_HOLDS_PROMISE", "This stage carries the date promised to the client, so it stays on the file.", 422);
    const rows = await repo.listByDossier(client, inst.dossier_id);
    if (rows.length === 1) throw new AppError("LAST_STAGE", "A file keeps at least one stage.", 422);

    const off = await repo.takeStageOff(client, instanceId, {
      reason: why, by: await resolveActorId(client, actor.user_id), byName: actor.display_name || actor.email || null,
    });
    await reshare(client, sharingWith(rows, partOf(inst), instanceId), 100);
    await settle(client, {
      dossierId: inst.dossier_id, trigger: "TAKE_OFF", action: events.STAGE_TAKEN_OFF, entityRef: "dossier:" + inst.dossier_id,
      before: { code: inst.code, label: inst.label, label_en: inst.label_en, weight: inst.weight }, after: { reason: why }, actor,
    });
    return { milestone_instance_id: instanceId, dossier_id: inst.dossier_id, code: off.code, label_fr: off.label, label_en: off.label_en, reason: off.reason };
  });
}

/** Put it back where it was, with the share it had. */
async function putStageBack(client, { instanceId, actor = {} }) {
  return atomically(client, async () => {
    const off = await repo.getTakenOff(client, instanceId);
    if (!off) throw new AppError("NOT_FOUND", "This stage is not one that was taken off.", 404);
    await assertFileOpen(client, off.dossier_id);
    const rows = await repo.listByDossier(client, off.dossier_id);
    if (rows.length >= MAX_FILE_STAGES) throw tooManyStages();

    const had = Number(off.stage.weight);
    const others = sharingWith(rows, partOf(off.stage));
    // Stages added meanwhile each keep at least one percent, and with none left it has it all.
    const weight = had > 0 ? (others.length ? Math.min(had, 100 - others.length) : 100) : 0;
    await reshare(client, others, 100 - weight);
    // Its own place, unless a stage was put there meanwhile: then right after that one.
    const inItsPlace = rows.find((r) => Number(r.stage_seq) === Number(off.stage.stage_seq));
    const seq = inItsPlace ? await seqAfter(client, rows, inItsPlace.milestone_instance_id) : off.stage.stage_seq;
    const row = await repo.putStageBack(client, off, { weight, stage_seq: seq });
    await settle(client, {
      dossierId: off.dossier_id, trigger: "PUT_BACK", action: events.STAGE_PUT_BACK, entityRef: "dossier:" + off.dossier_id,
      before: { reason: off.reason, taken_off_at: off.taken_off_at }, after: { code: row.code, label: row.label, label_en: row.label_en, weight: row.weight }, actor,
    });
    return repo.getInstance(client, instanceId);
  });
}

const takenOff = (client, dossierId) => repo.takenOff(client, dossierId);

/**
 * Correct a stage's WORDING on a published version, in place.
 *
 * Meeting 7, 01:35:55 and 01:55:13. Until now the only way to fix "visibility"
 * (for "feasibility") was to publish a whole new version of the chain, which
 * bumps the version counter and leaves a v4 that differs from v3 by one letter —
 * the same dishonest ledger `activateTemplate` was written to avoid.
 *
 * WHAT MOVES AND WHAT DOES NOT. Labels only, enforced by the validator's
 * `.strict()` and by this function reading nothing else off the body. A weight,
 * an owner or the stage list changes the SCHEDULE, and a dossier was stamped with
 * the stages it opened under; changing those under a file in flight is what
 * publishing a version exists to prevent. Wording carries no schedule.
 *
 * It PROPAGATES to the open instances stamped from this stage (repo
 * .renameOpenInstances), because the typo is on their screen too and a correction
 * that only reaches future files is not a correction. DONE stages keep the label
 * they were signed off under — that is the record of what was completed.
 */
async function renameStage(client, { stageId, labelFr, labelEn, actor = {} }) {
  await assertServiceTypesOnLive(client);
  const before = await repo.stageWithTemplate(client, stageId);
  if (!before) throw new AppError("NOT_FOUND", "Milestone stage not found", 404);

  const fields = {};
  if (labelFr !== undefined) fields.label_fr = String(labelFr).trim();
  if (labelEn !== undefined) fields.label_en = labelEn === null ? null : String(labelEn).trim() || null;
  if (fields.label_fr === "") {
    throw new AppError("VALIDATION_ERROR", "Every stage needs a French name.", 422, { label_fr: ["required"] });
  }

  return atomically(client, async () => {
    const row = await repo.updateStage(client, stageId, fields);
    // Only the ACTIVE version's stages are on an open file's screen. A
    // superseded version's wording is history, and rewriting the instances of a
    // chain that is no longer published would reach files stamped from a
    // DIFFERENT version that happens to share the code.
    const propagated = before.is_active
      ? await repo.renameOpenInstances(client, {
        serviceTypeId: before.service_type_id,
        code: before.code,
        labelFr: fields.label_fr,
        labelEn: fields.label_en,
      })
      : 0;
    await audit(client, {
      actorUserId: actor.user_id || null,
      action: events.STAGE_RENAMED,
      moduleKey: events.MODULE,
      entityRef: "milestone_template_stage:" + stageId,
      before: { label_fr: before.label_fr, label_en: before.label_en || null },
      after: { label_fr: row.label_fr, label_en: row.label_en || null, open_instances_updated: propagated },
    });
    return { ...row, open_instances_updated: propagated, template_is_active: !!before.is_active };
  });
}

const getTemplate = (client, id) => repo.getTemplate(client, id);
const listTemplates = (client, q) => repo.listTemplates(client, q);
const listByDossier = (client, dossierId) => repo.listByDossier(client, dossierId);

/**
 * A file's chain as a person reads it: each milestone with the document it asks
 * for, in the company's own words, and the one it has. `document.linked` is
 * false when the document is only waiting on the file: completing the milestone
 * takes it.
 */
async function chain(client, dossierId) {
  const stages = await repo.listByDossier(client, dossierId);
  const codes = [...new Set(stages.map((s) => s.required_evidence_doc_type).filter(Boolean))];
  const [documents, types, file] = await Promise.all([
    codes.length || stages.some((s) => s.evidence_vault_id) ? repo.fileDocuments(client, dossierId) : [],
    repo.documentTypes(client, codes),
    stages.length ? repo.scheduleContext(client, dossierId) : null,
  ]);
  const held = allotDocuments(stages, documents);
  const byCode = new Map(types.map((t) => [t.code, t]));
  return stages.map((s) => {
    const wanted = s.required_evidence_doc_type;
    const type = byCode.get(wanted);
    return {
      ...s,
      is_promised: !!s.is_target_lock && !!(file && file.promised_delivery_date),
      required_document: wanted
        ? { code: wanted, ref_id: type ? type.ref_id : null, name_en: type ? type.name_en : null, name_fr: type ? type.name_fr : null }
        : null,
      document: held.get(s.milestone_instance_id) || null,
    };
  });
}

/** The documents somebody may give a milestone: every one that counts on its file, newest first. */
const listDocuments = async (client, dossierId) => (await repo.fileDocuments(client, dossierId)).reverse();
const listAssumptions = (client, serviceTypeId) => repo.assumptions(client, serviceTypeId);

/** Delay attribution: by owner tier, and the stages behind each tier's number. */
async function attribution(client, q = {}) {
  const [byTier, byStage] = await Promise.all([
    repo.attributionSummary(client, q),
    repo.attributionByStage(client, q),
  ]);
  return { by_tier: byTier, by_stage: byStage };
}
/**
 * Replace the published assumptions for a service type.
 *
 * These are shown to the CLIENT beside the chain, so they are audited: what we
 * told a client the schedule depends on is part of the record of what we
 * promised them.
 */
async function saveAssumptions(client, { serviceTypeId, assumptions = [], actor = {} }) {
  await assertServiceTypesOnLive(client);
  await client.query("BEGIN");
  try {
    const rows = await repo.replaceAssumptions(client, serviceTypeId, assumptions);
    await audit(client, {
      actorUserId: actor.user_id || null,
      action: "service_type.assumptions_saved",
      moduleKey: events.MODULE,
      entityRef: "service_type:" + serviceTypeId,
      after: { count: rows.length },
    });
    await client.query("COMMIT");
    return rows;
  } catch (err) { await client.query("ROLLBACK"); throw err; }
}

/**
 * Save only the bounded, client-safe tracking copy used by F14.
 * Operational cause notes, health and attribution are deliberately not accepted
 * here, so updating the public timeline cannot accidentally publish them.
 */
async function updatePublicDetails(client, { instanceId, details, actor = {} }) {
  const clean = (value) => {
    if (value === null) return null;
    const trimmed = String(value).trim();
    return trimmed || null;
  };
  const fields = {};
  for (const key of ["public_location", "public_stage_reference", "public_progress_note"]) {
    if (Object.prototype.hasOwnProperty.call(details, key)) fields[key] = clean(details[key]);
  }
  return atomically(client, async () => {
    const before = await openStage(client, instanceId);
    const row = await repo.updateInstance(client, instanceId, fields);
    await audit(client, {
      actorUserId: actor.user_id || null,
      action: "milestone.public_details_updated",
      moduleKey: events.MODULE,
      entityRef: "milestone:" + instanceId,
      before: {
        public_location: before.public_location || null,
        public_stage_reference: before.public_stage_reference || null,
        public_progress_note: before.public_progress_note || null,
      },
      after: {
        public_location: row.public_location || null,
        public_stage_reference: row.public_stage_reference || null,
        public_progress_note: row.public_progress_note || null,
      },
    });
    return row;
  });
}

/**
 * The one note of a stage (15921): the team's, unless whoever writes it says the
 * client may read it. Which it is, is which column holds it; the other is empty.
 */
async function saveNote(client, { instanceId, note, showToClient = false, actor = {} }) {
  const text = String(note || "").trim() || null;
  return atomically(client, async () => {
    const before = await openStage(client, instanceId);
    if (showToClient && !before.is_client_visible) {
      throw new AppError("STAGE_NOT_SHOWN", "The client does not see this stage, so its note cannot be shown to them.", 422, { show_to_client: ["not allowed"] });
    }
    const row = await repo.updateInstance(client, instanceId, {
      team_note: showToClient ? null : text,
      public_progress_note: showToClient ? text : null,
    });
    const said = (r) => ({ note: r.public_progress_note || r.team_note || null, shown_to_client: !!r.public_progress_note });
    await audit(client, {
      actorUserId: actor.user_id || null, action: events.NOTE_SAVED, moduleKey: events.MODULE,
      entityRef: "milestone_instance:" + instanceId, before: said(before), after: said(row),
    });
    return row;
  });
}

/** The shipped default chain for a service type — drift comparison + restore. */
const listSystemDefault = (client, serviceTypeId) => repo.systemDefaultStages(client, serviceTypeId);

/* ── The committed delivery date ────────────────────────────────────────── */

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * The ONE stage the client's promise is pinned to.
 *
 * A chain with exactly one SLA stage has an unambiguous committed date. Two
 * (WAREHOUSING and BUSINESS_REPRESENTATION carry two) means "the delivery date"
 * is not a single thing, and moving one while leaving the other would invent a
 * rule nobody agreed. Those chains are refused rather than guessed at.
 */
function soleLock(rows) {
  const locks = rows.filter((r) => r.is_target_lock);
  return locks.length === 1 ? locks[0] : null;
}

/** Why the date cannot be changed here, or null when it can. */
function commitmentBlock(rows, lock, fileStatus) {
  if (isTerminal(fileStatus)) return "FILE_CLOSED";
  if (!rows.length) return "NO_CHAIN";
  if (!lock) return rows.some((r) => r.is_target_lock) ? "SEVERAL_SLA_STAGES" : "NO_SLA_STAGE";
  if (lock.status === "DONE") return "DELIVERED";
  return null;
}

const BLOCK_MESSAGE = {
  FILE_CLOSED: "This file is closed, so its delivery date can no longer be changed.",
  NO_CHAIN: "This file has no milestones yet, so there is no committed date to change.",
  NO_SLA_STAGE: "This file's milestones have no delivery commitment to change.",
  SEVERAL_SLA_STAGES: "This file has more than one commitment stage, so its date cannot be changed from here.",
  DELIVERED: "The delivery stage is already complete, so its date can no longer be changed.",
};

/** The first date the client was given: before the oldest change, or that change's own. */
function firstPromise(history, lock) {
  const oldest = history.at(-1);
  return isoDate(oldest ? oldest.old_date || oldest.new_date : lock.baseline_due);
}

/**
 * Everything the Milestones screen's committed-date strip and its Change Date box
 * need, in one read: the date, whether it can be changed, who the client is and
 * who in the client can be written to, and the history.
 *
 * Returns null for a file that does not exist (the controller answers 404).
 */
async function commitment(client, { dossierId }) {
  const ctx = await repo.commitmentContext(client, dossierId);
  if (!ctx) return null;
  const rows = await repo.listByDossier(client, dossierId);
  const lock = soleLock(rows);
  const block = commitmentBlock(rows, lock, ctx.status);
  const [contacts, history] = await Promise.all([
    repo.clientContacts(client, ctx.client_id),
    repo.commitmentHistory(client, dossierId),
  ]);
  return {
    dossier_id: ctx.dossier_id,
    ref: ctx.ref,
    committed_date: lock ? isoDate(lock.planned_due) : isoDate(ctx.promised_delivery_date),
    forecast_date: lock ? isoDate(lock.forecast_due) : null,
    // Somebody gave the client this date; without that the app worked it out.
    is_promised: !!ctx.promised_delivery_date,
    original_date: lock && ctx.promised_delivery_date ? firstPromise(history, lock) : null,
    stage: lock
      ? {
        milestone_instance_id: lock.milestone_instance_id, code: lock.code,
        label_fr: lock.label, label_en: lock.label_en || null, status: lock.status,
      }
      : null,
    can_change: block === null,
    blocked_by: block,
    blocked_message: block ? BLOCK_MESSAGE[block] : null,
    opened_on: isoDate(ctx.created_at),
    client: ctx.client_id
      ? {
        client_id: ctx.client_id,
        name: ctx.client_name || null,
        language: ctx.client_language === "fr" ? "fr" : ctx.client_language === "en" ? "en" : null,
        contacts,
      }
      : null,
    history: history.map((h) => ({
      id: h.milestone_commitment_change_id,
      occurred_at: h.occurred_at,
      old_date: isoDate(h.old_date),
      new_date: isoDate(h.new_date),
      reason: h.reason || null,
      source: h.source,
      changed_by_name: h.changed_by_name || null,
    })),
  };
}

/**
 * Move the delivery commitment and re-forecast the chain behind it.
 *
 * The SLA stage's `planned_due` IS the commitment (`resolveTarget` and the
 * scheduler both take it over the file's own date once it is stamped), so moving
 * the commitment means moving that row, not only the file's field. That is why
 * editing the date on the file's form used to change nothing on the chain.
 *
 * `baseline_due` is deliberately untouched: it is the first promise, and the
 * history table keeps every date after it. `recalculate` then judges the
 * delivery stage against the NEW date (owner, 08/12/2026), so a file moved
 * later stops being "at risk" and one moved earlier can become so.
 *
 * Quiet when there is nothing to pin (no chain, not exactly one SLA stage, or the
 * stage is already DONE): the file's form saves its date whatever the chain looks
 * like, so this falls back to the ordinary re-forecast instead of failing a save
 * that was valid. `changeCommittedDate` is the strict caller.
 */
async function moveCommitment(client, { dossierId, date, reason = null, source = "FILE_FORM", first = false, actor = {} }) {
  const rows = await repo.listByDossier(client, dossierId);
  const lock = soleLock(rows);
  // Before the first promise there was only the app's own date, which nobody was given.
  const old = lock && !first ? isoDate(lock.planned_due) : null;
  if (!lock || lock.status === "DONE" || !ISO_DAY.test(String(date || "")) || old === date) {
    const r = await recalculate(client, { dossierId, trigger: "TARGET_CHANGED", actor });
    return { moved: false, changed: r.changed, meta: r.meta };
  }

  return atomically(client, async () => {
    await repo.updateInstance(client, lock.milestone_instance_id, { planned_due: date, due_date: date });
    const who = actor.user_id ? await resolveActorId(client, actor.user_id) : null;
    const name = actor.display_name || actor.email || null;
    await repo.insertCommitmentChange(client, {
      dossier_id: dossierId,
      milestone_instance_id: lock.milestone_instance_id,
      old_date: old,
      new_date: date,
      reason: reason ? String(reason).trim() : null,
      source,
      changed_by: who,
      changed_by_name: name,
    });
    // Every open stage takes its new day, before the delivery and after it: moved
    // from the 15th to the 3rd, it used to leave the empty return on the 19th.
    const r = await recalculate(client, { dossierId, trigger: "TARGET_CHANGED", replan: "DATE", actor });
    const entityRef = "dossier:" + dossierId;
    // The reason is in the audit row (a reviewer asks "why") and in the history
    // table, and in NEITHER the event nor anything a client can read.
    await emitEvent(client, {
      eventTypeKey: events.COMMITTED_DATE_CHANGED, moduleKey: events.MODULE,
      entityRef, actorUserId: actor.user_id || null,
      payload: { old_date: old, new_date: date, source },
    });
    await audit(client, {
      actorUserId: actor.user_id || null, action: events.COMMITTED_DATE_CHANGED,
      moduleKey: events.MODULE, entityRef,
      before: { committed_date: old }, after: { committed_date: date, reason: reason ? String(reason).trim() : null, source },
    });
    return { moved: true, old_date: old, new_date: date, changed: r.changed, meta: r.meta };
  });
}

/**
 * Change a file's committed delivery date from the Milestones screen (or Praxis
 * AI, after the person confirmed). Strict: it refuses, with a reason a person can
 * act on, whenever it cannot move the commitment.
 *
 * A reason is required, but for the first date: moving a promise made to a client
 * is a decision somebody may later ask about. There is no approval step (owner, 08/12/2026); the history
 * and the audit row are what answer for it.
 */
async function changeCommittedDate(client, { dossierId, date, reason, source = "MILESTONES", actor = {} }) {
  if (!ISO_DAY.test(String(date || "")) || Number.isNaN(Date.parse(`${date}T00:00:00Z`))) {
    throw new AppError("VALIDATION_ERROR", "Enter the new delivery date as a real date.", 422, { date: ["invalid"] });
  }
  const ctx = await repo.commitmentContext(client, dossierId);
  if (!ctx) throw new AppError("NOT_FOUND", "Operations file not found", 404);
  // The first date given to a client moves nothing, so there is no why to say.
  const first = !ctx.promised_delivery_date;
  const why = String(reason || "").trim();
  if (why.length < 3 && !first) {
    throw new AppError("REASON_REQUIRED", "Say why the delivery date is moving.", 422, { reason: ["required"] });
  }

  const rows = await repo.listByDossier(client, dossierId);
  const lock = soleLock(rows);
  const block = commitmentBlock(rows, lock, ctx.status);
  if (block) throw new AppError(block, BLOCK_MESSAGE[block], 422);

  if (!first && isoDate(lock.planned_due) === date) {
    throw new AppError("SAME_DATE", "That is already the committed delivery date.", 422, { date: ["unchanged"] });
  }
  if (date < isoDate(ctx.created_at)) {
    throw new AppError("DATE_BEFORE_OPENING", "The delivery date cannot be before the file was opened.", 422, { date: ["too early"] });
  }

  return atomically(client, async () => {
    await repo.setPromisedDate(client, dossierId, date);
    await moveCommitment(client, { dossierId, date, reason: why, source, first, actor });
    return commitment(client, { dossierId });
  });
}

/** The roles a company can tick to hear of late milestones (milestone.late). */
const alertRoles = (client) => repo.rolesWithPeople(client);

module.exports = {
  alertRoles,
  publishTemplate, activateTemplate, instantiate, dropUnstartedChain, applyToOpenFiles, advance, completeWithFile, addDocument, reopen, addStage, saveNote, moveStage, editStage, takeStageOff, putStageBack, takenOff, renameStage, recalculate, updatePublicDetails,
  commitment, changeCommittedDate, moveCommitment,
  getTemplate, listTemplates, listByDossier, chain, listDocuments, listAssumptions, listSystemDefault, saveAssumptions, attribution,
  resolveTarget, resolveCalendar, resolvePolicy,
  MIN_STAGES, MAX_STAGES,
};
