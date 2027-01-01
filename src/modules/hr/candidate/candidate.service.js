/**
 * The candidate page (owner request, 1 Dec 2026).
 *
 * Everything known about one applicant, on one page that replaces the 512px
 * applicant drawer: the CV beside the profile, the AI's reading and the
 * interviewers' verdicts kept apart, team notes that can @mention a colleague,
 * interviews booked into the panel's calendars, documents beyond the CV, a
 * checklist link the candidate uses to send the missing ones, follow-up
 * reminders, and one timeline of all of it.
 *
 * ── WHAT THIS MODULE DOES NOT OWN ───────────────────────────────────────────
 *
 *   * The applicant row and its pipeline stages: vacancy.service. A stage move
 *     made here calls the SAME function the board does, so hiring from either
 *     screen provisions the employee and raises onboarding exactly once.
 *   * Sending mail: the mail module. A template is filled in here and opened
 *     in the ordinary composer, where the recruiter picks the mailbox and
 *     presses Send. Nothing here can send an email nobody read.
 *   * Calendars and reminders: the workspace module. An interview is a
 *     calendar_event with the panel as participants; a follow-up is a personal
 *     task with a reminder. Both then appear, and remind, where people already
 *     look.
 */
"use strict";

const crypto = require("crypto");
/* `sanitize-html` is required lazily, as mail/compose.js does: it pulls in an
 * ESM-only htmlparser2 the CommonJS test runner cannot load, and a top-level
 * require would make this module (and the careers router that mounts its
 * public half) unloadable in every unit test. */
const sanitizeHtml = (html, opts) => require("sanitize-html")(html, opts);
const { AppError } = require("../../../utils/errors");
const { emitEvent, audit } = require("../../../shared/events/emit");
const { logger } = require("../../../config/logger");
const repo = require("./candidate.repo");
const activity = require("./candidate.activity");
const templates = require("./candidate.templates");
const preview = require("./candidate.preview");
const vacancyService = require("../vacancy/vacancy.service");
const vacancyRepo = require("../vacancy/vacancy.repo");
const vault = require("../../vault/document_vault/document_vault.service");
const linked = require("../../dashboard/workspace/linked-events");
const { tellNote } = require("../../../shared/notifications/notify-note");
const { guarded } = require("../../../shared/notifications/record-label");
const { outsideLanguage } = require("../../../shared/notifications/mail/outside-language");
const ownTitles = require("../../dashboard/workspace/own-titles");
const careersLink = require("../careers/careers.link");
const paperLanguage = require("../../../services/documents/paper-language");
const { contentTypeForPath } = require("../../vault/document_vault/document_vault.mime");

const MODULE = "MOD-11";
const EVENTS = {
  NOTE_ADDED: "candidate.note_added",
  ACCESS_GRANTED: "candidate.access_granted",
  ACCESS_REVOKED: "candidate.access_revoked",
  INTERVIEW_SCHEDULED: "candidate.interview_scheduled",
  INTERVIEW_UPDATED: "candidate.interview_updated",
  FEEDBACK_SAVED: "candidate.feedback_saved",
  DOCUMENT_ADDED: "candidate.document_added",
  DOCUMENT_REMOVED: "candidate.document_removed",
  DOCUMENTS_REQUESTED: "candidate.documents_requested",
  DOCUMENT_RECEIVED: "candidate.document_received",
  TEMPLATE_CHANGED: "candidate.template_changed",
  DETAILS_CHANGED: "candidate.details_changed",
};
const ref = (id) => `applicant:${id}`;

/** How long a mention opens a candidate to someone with no recruitment grant. */
const GRANT_DAYS = 14;
/** A request link outlives its due date by a week, then stops working. */
const REQUEST_GRACE_DAYS = 7;
const REQUEST_DEFAULT_DAYS = 14;
/** The same caps the CV has, for the same reasons (careers.service). */
const DOC_MAX_BYTES = 8 * 1024 * 1024;
const DOC_TYPES = [
  "application/pdf", "image/png", "image/jpeg", "image/webp",
  preview.DOCX, preview.DOC,
];

/** Stages a bulk move may set. HIRED is deliberately absent: hiring
 *  provisions an employee and raises onboarding, and that is a decision made
 *  about one named person with a start date, not a checkbox column. */
const BULK_STAGES = ["APPLIED", "SHORTLISTED", "INTERVIEWED", "REJECTED", "TALENT_POOL"];

const nameOf = activity.nameOf;

/**
 * Who did it, for a 14760 column. These are PLAIN uuids, deliberately without
 * a foreign key to app_user (see the migration header): identity lives in the
 * LIVE schema and these rows may be written into SANDBOX under TEST. So the
 * raw id is kept as written, which `resolveActorId` would null out in TEST,
 * and there is no FK for it to violate.
 */
const actorId = (actor) => (actor && actor.user_id) || null;

/* ── Rich text ──────────────────────────────────────────────────────────── */

/**
 * Notes and interview remarks arrive as HTML from the rich editor. Only the
 * structure the editor can produce survives: no attributes but a link's href,
 * and a mention chip's two data attributes so it still renders as a chip.
 */
const RICH = {
  allowedTags: ["p", "br", "strong", "b", "em", "i", "u", "s", "ul", "ol", "li", "a", "blockquote", "h3", "h4", "code", "span"],
  allowedAttributes: { a: ["href", "target", "rel"], span: ["data-type", "data-id", "data-label", "class"] },
  allowedClasses: { span: ["mention"] },
  allowedSchemes: ["http", "https", "mailto", "tel"],
  transformTags: {
    a: (tagName, attribs) => ({ tagName, attribs: { ...attribs, target: "_blank", rel: "noopener noreferrer" } }),
  },
};
const clean = (html) => sanitizeHtml(String(html || ""), RICH);
const textOf = (html) =>
  sanitizeHtml(String(html || "").replace(/<\/(p|li|h3|h4|blockquote)>/gi, "\n").replace(/<br\s*\/?>/gi, "\n"), {
    allowedTags: [], allowedAttributes: {},
  })
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
const excerpt = (text, n = 140) => (text.length > n ? `${text.slice(0, n - 1).trimEnd()}…` : text);

/* ── Reading ────────────────────────────────────────────────────────────── */

