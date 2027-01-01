/**
 * Training sessions (MOD-18 / 0702) — scheduling, the live session, and the
 * compliance question a requirement exists to answer.
 *
 * ── THREE THINGS TO KNOW BEFORE CHANGING THIS FILE ─────────────────────────
 *
 * 1. `scheduled_on` IS DERIVED. It is the legacy date column from 0360 and four
 *    readers still select it. Nothing here reads it; `syncLegacyDate` writes it
 *    from `starts_at` on every path that sets one, so the two cannot drift while
 *    it is being retired.
 *
 * 2. ENDING A SESSION DOES NOT MARK ANYBODY ABSENT. `endSession` derives
 *    attendance from presence — from an actual join — and leaves every row it
 *    has no evidence for exactly as it found it. A facilitator who forgets to
 *    open the session must not thereby record twenty absences, and those rows
 *    feed 0701's appraisal scoring. `presenceAttendance` returns null for "no
 *    evidence"; this file treats null as "leave it alone", never as false.
 *
 * 3. A CERTIFICATE EXPIRY IS SUGGESTED, NOT IMPOSED. When a session satisfies a
 *    requirement with `valid_months`, the pass lapses that long after the day of
 *    the session (`rules.passExpiry`), and nobody has to type it. A certificate
 *    with a date of its own wins, because a ticket awarded by an external
 *    assessor carries whatever date that body put on it.
 *
 * 4. THE PEOPLE BOOKED ARE TOLD. `training.diary` keeps one calendar entry per
 *    session and rings the people on it when they are booked, moved, taken off
 *    or cancelled. It never throws, so it is always the last thing a write does.
 */
"use strict";
const { makeService } = require("../../../shared/crud/resource");
const { emitEvent, audit, resolveActorId } = require("../../../shared/events/emit");
const { AppError } = require("../../../utils/errors");
const repo = require("./training.repo");
const events = require("./training.events");
const rules = require("./training.rules");
const minutes = require("./training.minutes");
const diary = require("./training.diary");
const { tellNote } = require("../../../shared/notifications/notify-note");
const { guarded } = require("../../../shared/notifications/record-label");
const { timezoneOf } = require("../../dashboard/workspace/workspace.time");
const vault = require("../../vault/document_vault/document_vault.service");
const transcription = require("../../../services/ai/transcription.service");
const { parseDataUrl } = require("../../../utils/data-url");
const { logger } = require("../../../config/logger");
const { companyToday } = require("../../../services/documents/numbering.service");

const base = makeService({ repo, moduleKey: events.MODULE, entity: "training", events });
const ref = (id) => "training:" + id;

/** The legacy 0360 date column, kept in step with `starts_at`. See header (1). */
function syncLegacyDate(fields) {
  if (fields.starts_at === undefined) return fields;
  const d = fields.starts_at ? new Date(fields.starts_at) : null;
  return { ...fields, scheduled_on: d && !Number.isNaN(d.getTime()) ? d.toISOString().slice(0, 10) : null };
}

/** The scheduling fields a caller may set, validated as a set rather than one
 *  at a time — reachability depends on the mode, so they have to be checked
 *  together or an online session loses its link by being switched to in-person
 *  and back. */
function scheduleFields(patch, before = {}) {
  const merged = {
    mode: patch.mode !== undefined ? patch.mode : (before.mode || "IN_PERSON"),
    join_url: patch.join_url !== undefined ? patch.join_url : before.join_url,
    location: patch.location !== undefined ? patch.location : before.location,
  };
  return rules.assertReachable(merged);
}

async function create(client, { data = {}, actor = {} }) {
  const reachable = scheduleFields(data);
  rules.assertWindow(data);
  const fields = syncLegacyDate({
    title: data.title,
    description: data.description || null,
    starts_at: data.starts_at || null,
    ends_at: data.ends_at || null,
    facilitator: data.facilitator || null,
    facilitator_employee_id: data.facilitator_employee_id || null,
    training_requirement_id: data.training_requirement_id || null,
    capacity: data.capacity ?? null,
    status: data.status || "SCHEDULED",
    ...reachable,
  });
  const row = await repo.create(client, fields);
  await emitEvent(client, { eventTypeKey: events.CREATED, moduleKey: events.MODULE, entityRef: ref(row.training_id), actorUserId: actor.user_id || null });
  await audit(client, { actorUserId: actor.user_id || null, action: events.CREATED, moduleKey: events.MODULE, entityRef: ref(row.training_id), after: row });
  if (row.facilitator_employee_id) await diary.changed(client, { before: { ...row, facilitator_employee_id: null }, after: row, actor });
  return row;
}

