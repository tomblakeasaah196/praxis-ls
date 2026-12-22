/**
 * Calendar entries that belong to another record: an interview, a training.
 *
 * ── WHY THEY NEED THEIR OWN WAY IN ──────────────────────────────────────────
 *
 * The workspace asks who may change an event, and answers with its organiser.
 * An interview is booked by one recruiter and cancelled by another, and the one
 * who cancels it holds the right to cancel the INTERVIEW: the entry in the
 * diary only follows. So these write the entry directly. The module that owns
 * the record has already checked the permission, and it is the only caller.
 *
 * ── WHY IT MATTERS (Empower QA HIR-17, HIR-24) ──────────────────────────────
 *
 * A cancelled interview stayed in everybody's calendar and its reminder rang an
 * hour before a meeting nobody was going to. The reminder sweep reads the event
 * it belongs to, so taking the entry away takes the reminder with it.
 *
 * None of these throws. The record is what happened; the diary is where people
 * are reminded of it, and one that refuses must not undo a cancellation.
 */
"use strict";

const { logger } = require("../../../config/logger");
const tasksRepo = require("./tasks.repo");
const { timezoneOf } = require("./workspace.time");

async function quietly(what, eventId, fn, client) {
  if (!eventId) return null;
  // Inside the caller's transaction a failed statement would abort all of it,
  // so the diary's part is confined to a savepoint. Outside one the SAVEPOINT
  // itself is refused (25P01) and there is nothing to protect.
  const guarded = await client.query("SAVEPOINT linked_event").then(() => true, () => false);
  try {
    const out = await fn();
    if (guarded) await client.query("RELEASE SAVEPOINT linked_event");
    return out;
  } catch (err) {
    if (guarded) await client.query("ROLLBACK TO SAVEPOINT linked_event").catch(() => { /* @silent:teardown the first error is the useful one */ });
    logger.warn({ err, calendar_event_id: eventId }, `[linked-events] ${what} failed; the record itself is saved`);
    return null;
  }
}

/** Take the entry out of every diary it is in, and its reminders with it. */
const cancel = (client, eventId) => quietly("cancel", eventId, () => tasksRepo.softDeleteEvent(client, eventId), client);

/** A reminder is only worth ringing for something still ahead. */
const ahead = (when) => new Date(when).getTime() > Date.now();

/** Put a cancelled entry back, with its reminders armed again. */
const restore = (client, eventId) => quietly("restore", eventId, async () => {
  const { rows } = await client.query(
    `UPDATE calendar_event SET is_deleted = false, updated_at = now()
      WHERE calendar_event_id = $1 AND is_deleted = true RETURNING start_at`,
    [eventId],
  );
  if (rows[0] && ahead(rows[0].start_at)) await tasksRepo.rearmOwnerReminders(client, "calendar_event", eventId);
  return Boolean(rows[0]);
}, client);

/**
 * Move it, or change where it is. The reminder moves by as much as the start
 * did and is armed again: one already rung for the old hour says nothing about
 * the new one.
 */
const change = (client, eventId, patch) => quietly("change", eventId, async () => {
  const before = await tasksRepo.findEvent(client, eventId);
  const row = await tasksRepo.updateEvent(client, eventId, patch);
  if (row && before && "start_at" in patch && ahead(patch.start_at)) {
    await client.query(
      `UPDATE workspace_reminder
          SET remind_at = remind_at + ($2::timestamptz - $3::timestamptz), reminder_sent_at = NULL, updated_at = now()
        WHERE owner_type = 'calendar_event' AND owner_id = $1 AND is_deleted = false`,
      [eventId, new Date(patch.start_at), new Date(before.start_at)],
    );
    await tasksRepo.syncParentReminderColumns(client, "calendar_event", eventId);
  }
  return row;
}, client);

/**
 * The alarm, as an instant. "An hour before" is worked out here rather than
 * stored as minutes, because the sweep that rings reminders reads instants.
 * Null when that moment has passed: a reminder for it would ring at once.
 */
function remindAt(startAt, minutes = 60) {
  const at = new Date(new Date(startAt).getTime() - minutes * 60000);
  return at.getTime() > Date.now() ? at.toISOString() : null;
}

/** Put an entry in the diary for a record that has none yet. Its id, or null. */
const create = (client, { key, title, type = "other", location = null, description = null, startAt, endAt, entityType = null, entityId = null, actorId = null, remindMinutes = 60 }) =>
  quietly("create", key || entityId, async () => {
    const { resolveActorId } = require("../../../shared/events/emit");
    const by = await resolveActorId(client, actorId);
    const event = await tasksRepo.insertEvent(client, {
      title: String(title).slice(0, 200), event_type: type, location, description,
      start_at: new Date(startAt).toISOString(), end_at: new Date(endAt).toISOString(),
      entity_type: entityType, entity_id: entityId, created_by: by,
    });
    const at = remindAt(startAt, remindMinutes);
    if (at) {
      await tasksRepo.insertReminder(client, {
        ownerType: "calendar_event", ownerId: event.calendar_event_id, remindAt: at, ordinal: 1, actor: { user_id: by },
      });
      await tasksRepo.syncParentReminderColumns(client, "calendar_event", event.calendar_event_id);
    }
    return event.calendar_event_id;
  }, client);

/** Make the entry's guests exactly these people: each sees it in their own
 *  calendar, and nobody taken off the list still does. */
const setGuests = (client, eventId, userIds) => quietly("guest list", eventId, async () => {
  const wanted = new Set(userIds.filter(Boolean));
  const now = await tasksRepo.listParticipants(client, eventId);
  for (const p of now) {
    if (p.user_id && !wanted.has(p.user_id)) await tasksRepo.removeParticipant(client, eventId, p.calendar_participant_id);
    wanted.delete(p.user_id);
  }
  for (const userId of wanted) await tasksRepo.insertParticipant(client, { calendar_event_id: eventId, user_id: userId });
  return true;
}, client);

/** "Tue 5 Jan, 09:00" in the company's own time. */
async function whenOf(client, value) {
  const d = value ? new Date(value) : null;
  if (!d || Number.isNaN(d.getTime())) return "";
  return new Intl.DateTimeFormat("en-GB", {
    weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false,
    timeZone: await timezoneOf(client),
  }).format(d);
}

/**
 * Tell each person by the bell (and the phone, if they allow it). Never the one
 * who did it: they know.
 */
async function tell(client, { userIds = [], actorId = null, eventTypeKey, title, body, url = null, entityRef = null, dedupe = null }) {
  const { notify } = require("../../notification/notification.service");
  let told = 0;
  for (const userId of new Set(userIds.filter(Boolean))) {
    if (userId === actorId) continue;
    try {
      const sent = await notify(client, {
        userId, eventTypeKey, title, body, url, entityRef, priority: "NORMAL",
        dedupeKey: dedupe ? `${dedupe}:${userId}` : null,
        ctx: { env: client && client[Symbol.for("praxis.conn.env")] === "sandbox" ? "sandbox" : "live" },
      });
      if (sent) told += 1;
    } catch (err) {
      logger.warn({ err, userId, eventTypeKey }, "[linked-events] one person could not be told; continuing");
    }
  }
  return told;
}

module.exports = { create, setGuests, cancel, restore, change, remindAt, tell, whenOf };