/**
 * May this caller see this candidate under their scope? A user confined to a
 * branch sees the candidates of that branch's roles (the same rule the vacancy
 * list applies), plus open applications with no role. Someone holding a view
 * grant for THIS candidate is past the question: the grant names the person.
 */
function inScope(row, { scopeIds = null, viaGrant = false } = {}) {
  if (viaGrant) return true;
  if (!Array.isArray(scopeIds) || !scopeIds.length) return true;
  if (!row.vacancy_id || !row.vacancy_scope_id) return true;
  return scopeIds.includes(row.vacancy_scope_id);
}

async function list(client, { query = {}, scopeIds = null } = {}) {
  return repo.list(client, {
    vacancyId: query.vacancy_id || null,
    status: query.status || null,
    q: query.q || null,
    scopeIds,
    limit: query.limit,
  });
}

/** One page of the list, in the chosen order, with the true count. */
async function listPage(client, { query = {}, scopeIds = null } = {}) {
  return repo.listPage(client, {
    vacancyId: query.vacancy_id || null,
    status: query.status || null,
    q: query.q || null,
    sort: query.sort,
    scopeIds,
    limit: query.limit,
    offset: query.offset,
  });
}

/** `{ APPLIED: 4, SCREENING: 2, ... }` for the role in view. */
async function stageCounts(client, { query = {}, scopeIds = null } = {}) {
  const rows = await repo.stageCounts(client, { vacancyId: query.vacancy_id || null, scopeIds });
  return Object.fromEntries(rows.map((r) => [r.status, r.n]));
}

async function get(client, { id, scopeIds = null, viaGrant = false }) {
  const row = await repo.get(client, id);
  if (!row || !inScope(row, { scopeIds, viaGrant })) return null;
  const others = await repo.others(client, row);
  return { ...row, other_applications_list: others, access: viaGrant ? "grant" : "module" };
}

/** Load or 404, for every child route. */
async function must(client, id, opts = {}) {
  const row = await repo.get(client, id);
  if (!row || !inScope(row, opts)) throw new AppError("NOT_FOUND", "Candidate not found", 404);
  return row;
}

/** The CV's bytes, under the recruitment grant (see vacancy.applicantCv). */
async function cvBytes(client, { id, ...opts }) {
  const row = await must(client, id, opts);
  if (!row.cv_vault_id) return null;
  return vault.fetchBytes(client, row.cv_vault_id);
}

/** A Word CV as sanitised HTML; null for a type the browser shows itself. */
async function cvPreview(client, { id, ...opts }) {
  const found = await cvBytes(client, { id, ...opts });
  if (!found) return null;
  const contentType = guessType(found.doc);
  const out = await preview.previewOf(found.buffer, contentType);
  return { content_type: contentType, ...(out || { kind: "native" }) };
}

/**
 * The type a stored file is, from its storage key's extension: the vault chose
 * that extension from the SNIFFED type, so it is the one fact about the file
 * that a stranger could not have lied about. `.doc` is not in the vault's own
 * serving map (it never renders one in place), so it is named here.
 */
function guessType(doc) {
  const p = String((doc && (doc.storage_path || doc.original_name)) || "").toLowerCase();
  if (p.endsWith(".doc")) return preview.DOC;
  return contentTypeForPath(p);
}

/* ── Stage moves ────────────────────────────────────────────────────────── */

async function setStatus(client, { id, status, startsOn = null, entityId = null, jobTitle = null, employmentType = null, actor, scopeIds = null }) {
  const row = await must(client, id, { scopeIds });
  return vacancyService.setApplicantStatus(client, {
    vacancyId: row.vacancy_id, applicantId: id, status, startsOn, entityId, jobTitle, employmentType, actor,
  });
}

/**
 * REC-03 (Smart LS review, 16/12/2026): an interview moves the candidate to
 * Interviewed on its own. Booking one, marking one held, or a panelist's
 * verdict on one all count; a cancelled interview does not.
 *
 * Only forwards. The board's order is Applied, Shortlisted, Interviewed,
 * Hired, so Applied and Shortlisted move up; Interviewed and Hired already
 * stand at or past it, and Rejected is a decision somebody made that an
 * interview must not undo. A Talent Pool candidate moves only when they are
 * attached to a vacancy (an open application has no board to stand on).
 *
 * Shortlisted is NOT stamped on the way: nobody shortlisted them, and a
 * timeline line saying so would be invented. One move, one audit row, one
 * timeline line that says why ("Moved from Applied to Interviewed: interview
 * booked"). Migration 15500 applies the same rule to the interviews recorded
 * before this shipped.
 */
const MOVES_TO_INTERVIEWED = new Set(["APPLIED", "SHORTLISTED", "TALENT_POOL"]);

function movesToInterviewed(applicant) {
  if (!applicant || !MOVES_TO_INTERVIEWED.has(applicant.status)) return false;
  return applicant.status !== "TALENT_POOL" || Boolean(applicant.vacancy_id);
}

async function reachInterviewed(client, applicant, { actor = {}, reason }) {
  if (!movesToInterviewed(applicant)) return null;
  return vacancyService.setApplicantStatus(client, {
    vacancyId: applicant.vacancy_id, applicantId: applicant.applicant_id, status: "INTERVIEWED", actor, reason,
  });
}

/**
 * Several candidates to one stage. Each move goes through the same function as
 * a single one, so the audit trail and the timeline read the same either way.
 * A failure is counted, not thrown: one candidate somebody else just moved
 * must not abandon the other nineteen.
 *
 * Somebody already hired is left where they are and counted apart: they have an
 * employee record, and leaving Hired is a question the candidate page asks one
 * person at a time (HIR-03).
 */
async function bulkStatus(client, { ids, status, actor, scopeIds = null }) {
  if (!BULK_STAGES.includes(status)) {
    throw new AppError("VALIDATION_ERROR", "Hire one candidate at a time, from their page, so the start date is set.", 422);
  }
  let moved = 0;
  let hired = 0;
  const failed = [];
  for (const id of [...new Set(ids)]) {
    try {
      const row = await repo.get(client, id);
      if (!row || !inScope(row, { scopeIds })) { failed.push(id); continue; }
      if (row.status === status) { moved += 1; continue; }
      if (row.status === "HIRED") { hired += 1; failed.push(id); continue; }
      await vacancyService.setApplicantStatus(client, { vacancyId: row.vacancy_id, applicantId: id, status, actor });
      moved += 1;
    } catch (err) {
      logger.warn({ err, applicantId: id }, "[candidate] bulk stage move failed for one candidate; continuing");
      failed.push(id);
    }
  }
  return { moved, hired, failed };
}