/**
 * Patch a session. Overrides the generic update for two reasons: the legacy
 * date has to stay in step, and the status field is NOT patchable here — a
 * lifecycle move goes through `setStatus`, which is where the LIVE bookkeeping
 * lives. Letting PATCH set it would be a second, quieter route to the same
 * change that skips opening and closing the session.
 */
async function update(client, { id, patch = {}, actor = {} }) {
  const before = await repo.findById(client, id);
  if (!before) throw new AppError("NOT_FOUND", "Training not found", 404);
  const fields = {};
  for (const k of ["title", "description", "starts_at", "ends_at", "facilitator",
    "facilitator_employee_id", "training_requirement_id", "capacity"]) {
    if (patch[k] !== undefined) fields[k] = patch[k];
  }
  if (patch.mode !== undefined || patch.join_url !== undefined || patch.location !== undefined) {
    Object.assign(fields, scheduleFields(patch, before));
  }
  if (patch.status !== undefined && patch.status !== before.status) {
    return setStatus(client, { id, status: patch.status, actor });
  }
  // Against the SAVED times too: moving only the start past the old end is the
  // same mistake. A patch that touches neither time is not held up by them.
  if (fields.starts_at !== undefined || fields.ends_at !== undefined) rules.assertWindow({ ...before, ...fields });
  const row = await repo.update(client, id, syncLegacyDate(fields));
  await audit(client, { actorUserId: actor.user_id || null, action: events.UPDATED, moduleKey: events.MODULE, entityRef: ref(id), before, after: row });
  await diary.changed(client, { before, after: row, actor });
  return row;
}

/* ── The live session ───────────────────────────────────────────────────── */

/**
 * Move the lifecycle, and do the bookkeeping each move implies.
 *
 * SCHEDULED → LIVE stamps `opened_at`, which is what attendee presence is
 * measured against — not the published start, because a session that opened
 * forty minutes late would otherwise mark its whole roster as late.
 *
 * → DONE stamps `closed_at`, derives attendance from presence, and drafts the
 * minutes. The draft is best-effort: a session's record must not depend on a
 * model answering, so a failure there is logged and the close still succeeds.
 */
async function setStatus(client, { id, status, opened_at: openedAt = null, closed_at: closedAt = null, slug = null, actor = {} }) {
  const before = await repo.findById(client, id);
  if (!before) return null;
  rules.assertTransition(before.status, status);

  const fields = { status };
  if (status === "LIVE" && !before.opened_at) fields.opened_at = new Date().toISOString();
  if (status === "DONE") Object.assign(fields, rules.ranWindow({ training: before, opened_at: openedAt, closed_at: closedAt }));

  const row = await repo.update(client, id, fields);
  if (status === "DONE") {
    await settleAttendance(client, { training: row, actor });
    await draftMinutes(client, { training: row, slug, actor }).catch((err) =>
      logger.warn({ err, training_id: id }, "[training] minutes draft failed on close"));
  }
  await emitEvent(client, { eventTypeKey: events.STATUS_CHANGED, moduleKey: events.MODULE, entityRef: ref(id), actorUserId: actor.user_id || null });
  await audit(client, { actorUserId: actor.user_id || null, action: events.STATUS_CHANGED, moduleKey: events.MODULE, entityRef: ref(id), before, after: row });
  if (status === "CANCELLED") await diary.cancelled(client, { before, after: row, actor });
  return repo.get(client, id);
}

/**
 * Somebody joined. Idempotent on purpose: a flaky connection produces four of
 * these, and the FIRST join is the one that counts — overwriting it with the
 * latest would shorten everybody's recorded presence to the last reconnection.
 */
async function join(client, { trainingId, employeeId, actor = {} }) {
  const training = await repo.findById(client, trainingId);
  if (!training) throw new AppError("NOT_FOUND", "Training not found", 404);
  const state = rules.joinState(training, new Date());
  if (!state.can_join) {
    throw new AppError("TRAINING_NOT_JOINABLE", state.message, 422, { reason: state.reason });
  }
  let row = await repo.findAttendee(client, trainingId, employeeId);
  if (!row) {
    // Walking up to a session you were not booked on is normal, and refusing it
    // would mean the roster records fewer people than were in the room.
    // Capacity is checked here rather than at booking for the same reason.
    const booked = (await repo.presenceRows(client, trainingId)).length;
    const cap = rules.capacityState({ capacity: training.capacity, booked });
    if (cap.is_full) throw new AppError("TRAINING_FULL", `This session is full (${cap.capacity} places).`, 422);
    row = await repo.insertAttendee(client, { training_id: trainingId, employee_id: employeeId, joined_at: new Date().toISOString() });
  } else if (!row.joined_at || row.left_at) {
    // Back after leaving: the first join still counts, and the leave no longer
    // does, or a rejoin would be judged on the minutes before it.
    row = await repo.updateAttendee(client, row.training_attendance_id, {
      joined_at: row.joined_at || new Date().toISOString(), left_at: null,
    });
  }
  await audit(client, { actorUserId: actor.user_id || null, action: events.ATTENDEE_JOINED, moduleKey: events.MODULE, entityRef: ref(trainingId), after: row });
  return row;
}

/** Somebody left. The LAST leave wins, which is the mirror of the first join
 *  winning: between them they bracket the longest span the person was present
 *  for, which is the honest reading of a connection that dropped twice. */
async function leave(client, { trainingId, employeeId, actor = {} }) {
  const row = await repo.findAttendee(client, trainingId, employeeId);
  if (!row) throw new AppError("NOT_FOUND", "Not on this session's roster", 404);
  const updated = await repo.updateAttendee(client, row.training_attendance_id, { left_at: new Date().toISOString() });
  await audit(client, { actorUserId: actor.user_id || null, action: events.ATTENDEE_LEFT, moduleKey: events.MODULE, entityRef: ref(trainingId), after: updated });
  return updated;
}

/**
 * Turn presence into attendance, once, at close.
 *
 * Rows with no join evidence are LEFT ALONE — see header (2). This is the
 * single most important line in the file: `presenceAttendance` returns null for
 * them, and null must never become `attended = false`.
 */
async function settleAttendance(client, { training, actor = {} }) {
  const rows = await repo.presenceRows(client, training.training_id);
  const settled = [];
  for (const a of rows) {
    const verdict = rules.presenceAttendance({
      joined_at: a.joined_at, left_at: a.left_at,
      opened_at: training.opened_at, closed_at: training.closed_at,
    });
    if (!verdict) continue;                       // No evidence. Not absence.
    if (a.attendance_observed && a.attended === verdict.attended) continue;
    // A human who already ticked the box outranks the derivation — they were in
    // the room and the system was not.
    if (a.marked_by && !a.attendance_observed) continue;
    settled.push(await repo.updateAttendee(client, a.training_attendance_id, {
      attended: verdict.attended,
      attendance_observed: true,
      marked_at: new Date().toISOString(),
    }));
  }
  if (settled.length) {
    await audit(client, {
      actorUserId: actor.user_id || null, action: events.ATTENDANCE_SETTLED, moduleKey: events.MODULE,
      entityRef: ref(training.training_id), after: { settled: settled.length, of: rows.length },
    });
  }
  return settled;
}

/* ── Notes and minutes ──────────────────────────────────────────────────── */

async function addNote(client, { trainingId, body, isMinutes = false, actor = {} }) {
  const t = await repo.findById(client, trainingId);
  if (!t) throw new AppError("NOT_FOUND", "Training not found", 404);
  const note = await repo.insertNote(client, {
    training_id: trainingId,
    author_id: await resolveActorId(client, actor.user_id),
    body,
    is_minutes: isMinutes === true,
  });
  await audit(client, { actorUserId: actor.user_id || null, action: events.NOTE_ADDED, moduleKey: events.MODULE, entityRef: ref(trainingId), after: { note_id: note.training_note_id } });
  await tellNote(client, {
    moduleKey: events.MODULE, entityRef: ref(trainingId),
    title: t.title, text: body, actorId: actor.user_id || null,
    on: (await guarded(client, () => repo.peopleOn(client, trainingId))) || [],
    variant: isMinutes === true ? "MINUTES" : null,
  });
  return note;
}