/* ── Notes, mentions and the fourteen-day view ──────────────────────────── */

const listNotes = (client, { id }) => repo.listNotes(client, id);

/**
 * Save a note, tell the recruitment team, and reach everybody it names.
 *
 * `mentions` arrives ALREADY RESOLVED by the controller against the identity
 * schema: `[{ user_id, full_name, has_access }]`. Someone without a recruitment
 * grant gets a fourteen-day, read-only view of THIS candidate (the owner chose
 * both "mention people with access" and "mention anyone and grant a view"), and
 * every grant is its own audited row.
 */
async function addNote(client, { id, bodyHtml, pinned = false, mentions = [], actor = {}, scopeIds = null }) {
  const applicant = await must(client, id, { scopeIds });
  const html = clean(bodyHtml);
  const text = textOf(html);
  if (!text) throw new AppError("VALIDATION_ERROR", "A note needs some text", 422);
  const note = await repo.insertNote(client, {
    applicant_id: id,
    body_html: html,
    body_text: text.slice(0, 20000),
    pinned: Boolean(pinned),
    mentions: mentions.map((m) => m.user_id),
    author_user_id: actor.user_id || null,
    author_name: nameOf(actor),
  });
  await activity.log(client, id, {
    kind: "note", summary: `Note: ${excerpt(text, 120)}`, detail: { note_id: note.candidate_note_id }, actor,
  });
  await audit(client, {
    actorUserId: actor.user_id || null, action: EVENTS.NOTE_ADDED, moduleKey: MODULE, entityRef: ref(id),
    after: { note_id: note.candidate_note_id, mentions: note.mentions },
  });

  const reached = [];
  for (const m of mentions) {
    if (!m || !m.user_id || m.user_id === actor.user_id) continue;
    let grant = null;
    if (!m.has_access) grant = await grantView(client, { id, userId: m.user_id, actor, noteId: note.candidate_note_id });
    reached.push({ user_id: m.user_id, full_name: m.full_name || null, granted_until: grant ? grant.expires_at : null });
  }
  if (reached.length) {
    await activity.log(client, id, {
      kind: "mention",
      summary: `Mentioned ${reached.map((r) => r.full_name || "a colleague").join(", ")}`,
      detail: { note_id: note.candidate_note_id, users: reached },
      actor,
    });
  }
  const { told } = await tellTeam(client, { applicant, text, actor, named: reached.map((r) => r.user_id) });
  return { ...note, reached, told: told.length };
}

/**
 * A note, or somebody's verdict on an interview, reaches everybody who can work
 * on recruitment (the same people told of a new application; owner, 25/12/2026),
 * and the panel. A candidate has no owner in Praxis, so anything narrower could
 * leave a first note with nobody to read it. Those let into this one candidate
 * for fourteen days hear of it while they can still open it.
 */
async function tellTeam(client, { applicant, text = null, actor = {}, named = [], variant = null }) {
  const id = applicant.applicant_id;
  return tellNote(client, {
    moduleKey: MODULE, entityRef: ref(id), url: `/hr/candidates/${id}`,
    title: applicant.full_name, text, variant, named,
    actorId: actor.user_id || null, actorName: nameOf(actor),
    everyone: true,
    on: (await guarded(client, () => repo.peopleOn(client, id))) || [],
    admitted: (await guarded(client, () => repo.admitted(client, id))) || [],
  });
}

/** Edit, pin or unpin. Only the author may change the words; anyone who can
 *  edit the candidate may pin, because pinning is curation of the page. */
async function updateNote(client, { id, noteId, patch, actor = {}, scopeIds = null }) {
  await must(client, id, { scopeIds });
  const before = await repo.getNote(client, id, noteId);
  if (!before) throw new AppError("NOT_FOUND", "Note not found", 404);
  const out = {};
  if (patch.body_html !== undefined) {
    if (before.author_user_id && before.author_user_id !== actor.user_id) {
      throw new AppError("NOT_AUTHOR", "Only the person who wrote a note can edit it.", 403);
    }
    const html = clean(patch.body_html);
    const text = textOf(html);
    if (!text) throw new AppError("VALIDATION_ERROR", "A note needs some text", 422);
    out.body_html = html;
    out.body_text = text.slice(0, 20000);
  }
  if (patch.pinned !== undefined) out.pinned = Boolean(patch.pinned);
  return repo.updateNote(client, noteId, out);
}

async function deleteNote(client, { id, noteId, actor = {}, scopeIds = null }) {
  await must(client, id, { scopeIds });
  const before = await repo.getNote(client, id, noteId);
  if (!before) throw new AppError("NOT_FOUND", "Note not found", 404);
  if (before.author_user_id && before.author_user_id !== actor.user_id && actor.is_ceo !== true) {
    throw new AppError("NOT_AUTHOR", "Only the person who wrote a note can delete it.", 403);
  }
  await repo.deleteNote(client, id, noteId);
  await audit(client, {
    actorUserId: actor.user_id || null, action: "candidate.note_deleted", moduleKey: MODULE, entityRef: ref(id),
    before: { note_id: noteId, author: before.author_name, text: before.body_text.slice(0, 500) },
  });
  return { deleted: true };
}

/**
 * Open one candidate to one person for fourteen days. Extends a live grant
 * rather than stacking a second, so "until when?" has one answer.
 */
async function grantView(client, { id, userId, actor = {}, noteId = null }) {
  const expires = new Date(Date.now() + GRANT_DAYS * 24 * 60 * 60 * 1000);
  const live = await repo.liveGrant(client, id, userId);
  const row = live
    ? await repo.extendGrant(client, live.candidate_view_grant_id, expires)
    : await repo.insertGrant(client, {
        applicant_id: id,
        user_id: userId,
        granted_by: actorId(actor),
        granted_by_name: nameOf(actor),
        reason_note_id: noteId,
        expires_at: expires,
      });
  await emitEvent(client, { eventTypeKey: EVENTS.ACCESS_GRANTED, moduleKey: MODULE, entityRef: ref(id), actorUserId: actor.user_id || null, payload: { user_id: userId, expires_at: row.expires_at } });
  await audit(client, {
    actorUserId: actor.user_id || null, action: EVENTS.ACCESS_GRANTED, moduleKey: MODULE, entityRef: ref(id),
    after: { user_id: userId, expires_at: row.expires_at, via_note: noteId }, isSensitive: true,
  });
  return row;
}

const listGrants = (client, { id }) => repo.listGrants(client, id);

async function revokeGrant(client, { id, grantId, actor = {}, scopeIds = null }) {
  await must(client, id, { scopeIds });
  const row = await repo.revokeGrant(client, id, grantId);
  if (!row) throw new AppError("NOT_FOUND", "That access has already ended", 404);
  await audit(client, {
    actorUserId: actor.user_id || null, action: EVENTS.ACCESS_REVOKED, moduleKey: MODULE, entityRef: ref(id),
    before: { user_id: row.user_id, expires_at: row.expires_at }, isSensitive: true,
  });
  return row;
}

/* ── How to reach them ──────────────────────────────────────────────────── */

const DETAILS = ["full_name", "email", "phone", "address"];

/**
 * Correct a candidate's name or contact details (HIR-20).
 *
 * Somebody put forward from the hand-kept bench arrived with a name and
 * nothing else, and the page asked for their email while offering nowhere to
 * type it. What they sent themselves (the CV, the covering note, the answers)
 * is not here: that is what they said, and nobody edits it.
 */
async function updateDetails(client, { id, patch, actor = {}, scopeIds = null }) {
  const before = await must(client, id, { scopeIds });
  const out = {};
  for (const k of DETAILS) if (patch[k] !== undefined) out[k] = patch[k] || null;
  if (out.full_name === null) throw new AppError("VALIDATION_ERROR", "A candidate needs a name", 422, { full_name: ["required"] });
  if (out.email && before.vacancy_id) {
    const twin = await vacancyRepo.applicantOnVacancy(client, before.vacancy_id, { email: out.email });
    if (twin && twin.applicant_id !== id) {
      throw new AppError("ALREADY_ON_VACANCY", `${twin.full_name} is already on this role with that email address.`, 409, { email: ["Already on this role"] });
    }
  }
  const changed = Object.keys(out).filter((k) => (before[k] || null) !== out[k]);
  if (!changed.length) return get(client, id, { scopeIds });
  await vacancyRepo.updateApplicant(client, id, Object.fromEntries(changed.map((k) => [k, out[k]])));
  await activity.log(client, id, { kind: "details", summary: "Contact details changed", detail: { fields: changed }, actor });
  await audit(client, {
    actorUserId: actor.user_id || null, action: EVENTS.DETAILS_CHANGED, moduleKey: MODULE, entityRef: ref(id),
    before: Object.fromEntries(changed.map((k) => [k, before[k] ?? null])),
    after: Object.fromEntries(changed.map((k) => [k, out[k]])),
  });
  return get(client, id, { scopeIds });
}

/* ── Interviews ─────────────────────────────────────────────────────────── */

async function listInterviews(client, { id }) {
  const [interviews, feedback] = await Promise.all([repo.listInterviews(client, id), repo.listFeedback(client, id)]);
  return interviews.map((i) => ({
    ...i,
    feedback: feedback.filter((f) => f.candidate_interview_id === i.candidate_interview_id),
  }));
}

/**
 * Book an interview.
 *
 * The calendar entry is written through the workspace service so the panel
 * get the same invitation notification and the same reminder sweep as any
 * other event. `createEvent` is passed in (the controller builds the
 * workspace ctx from the request) rather than required here, which keeps this
 * module testable without a calendar and keeps the workspace's own permission
 * logic where it lives.
 */
async function scheduleInterview(client, { id, input, panel = [], actor = {}, scopeIds = null, createEvent = null }) {
  const applicant = await must(client, id, { scopeIds });
  const startsAt = new Date(input.starts_at);
  const endsAt = new Date(startsAt.getTime() + (Number(input.duration_minutes) || 45) * 60 * 1000);
  if (Number.isNaN(startsAt.getTime())) throw new AppError("VALIDATION_ERROR", "Choose when the interview starts", 422);
  if (input.format === "VIDEO" && !input.meeting_url) {
    throw new AppError("VALIDATION_ERROR", "Add the meeting link for a video interview", 422, { meeting_url: ["required for a video interview"] });
  }
  const title = input.title || ownTitles.write(applicant.vacancy_title ? "INTERVIEW_FOR" : "INTERVIEW", { person: applicant.full_name, post: applicant.vacancy_title });

  let calendarEventId = null;
  if (typeof createEvent === "function") {
    try {
      const where = input.format === "VIDEO" ? input.meeting_url : input.location || null;
      const ev = await createEvent({
        title: title.slice(0, 200),
        event_type: "interview",
        location: input.format === "IN_PERSON" ? input.location || null : null,
        description: [where ? `Where: ${where}` : null, `Candidate: /hr/candidates/${id}`].filter(Boolean).join("\n"),
        start_at: startsAt.toISOString(),
        end_at: endsAt.toISOString(),
        entity_type: "applicant",
        entity_id: id,
        // The location clash check is for meeting rooms; an interview booked in
        // a room that is busy is the recruiter's call, said in the calendar.
        force: true,
        participants: [
          ...panel.map((p) => ({ user_id: p.user_id, is_organiser: p.user_id === actor.user_id })),
          { external_name: applicant.full_name.slice(0, 160) },
        ],
        reminders: [{ reminder_minutes: 60 }],
      });
      calendarEventId = ev && ev.calendar_event_id ? ev.calendar_event_id : null;
    } catch (err) {
      // The interview is the recruitment fact; the calendar is where people are
      // reminded of it. A calendar that refuses (a sandbox user id, a missing
      // table on a tenant mid-upgrade) must not lose the booking itself.
      logger.warn({ err, applicantId: id }, "[candidate] interview booked without a calendar entry");
    }
  }

  const row = await repo.insertInterview(client, {
    applicant_id: id,
    vacancy_id: applicant.vacancy_id,
    title: title.slice(0, 200),
    starts_at: startsAt,
    ends_at: endsAt,
    format: input.format || "IN_PERSON",
    location: input.location || null,
    meeting_url: input.meeting_url || null,
    panel_user_ids: panel.map((p) => p.user_id),
    panel_names: panel.map((p) => p.full_name || ""),
    calendar_event_id: calendarEventId,
    created_by: actorId(actor),
    created_by_name: nameOf(actor),
  });
  await activity.log(client, id, {
    kind: "interview",
    summary: `Interview scheduled${panel.length ? ` with ${panel.map((p) => p.full_name).filter(Boolean).join(", ")}` : ""}`,
    detail: { interview_id: row.candidate_interview_id, starts_at: row.starts_at, format: row.format },
    actor,
  });
  await emitEvent(client, { eventTypeKey: EVENTS.INTERVIEW_SCHEDULED, moduleKey: MODULE, entityRef: ref(id), actorUserId: actor.user_id || null });
  await audit(client, {
    actorUserId: actor.user_id || null, action: EVENTS.INTERVIEW_SCHEDULED, moduleKey: MODULE, entityRef: ref(id),
    after: { interview_id: row.candidate_interview_id, starts_at: row.starts_at, panel: row.panel_user_ids },
  });
  // The stage does not move here. Somebody with an interview next Tuesday has
  // not been interviewed, and a cancelled one left them marked as if they had
  // (HIR-46). The board marks them "Interview Booked" from this row instead,
  // and `updateInterview` moves the stage once the interview is held.
  return { ...row, feedback: [] };
}