/**
 * Accept one chunk of live dictation, transcribe it, and append the words to
 * the session's running transcript (10708).
 *
 * ── WHY CHUNKS, NOT ONE BIG UPLOAD ───────────────────────────────────────
 *
 * A meeting is long and this deployment's JSON body cap is 2 MB. The recorder
 * slices the stream every ~30 seconds and POSTs each slice, so a session that
 * runs ninety minutes is a series of small calls rather than one that cannot
 * fit through the door. Each chunk is transcribed on its own and the TEXT is
 * appended — the audio is not kept, because what the minutes drafter needs is
 * the words, and a tenant's object store is not a landfill for hours of room
 * noise.
 *
 * ── THE TRANSCRIPT IS A RECORD, NOT AN ANSWER ─────────────────────────────
 *
 * `transcript` accumulates verbatim. Nothing edits it here; `summarise` folds
 * it into the minutes as the model's ONLY source, exactly like the typed
 * notes. A chunk that transcribed to silence appends nothing rather than a
 * line of noise, but it is still an acknowledged write — the recorder's
 * progress bar is the upload count, not the word count.
 */
/** Transcribe one chunk. NO client — the caller checks the session exists
 *  first, then calls this while holding no pooled connection across a
 *  provider call that takes seconds (see `dictate` in the controller). */
async function dictateAudio(audioDataUrl) {
  const parsed = parseDataUrl(audioDataUrl);
  if (!parsed) throw new AppError("BAD_AUDIO", "Expected a base64 audio data URL", 400);
  if (!parsed.buffer.length)
    throw new AppError("EMPTY_AUDIO", "Nothing was recorded. Hold the mic a little longer", 422);

  let text = "";
  try {
    const out = await transcription.transcribe({ audio: parsed.buffer, mimeType: parsed.mimeType });
    text = String((out && out.text) || "").trim();
  } catch (err) {
    // Same contract as the vacancy intake's transcribe: the missing-key case
    // is named so the facilitator stops pressing the mic and asks an admin.
    throw new AppError(
      "TRANSCRIPTION_UNAVAILABLE",
      /not configured/i.test(err.message || "")
        ? "Voice capture isn't set up on this workspace. Ask your administrator to configure transcription."
        : "Couldn't transcribe that clip. Try again.",
      502,
    );
  }
  return { text };
}

/** The write half: append transcribed words to the running transcript. */
async function appendDictation(client, { trainingId, text = "", actor = {} }) {
  const row = await repo.appendTranscript(client, trainingId, text);
  await audit(client, {
    actorUserId: actor.user_id || null,
    action: events.DICTATION_APPENDED,
    moduleKey: events.MODULE,
    entityRef: ref(trainingId),
    after: { chars: String(text).length },
  });
  return row;
}

/**
 * Draft the minutes and file them.
 *
 * Filing happens EITHER WAY. If the model could not be reached, or there was
 * too little to summarise, the captured notes themselves are filed verbatim —
 * a session's record must not depend on a model answering, and the notes are
 * the thing anybody actually needs later. `ai_model` records which it was, so
 * nobody reads a raw-notes filing as a reviewed summary.
 */
async function draftMinutes(client, { training, slug, actor = {} }) {
  const notes = await repo.listNotes(client, training.training_id);
  // The live dictation (10708). Treated exactly like the typed notes: it is
  // source material for the model, never the model's output.
  const transcript = training.transcript || null;
  const source = minutes.sourceText({ notes, transcript });
  if (!source) return null;

  const drafted = await minutes.summarise(client, { session: training, notes, transcript });
  const body = drafted ? drafted.body_md : source;
  const model = drafted ? drafted.ai_model : "notes";

  const doc = await vault.createDocument(client, {
    entityRef: ref(training.training_id),
    docType: "TRAINING_MINUTES",
    dataUrl: "data:text/markdown;base64," + Buffer.from(body, "utf8").toString("base64"),
    fileContext: `Minutes: ${training.title || "training session"}`,
    originalName: `training-minutes-${String(training.training_id).slice(0, 8)}-${Date.now()}.md`,
    slug, actor,
  });
  const row = await repo.update(client, training.training_id, {
    ai_summary: body,
    ai_model: model,
    ai_summarised_at: new Date().toISOString(),
    minutes_vault_id: doc.doc_id,
  });
  await emitEvent(client, { eventTypeKey: events.MINUTES_FILED, moduleKey: events.MODULE, entityRef: ref(training.training_id), actorUserId: actor.user_id || null });
  await audit(client, { actorUserId: actor.user_id || null, action: events.MINUTES_FILED, moduleKey: events.MODULE, entityRef: ref(training.training_id), after: { minutes_vault_id: doc.doc_id, ai_model: model } });
  return row;
}

/** The same thing, on demand — a facilitator who wrote the notes up after the
 *  session ended should not have to reopen it to get minutes. */
async function summarise(client, { id, slug, actor = {} }) {
  const training = await repo.get(client, id);
  if (!training) throw new AppError("NOT_FOUND", "Training not found", 404);
  const row = await draftMinutes(client, { training, slug, actor });
  if (!row) throw new AppError("NOTHING_TO_SUMMARISE", "No notes or recording have been captured for this session yet.", 422);
  return repo.get(client, id);
}

/* ── Roster ─────────────────────────────────────────────────────────────── */

async function listAttendees(client, trainingId) {
  const [training, rows] = await Promise.all([repo.get(client, trainingId), repo.listAttendees(client, trainingId)]);
  return training ? withValidity(client, training, rows) : rows;
}

/** Each roster row with the date its pass lapses, worked out once here so the
 *  roster and the compliance card cannot disagree. */
async function withValidity(client, training, rows) {
  const attendedOn = rules.sessionDate(training, await timezoneOf(client));
  return rows.map((a) => ({
    ...a,
    valid_until: a.attended
      ? rules.passExpiry({ certificateExpiresOn: a.certificate_expires_on, attendedOn, validMonths: training.requirement_valid_months })
      : null,
  }));
}

async function addAttendee(client, { trainingId, data, actor = {} }) {
  const training = await repo.findById(client, trainingId);
  if (!training) return null;
  if (!data.employee_id) {
    // An attendance row with no employee attached is a row nobody can act on:
    // it counts towards capacity, appears on the roster as a blank line, and
    // can never satisfy a requirement. The validator refused everything except
    // this, which was the one field that mattered.
    throw new AppError("EMPLOYEE_REQUIRED", "An attendee needs an employee", 422);
  }
  const existing = await repo.findAttendee(client, trainingId, data.employee_id);
  if (existing) return existing;                  // Idempotent — Add pressed twice.

  const booked = (await repo.presenceRows(client, trainingId)).length;
  const cap = rules.capacityState({ capacity: training.capacity, booked });
  if (cap.is_full) throw new AppError("TRAINING_FULL", `This session is full (${cap.capacity} places).`, 422);

  const row = await repo.insertAttendee(client, { ...data, training_id: trainingId });
  await emitEvent(client, { eventTypeKey: events.ATTENDEE_ADDED, moduleKey: events.MODULE, entityRef: ref(trainingId), actorUserId: actor.user_id || null });
  await audit(client, { actorUserId: actor.user_id || null, action: events.ATTENDEE_ADDED, moduleKey: events.MODULE, entityRef: ref(trainingId), after: row });
  await diary.booked(client, { training, employeeId: data.employee_id, actor });
  return row;
}

/**
 * Take somebody off a session they were booked on by mistake.
 *
 * Only a booking that is still just a booking: once the session is over, or
 * the person is marked attended, the row is evidence (a pass a compliance
 * answer rests on, a certificate) and removing it would rewrite history.
 * Untick "attended" first if the tick itself was the mistake; that is audited.
 */
async function removeAttendee(client, { trainingId, attendeeId, actor = {} }) {
  const before = await repo.getAttendee(client, attendeeId);
  if (!before || before.training_id !== trainingId) return null;
  const training = await repo.get(client, trainingId);
  if (training && (training.status === "DONE" || training.status === "CANCELLED")) {
    throw new AppError("TRAINING_CLOSED", "This session is over, so its roster is a record and cannot be changed.", 409);
  }
  if (before.attended) {
    throw new AppError("ATTENDEE_ATTENDED", "This person is marked attended. Untick attended first if that was the mistake.", 409);
  }
  const row = await repo.deleteAttendee(client, attendeeId);
  await emitEvent(client, { eventTypeKey: events.ATTENDEE_REMOVED, moduleKey: events.MODULE, entityRef: ref(trainingId), actorUserId: actor.user_id || null });
  await audit(client, { actorUserId: actor.user_id || null, action: events.ATTENDEE_REMOVED, moduleKey: events.MODULE, entityRef: ref(trainingId), before });
  await diary.unbooked(client, { training, employeeId: before.employee_id, actor });
  return row;
}