/** The new time and place, checked as strictly as the first booking was. */
function movedTo(before, patch) {
  const startsAt = patch.starts_at ? new Date(patch.starts_at) : new Date(before.starts_at);
  if (Number.isNaN(startsAt.getTime())) throw new AppError("VALIDATION_ERROR", "Choose when the interview starts", 422, { starts_at: ["required"] });
  const length = patch.duration_minutes
    ? Number(patch.duration_minutes) * 60 * 1000
    : new Date(before.ends_at).getTime() - new Date(before.starts_at).getTime();
  const next = {
    starts_at: startsAt,
    ends_at: new Date(startsAt.getTime() + length),
    format: patch.format || before.format,
    location: patch.location !== undefined ? patch.location || null : before.location,
    meeting_url: patch.meeting_url !== undefined ? patch.meeting_url || null : before.meeting_url,
  };
  if (next.format === "VIDEO" && !next.meeting_url) {
    throw new AppError("VALIDATION_ERROR", "Add the meeting link for a video interview", 422, { meeting_url: ["required for a video interview"] });
  }
  return next;
}

const MOVES = ["starts_at", "duration_minutes", "format", "location", "meeting_url"];

/** Tell the panel, except whoever did it. The candidate is told by the email a
 *  person writes, never by this. */
async function tellPanel(client, { applicant, interview, title, body, actor, dedupe, variant = null, where = null }) {
  await linked.tell(client, {
    userIds: interview.panel_user_ids || [], actorId: actor.user_id || null,
    eventTypeKey: EVENTS.INTERVIEW_UPDATED, title, body,
    about: { variant, start: interview.starts_at, place: where, facts: [[["Interview", "Entretien"], interview.title]] },
    entityRef: ref(applicant.applicant_id), url: `/hr/candidates/${applicant.applicant_id}`, dedupe,
  });
}

/**
 * Mark done, cancel, reschedule, or record that the invite went out.
 *
 * The calendar follows (HIR-17): a cancelled interview leaves every diary it
 * was in and takes its reminder with it, a rescheduled one moves in them, and
 * the panel is told either way.
 */
async function updateInterview(client, { id, interviewId, patch, actor = {}, scopeIds = null }) {
  const applicant = await must(client, id, { scopeIds });
  const before = await repo.getInterview(client, id, interviewId);
  if (!before) throw new AppError("NOT_FOUND", "Interview not found", 404);
  const moving = MOVES.some((k) => patch[k] !== undefined);
  const status = patch.status || before.status;
  if (moving && status !== "SCHEDULED") {
    throw new AppError("INTERVIEW_CLOSED", status === "DONE"
      ? "This interview has already been held. Schedule a new one instead."
      : "This interview was cancelled. Reinstate it before you move it.", 409);
  }
  const out = {};
  if (patch.status) out.status = patch.status;
  if (patch.invite_sent !== undefined) out.invite_sent = Boolean(patch.invite_sent);
  if (moving) Object.assign(out, movedTo(before, patch));
  // The invitation the candidate holds names the old time, so it is unsent
  // again until somebody writes to them.
  const changedTime = moving && new Date(out.starts_at).getTime() !== new Date(before.starts_at).getTime();
  if (changedTime && patch.invite_sent === undefined) out.invite_sent = false;
  const row = await repo.updateInterview(client, interviewId, out);
  if (moving) {
    const where = row.format === "VIDEO" ? row.meeting_url : row.location;
    await linked.change(client, row.calendar_event_id, {
      start_at: new Date(row.starts_at).toISOString(),
      end_at: new Date(row.ends_at).toISOString(),
      location: row.format === "IN_PERSON" ? row.location || null : null,
      description: [where ? `Where: ${where}` : null, `Candidate: /hr/candidates/${id}`].filter(Boolean).join("\n"),
    });
    await activity.log(client, id, {
      kind: "interview", summary: changedTime ? "Interview rescheduled" : "Interview details changed",
      detail: { interview_id: interviewId, starts_at: row.starts_at, format: row.format }, actor,
    });
    await audit(client, {
      actorUserId: actor.user_id || null, action: EVENTS.INTERVIEW_UPDATED, moduleKey: MODULE, entityRef: ref(id),
      before: { starts_at: before.starts_at, format: before.format, location: before.location, meeting_url: before.meeting_url },
      after: { starts_at: row.starts_at, format: row.format, location: row.location, meeting_url: row.meeting_url },
    });
    await tellPanel(client, {
      applicant, interview: row, actor, dedupe: `interview-moved:${interviewId}:${new Date(row.starts_at).getTime()}:${row.format}:${where || ""}`,
      variant: changedTime ? "moved" : null, where,
      title: changedTime ? "An interview was rescheduled" : "An interview's details changed",
      body: `“${row.title}” is on ${await linked.whenOf(client, row.starts_at)}${where ? ` · ${where}` : ""}.`,
    });
  }
  if (patch.status && patch.status !== before.status) {
    const word = { DONE: "Interview held", CANCELLED: "Interview cancelled", SCHEDULED: "Interview reinstated" }[patch.status];
    await activity.log(client, id, { kind: "interview", summary: word, detail: { interview_id: interviewId }, actor });
    await audit(client, {
      actorUserId: actor.user_id || null, action: EVENTS.INTERVIEW_UPDATED, moduleKey: MODULE, entityRef: ref(id),
      before: { status: before.status }, after: { status: row.status },
    });
    if (row.status === "CANCELLED") {
      await linked.cancel(client, row.calendar_event_id);
      if (new Date(row.starts_at).getTime() > Date.now()) {
        await tellPanel(client, {
          applicant, interview: row, actor, dedupe: `interview-cancelled:${interviewId}:${new Date(row.updated_at || Date.now()).getTime()}`,
          variant: "cancelled",
          title: "An interview was cancelled",
          body: `“${row.title}”, ${await linked.whenOf(client, row.starts_at)}. It is no longer in your calendar.`,
        });
      }
    }
    if (row.status === "SCHEDULED" && before.status === "CANCELLED") {
      await linked.restore(client, row.calendar_event_id);
      await tellPanel(client, {
        applicant, interview: row, actor, dedupe: `interview-back:${interviewId}:${new Date(row.updated_at || Date.now()).getTime()}`,
        variant: "restored",
        title: "An interview is back on",
        body: `“${row.title}”, ${await linked.whenOf(client, row.starts_at)}. It is back in your calendar.`,
      });
    }
    if (row.status === "DONE") await reachInterviewed(client, applicant, { actor, reason: "interview held" });
  }
  return row;
}