/**
 * Update one roster row. Ticking `attended` by hand stamps who did it, and
 * clears `attendance_observed` — a human decision is no longer a derivation,
 * and `settleAttendance` must not quietly overturn it later.
 *
 * Issuing a certificate fills the expiry from the requirement's `valid_months`
 * unless the caller supplied one. See header (3).
 */
async function updateAttendee(client, { trainingId, attendeeId, patch = {}, actor = {} }) {
  const before = await repo.getAttendee(client, attendeeId);
  if (!before || before.training_id !== trainingId) return null;
  const training = await repo.get(client, trainingId);
  const fields = { ...patch };

  if (patch.attended !== undefined && patch.attended !== before.attended) {
    // A pass counts from the day of the session, so it cannot be given before it.
    if (patch.attended && training && training.status === "SCHEDULED" && training.starts_at && new Date(training.starts_at).getTime() > Date.now()) {
      throw new AppError("TRAINING_NOT_STARTED", "This session has not started yet, so nobody can be marked as attended.", 409);
    }
    fields.attendance_observed = false;
    fields.marked_at = new Date().toISOString();
    fields.marked_by = await resolveActorId(client, actor.user_id);
  }

  const gainsCertificate = patch.certificate_vault_id && !before.certificate_vault_id;
  if (gainsCertificate && patch.certificate_issued_on === undefined && !before.certificate_issued_on) {
    // From the day of the session, like every other pass (HIR-07).
    fields.certificate_issued_on = rules.sessionDate(training || {}, await timezoneOf(client)) || (await companyToday(client));
  }
  const issuedOn = fields.certificate_issued_on || patch.certificate_issued_on || before.certificate_issued_on;
  // Only when the certificate or its date is what changed: an expiry somebody
  // typed must survive the next tick of "attended".
  const redated = gainsCertificate || patch.certificate_issued_on !== undefined;
  if (redated && patch.certificate_expires_on === undefined && issuedOn && training && training.requirement_valid_months) {
    const expiry = rules.certificateExpiry(issuedOn, training.requirement_valid_months);
    if (expiry && expiry !== before.certificate_expires_on) fields.certificate_expires_on = expiry;
  }

  const row = await repo.updateAttendee(client, attendeeId, fields);
  await emitEvent(client, { eventTypeKey: events.ATTENDEE_UPDATED, moduleKey: events.MODULE, entityRef: ref(trainingId), actorUserId: actor.user_id || null });
  await audit(client, { actorUserId: actor.user_id || null, action: events.ATTENDEE_UPDATED, moduleKey: events.MODULE, entityRef: ref(trainingId), before, after: row });
  return row;
}

/* ── Requirements and compliance ────────────────────────────────────────── */

const listRequirements = (client, q = {}) =>
  repo.listRequirements(client, { includeInactive: q.include_inactive === true || q.include_inactive === "true" });

async function createRequirement(client, { data = {}, actor = {} }) {
  const row = await repo.insertRequirement(client, {
    title: data.title,
    description: data.description || null,
    department: data.department || null,
    job_title: data.job_title || null,
    valid_months: data.valid_months ?? null,
    warn_days: data.warn_days ?? 30,
    is_mandatory: data.is_mandatory !== false,
    is_active: data.is_active !== false,
  });
  await audit(client, { actorUserId: actor.user_id || null, action: events.REQUIREMENT_CHANGED, moduleKey: events.MODULE, entityRef: "training_requirement:" + row.training_requirement_id, after: row });
  return row;
}

async function updateRequirement(client, { id, patch = {}, actor = {} }) {
  const before = await repo.getRequirement(client, id);
  if (!before) throw new AppError("NOT_FOUND", "Requirement not found", 404);
  const fields = {};
  for (const k of ["title", "description", "department", "job_title", "valid_months", "warn_days", "is_mandatory", "is_active"]) {
    if (patch[k] !== undefined) fields[k] = patch[k];
  }
  const row = await repo.updateRequirement(client, id, fields);
  await audit(client, { actorUserId: actor.user_id || null, action: events.REQUIREMENT_CHANGED, moduleKey: events.MODULE, entityRef: "training_requirement:" + id, before, after: row });
  return row;
}