/**
 * One panelist's verdict on one interview. Their own row, revised in place;
 * nobody else's is touched and nothing is averaged into the AI score.
 */
async function saveFeedback(client, { id, interviewId, input, actor = {}, scopeIds = null }) {
  const applicant = await must(client, id, { scopeIds });
  const interview = await repo.getInterview(client, id, interviewId);
  if (!interview) throw new AppError("NOT_FOUND", "Interview not found", 404);
  const html = input.remarks_html ? clean(input.remarks_html) : null;
  const before = await repo.getFeedback(client, interviewId, actor.user_id);
  const row = await repo.upsertFeedback(client, {
    candidate_interview_id: interviewId,
    applicant_id: id,
    user_id: actor.user_id,
    user_name: nameOf(actor),
    rating: input.rating ?? null,
    verdict: input.verdict || null,
    remarks_html: html,
    remarks_text: html ? textOf(html).slice(0, 20000) : null,
  });
  const verdict = { HIRE: "Hire", NO_HIRE: "No hire", UNSURE: "Unsure" }[row.verdict];
  await activity.log(client, id, {
    kind: "feedback",
    summary: `Interview feedback${verdict ? `: ${verdict}` : ""}${row.rating ? ` (${Number(row.rating)}/5)` : ""}`,
    detail: { interview_id: interviewId },
    actor,
  });
  await audit(client, {
    actorUserId: actor.user_id || null, action: EVENTS.FEEDBACK_SAVED, moduleKey: MODULE, entityRef: ref(id),
    after: { interview_id: interviewId, rating: row.rating, verdict: row.verdict },
  });
  if (row.verdict && interview.status !== "CANCELLED") {
    await reachInterviewed(client, applicant, { actor, reason: "interview feedback" });
  }
  // Once, and again only when they change their mind or their words. The alert says
  // there is feedback, never what it says: the others may not have given theirs.
  const words = (r) => `${(r && r.verdict) || ""}|${(r && r.remarks_text) || ""}`;
  if (words(row) !== "|" && words(row) !== words(before)) await tellTeam(client, { applicant, actor, variant: "VERDICT" });
  return row;
}

/* ── Documents ──────────────────────────────────────────────────────────── */

const listDocuments = (client, { id }) => repo.listDocuments(client, id);

/** File a document on the candidate. The vault sniffs the bytes and refuses
 *  anything that is not what it claims, the same as the CV (careers.service). */
async function storeDocument(client, { applicantId, label, dataUrl, filename, source, requestItemId = null, actor = {}, slug }) {
  const doc = await vault.createDocument(client, {
    dataUrl,
    docType: "CANDIDATE_DOCUMENT",
    entityRef: ref(applicantId),
    originalName: filename || null,
    maxBytes: DOC_MAX_BYTES,
    allowedTypes: DOC_TYPES,
    sniff: true,
    // A file the candidate sent is real bytes nobody on staff has looked at yet.
    status: source === "CANDIDATE" ? "PENDING" : "VERIFIED",
    slug,
    actor,
  });
  const contentType = (String(dataUrl || "").match(/^data:([^;,]+)/) || [])[1] || null;
  return repo.insertDocument(client, {
    applicant_id: applicantId,
    vault_doc_id: doc.doc_id,
    label: String(label || filename || "Document").slice(0, 160),
    filename: filename || null,
    content_type: contentType,
    source,
    request_item_id: requestItemId,
    uploaded_by: actorId(actor),
    uploaded_by_name: nameOf(actor),
  });
}

async function addDocument(client, { id, input, actor = {}, scopeIds = null, slug }) {
  await must(client, id, { scopeIds });
  const row = await storeDocument(client, {
    applicantId: id, label: input.label, dataUrl: input.data_url, filename: input.filename, source: "STAFF", actor, slug,
  });
  await activity.log(client, id, { kind: "document", summary: `Document added: ${row.label}`, detail: { document_id: row.candidate_document_id }, actor });
  await audit(client, {
    actorUserId: actor.user_id || null, action: EVENTS.DOCUMENT_ADDED, moduleKey: MODULE, entityRef: ref(id),
    after: { document_id: row.candidate_document_id, label: row.label },
  });
  return row;
}

async function removeDocument(client, { id, documentId, actor = {}, scopeIds = null }) {
  await must(client, id, { scopeIds });
  const row = await repo.deleteDocument(client, id, documentId);
  if (!row) throw new AppError("NOT_FOUND", "Document not found", 404);
  await activity.log(client, id, { kind: "document", summary: `Document removed: ${row.label}`, actor });
  await audit(client, {
    actorUserId: actor.user_id || null, action: EVENTS.DOCUMENT_REMOVED, moduleKey: MODULE, entityRef: ref(id),
    before: { document_id: documentId, label: row.label, vault_doc_id: row.vault_doc_id },
  });
  return { deleted: true };
}

async function documentBytes(client, { id, documentId, ...opts }) {
  await must(client, id, opts);
  const row = await repo.getDocument(client, id, documentId);
  if (!row) return null;
  const found = await vault.fetchBytes(client, row.vault_doc_id);
  if (!found) return null;
  const contentType = guessType(found.doc);
  return { ...found, row, contentType };
}

async function documentPreview(client, { id, documentId, ...opts }) {
  const found = await documentBytes(client, { id, documentId, ...opts });
  if (!found) return null;
  const out = await preview.previewOf(found.buffer, found.contentType);
  return { content_type: found.contentType, ...(out || { kind: "native" }) };
}

/* ── Asking the candidate for documents ─────────────────────────────────── */

const hashToken = (token) => crypto.createHash("sha256").update(String(token)).digest("hex");

/**
 * The language a candidate is written to in: the one picked, else the one they
 * applied in, unless the company allows its staff papers only one.
 */
const writesIn = async (client, picked, applicant = null) =>
  outsideLanguage(await paperLanguage.fixedInFamily(client, "STAFF"), picked, applicant && applicant.applied_language);

/**
 * Mint a checklist link. The token is returned ONCE, in this response, inside
 * the upload URL the composer puts in the email; only its hash is stored.
 */
async function createRequest(client, { id, input, actor = {}, scopeIds = null }) {
  const applicant = await must(client, id, { scopeIds });
  const labels = (input.items || []).map((s) => String(s || "").trim()).filter(Boolean);
  if (!labels.length) throw new AppError("VALIDATION_ERROR", "Ask for at least one document", 422);
  const token = crypto.randomBytes(32).toString("base64url");
  const dueOn = input.due_on || null;
  const base = dueOn ? new Date(`${dueOn}T23:59:59Z`) : new Date(Date.now() + REQUEST_DEFAULT_DAYS * 86400000);
  const expiresAt = new Date(base.getTime() + REQUEST_GRACE_DAYS * 86400000);
  const request = await repo.insertRequest(client, {
    applicant_id: id,
    token_hash: hashToken(token),
    message: input.message || null,
    language: await writesIn(client, input.language, applicant),
    due_on: dueOn,
    expires_at: expiresAt,
    created_by: actorId(actor),
    created_by_name: nameOf(actor),
  });
  const items = [];
  for (const [i, label] of labels.entries()) {
    items.push(await repo.insertRequestItem(client, {
      candidate_document_request_id: request.candidate_document_request_id,
      label: label.slice(0, 160),
      position: i,
    }));
  }
  const careersBase = await careersLink.careersBase(client).catch(() => null);
  const uploadUrl = careersBase ? `${careersBase}/careers/documents/${encodeURIComponent(token)}` : null;
  await activity.log(client, id, {
    kind: "request",
    summary: `Documents requested: ${labels.join(", ")}`,
    detail: { request_id: request.candidate_document_request_id },
    actor,
  });
  await audit(client, {
    actorUserId: actor.user_id || null, action: EVENTS.DOCUMENTS_REQUESTED, moduleKey: MODULE, entityRef: ref(id),
    // Never the token: it is the credential.
    after: { request_id: request.candidate_document_request_id, items: labels, due_on: dueOn },
  });
  return { ...request, token_hash: undefined, items, upload_url: uploadUrl };
}

const listRequests = (client, { id }) => repo.listRequests(client, id);

async function cancelRequest(client, { id, requestId, actor = {}, scopeIds = null }) {
  await must(client, id, { scopeIds });
  const row = await repo.cancelRequest(client, id, requestId);
  if (!row) throw new AppError("NOT_FOUND", "That request is no longer open", 404);
  await activity.log(client, id, { kind: "request", summary: "Document request cancelled", detail: { request_id: requestId }, actor });
  return { cancelled: true };
}

/**
 * What the public page may show for a token: the candidate's own name (they
 * are the one holding the link), the role, the message, the due date and the
 * checklist. Never the applicant id, never anything a recruiter wrote about
 * them, never a score.
 */
async function publicRequest(client, token) {
  const r = await repo.requestByTokenHash(client, hashToken(token));
  if (!r) return null;
  const items = await repo.requestItems(client, r.candidate_document_request_id);
  return {
    request: r,
    view: {
      full_name: r.full_name,
      role: r.vacancy_title || null,
      message: r.message || null,
      language: r.language,
      due_on: r.due_on,
      items: items.map((i) => ({
        id: i.candidate_document_request_item_id,
        label: i.label,
        received: Boolean(i.received_at),
        filename: i.received_at ? i.filename || null : null,
      })),
    },
  };
}

/**
 * The candidate uploads one item. Lands on their page under Documents at
 * once, ticks the item, and when the last item arrives tells whoever sent the
 * request. Re-uploading an item replaces what it points at (the earlier file
 * stays filed, so nothing the candidate sent is lost).
 */