/**
 * Who holds this qualification, who is about to lose it, and who never had it.
 *
 * The employee list comes back unfiltered from SQL and is narrowed HERE by
 * `requirementApplies`, so the matching rule exists once and the screen can
 * apply the identical one when previewing a requirement before it is saved.
 */
async function compliance(client, requirementId, { today = null } = {}) {
  const requirement = await repo.getRequirement(client, requirementId);
  if (!requirement) throw new AppError("NOT_FOUND", "Requirement not found", 404);
  const on = today || (await companyToday(client));
  const rows = await repo.complianceRows(client, requirementId, { timeZone: await timezoneOf(client) });
  const people = rows
    .filter((r) => rules.requirementApplies(requirement, r))
    .map((r) => ({
      employee_id: r.employee_id,
      full_name: r.full_name,
      department: r.department,
      job_title: r.job_title,
      attended_on: r.attended_on,
      training_id: r.training_id,
      training_title: r.training_title,
      certificate_vault_id: r.certificate_vault_id,
      ...rules.complianceStatus({
        expiresOn: rules.passExpiry({
          certificateExpiresOn: r.certificate_expires_on, attendedOn: r.attended_on, validMonths: requirement.valid_months,
        }),
        attendedOn: r.attended_on,
        warnDays: requirement.warn_days,
        today: on,
      }),
    }));
  const tally = people.reduce((a, p) => ({ ...a, [p.status]: (a[p.status] || 0) + 1 }), {});
  return {
    requirement,
    covered: people.length,
    // Named counts rather than a percentage: "4 expired" is actionable and
    // "87% compliant" is a number somebody puts in a slide.
    counts: { CURRENT: 0, EXPIRING: 0, EXPIRED: 0, NEVER: 0, ...tally },
    people,
  };
}

const expiringCertificates = async (client, q = {}) =>
  repo.expiringCertificates(client, { days: q.days ?? 60, timeZone: await timezoneOf(client) });

/**
 * My Trainings: the sessions the caller is or was booked on, and how long each
 * pass lasts. Open to anybody about themselves, like the rest of My HR. The
 * join link is there while it is some use.
 */
async function mine(client, employeeId) {
  const timeZone = await timezoneOf(client);
  const today = await companyToday(client);
  const rows = await repo.mine(client, employeeId);
  return rows.map((t) => {
    const attendedOn = rules.sessionDate(t, timeZone);
    const upcoming = diary.isAhead(t);
    const expiresOn = t.attended
      ? rules.passExpiry({ certificateExpiresOn: t.certificate_expires_on, attendedOn, validMonths: t.requirement_valid_months })
      : null;
    return {
      training_attendance_id: t.training_attendance_id,
      training_id: t.training_id,
      title: t.title,
      description: t.description,
      requirement_title: t.requirement_title,
      facilitator_name: t.facilitator_name,
      status: t.status,
      mode: t.mode,
      location: t.location,
      join_url: upcoming ? t.join_url : null,
      starts_at: t.starts_at,
      ends_at: t.ends_at,
      session_on: attendedOn,
      attended: t.attended === true,
      is_upcoming: upcoming,
      valid_until: expiresOn,
      validity: t.attended
        ? rules.complianceStatus({ expiresOn, attendedOn, warnDays: t.requirement_warn_days ?? 30, today }).status
        : null,
    };
  });
}

/** One session, with the derived state a screen would otherwise recompute —
 *  and recompute differently. */
async function get(client, id) {
  const row = await repo.get(client, id);
  if (!row) return null;
  const [listed, notes] = await Promise.all([repo.listAttendees(client, id), repo.listNotes(client, id)]);
  const attendees = await withValidity(client, row, listed);
  return {
    ...row,
    attendees,
    notes,
    planned_minutes: rules.plannedMinutes(row),
    actual_minutes: rules.actualMinutes(row),
    join_state: rules.joinState(row, new Date()),
    capacity_state: rules.capacityState({ capacity: row.capacity, booked: attendees.length }),
  };
}

module.exports = {
  ...base,
  create, update, get, setStatus,
  join, leave, settleAttendance,
  addNote, dictateAudio, appendDictation, summarise,
  listAttendees, addAttendee, updateAttendee, removeAttendee,
  listRequirements, createRequirement, updateRequirement, compliance, expiringCertificates, mine,
};