async function receiveUpload(client, { token, itemId, dataUrl, filename, slug, notify }) {
  const found = await publicRequest(client, token);
  if (!found) return null;
  const { request } = found;
  const item = (await repo.requestItems(client, request.candidate_document_request_id))
    .find((i) => i.candidate_document_request_item_id === itemId);
  if (!item) return null;
  const doc = await storeDocument(client, {
    applicantId: request.applicant_id,
    label: item.label,
    dataUrl,
    filename,
    source: "CANDIDATE",
    requestItemId: itemId,
    actor: { user_id: null, display_name: request.full_name },
    slug,
  });
  await repo.markItemReceived(client, itemId, doc.candidate_document_id);
  await activity.log(client, request.applicant_id, {
    kind: "document",
    summary: `${request.full_name} sent ${item.label}`,
    detail: { document_id: doc.candidate_document_id, request_id: request.candidate_document_request_id },
    actor: { display_name: request.full_name },
  });
  await audit(client, {
    actorUserId: null, outsider: true, action: EVENTS.DOCUMENT_RECEIVED, moduleKey: MODULE, entityRef: ref(request.applicant_id),
    after: { request_id: request.candidate_document_request_id, item: item.label },
  });
  const after = await repo.requestItems(client, request.candidate_document_request_id);
  const complete = after.every((i) => i.received_at);
  if (complete) {
    await repo.completeRequest(client, request.candidate_document_request_id);
    await activity.log(client, request.applicant_id, {
      kind: "request", summary: "All requested documents received", detail: { request_id: request.candidate_document_request_id },
    });
    if (request.created_by && typeof notify === "function") {
      await notify({
        userId: request.created_by,
        title: `${request.full_name} sent every document you asked for`,
        body: after.map((i) => i.label).join(", "),
        about: {
          person: request.full_name, ref: ref(request.applicant_id),
          facts: [[["Documents", "Documents"], after.map((i) => i.label).join(", ")]],
        },
        url: `/hr/candidates/${request.applicant_id}?tab=documents`,
        dedupeKey: `CANDIDATE_DOCS_COMPLETE:${request.candidate_document_request_id}`,
      });
    }
  }
  return { received: true, complete };
}

/* ── Timeline ───────────────────────────────────────────────────────────── */

/**
 * The story so far. The rows 14760 writes, plus the application itself, which
 * predates the table for every candidate who applied before it existed.
 */
async function timeline(client, { id, ...opts }) {
  const row = await must(client, id, opts);
  const rows = await repo.listActivity(client, id);
  const applied = {
    candidate_activity_id: `applied:${id}`,
    kind: "applied",
    summary: row.vacancy_title ? `Applied for ${row.vacancy_title}${row.source ? ` (${row.source})` : ""}` : "Sent an open application",
    at: row.applied_at || row.created_at,
    actor_name: null,
    detail: {},
  };
  return [...rows, applied].sort((a, b) => new Date(b.at) - new Date(a.at));
}

/* ── Email templates ────────────────────────────────────────────────────── */

async function listTemplates(client) {
  const stored = await repo.listTemplates(client);
  return {
    fields: templates.FIELDS,
    templates: templates.KEYS.map((key) => ({
      key,
      label: templates.LABELS[key],
      en: templates.resolve(stored, key, "en"),
      fr: templates.resolve(stored, key, "fr"),
    })),
  };
}

async function saveTemplate(client, { key, language, subject, bodyHtml, actor = {} }) {
  if (!templates.KEYS.includes(key)) throw new AppError("NOT_FOUND", "No such template", 404);
  const row = await repo.upsertTemplate(client, {
    template_key: key,
    language,
    subject: String(subject).trim().slice(0, 300),
    body_html: clean(bodyHtml),
    updated_by: actorId(actor),
    updated_by_name: nameOf(actor),
  });
  await audit(client, {
    actorUserId: actor.user_id || null, action: EVENTS.TEMPLATE_CHANGED, moduleKey: MODULE,
    entityRef: `recruitment_mail_template:${key}:${language}`, after: { subject: row.subject },
  });
  return templates.resolve([row], key, language);
}

async function resetTemplate(client, { key, language, actor = {} }) {
  await repo.deleteTemplate(client, key, language);
  await audit(client, {
    actorUserId: actor.user_id || null, action: EVENTS.TEMPLATE_CHANGED, moduleKey: MODULE,
    entityRef: `recruitment_mail_template:${key}:${language}`, after: { reset: true },
  });
  return templates.resolve([], key, language);
}

/**
 * One template filled in for one candidate, ready for the composer.
 *
 * `interviewId` fills the interview fields from a booked interview (the
 * Interview Invitation falls back to the next scheduled one); `request` is the
 * object `createRequest` just returned (it carries the one-time upload
 * URL, which exists nowhere else).
 */
async function renderTemplate(client, { id, key, language: asked = null, interviewId = null, request = null, actor = {}, scopeIds = null, timeZone }) {
  const applicant = await must(client, id, { scopeIds });
  const language = await writesIn(client, asked, applicant);
  const stored = await repo.listTemplates(client);
  const t = templates.resolve(stored, key, language);
  if (!t) throw new AppError("NOT_FOUND", "No such template", 404);
  // An invitation opened from the Mail tab names no interview. It still means
  // the one that is booked, so it is filled from the next scheduled one; with
  // none booked the template says what happens next instead (B-10).
  const interview = interviewId
    ? await repo.getInterview(client, id, interviewId)
    : key === "interview_invite" ? await repo.nextInterview(client, id) : null;
  const company = await repo.companyName(client, applicant.vacancy_id);
  const body = templates.withoutGaps(t, { applicant, request });
  const values = templates.fieldValues({
    applicant, company, sender: nameOf(actor), interview, request, lang: language, timeZone,
  });
  return {
    to: applicant.email || null,
    subject: templates.fill(body.subject, values, { plain: true }),
    body_html: templates.fill(body.body_html, values),
    language,
    // Which booked interview an invitation describes, so sending it marks THAT
    // one "Invite Sent". Null for every other template, whatever was passed.
    interview_id: key === "interview_invite" && interview ? interview.candidate_interview_id : null,
  };
}

module.exports = {
  EVENTS, GRANT_DAYS, BULK_STAGES, DOC_TYPES, DOC_MAX_BYTES, movesToInterviewed,
  inScope, list, listPage, stageCounts, get, must, cvBytes, cvPreview, guessType, setStatus, bulkStatus,
  updateDetails, listNotes, addNote, updateNote, deleteNote, grantView, listGrants, revokeGrant,
  listInterviews, scheduleInterview, updateInterview, saveFeedback,
  listDocuments, addDocument, removeDocument, documentBytes, documentPreview,
  createRequest, listRequests, cancelRequest, publicRequest, receiveUpload, hashToken,
  timeline, listTemplates, saveTemplate, resetTemplate, renderTemplate,
  clean, textOf,
};
