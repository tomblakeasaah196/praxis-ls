/**
 * What the people on a session's list are told, and what their calendar shows
 * (Empower QA HIR-24).
 *
 * One calendar entry per session, whose guests are the people booked and the
 * trainer. `sync` makes the entry match the session as it stands now: made on
 * the first booking, moved with the session, gone when it is cancelled. It is
 * safe to call after any change and does nothing when nothing moved.
 *
 * Only people with an account can be told or have a calendar, and only about a
 * session still to come: marking the roster of last month's course must not
 * ring twenty phones.
 *
 * Everything here goes through `linked-events`, which never throws: the booking
 * is what happened, the diary is where people are reminded of it.
 */
"use strict";

const linked = require("../../dashboard/workspace/linked-events");
const events = require("./training.events");
const repo = require("./training.repo");

const MY_TRAININGS = "/workspace/my-hr?tab=trainings";
/** How long the entry lasts when nobody gave the session an end. */
const DEFAULT_MINUTES = 60;

const at = (v) => (v ? new Date(v).getTime() : null);

/** Worth telling anybody about: open, and not already over. */
function isAhead(training) {
  if (!training) return false;
  if (training.status === "LIVE") return true;
  if (training.status !== "SCHEDULED") return false;
  const last = at(training.ends_at) || at(training.starts_at);
  return last === null || last > Date.now();
}

const endOf = (t) => t.ends_at || new Date(at(t.starts_at) + DEFAULT_MINUTES * 60000).toISOString();

const whereOf = (t) => [t.mode !== "ONLINE" ? t.location : null, t.mode !== "IN_PERSON" ? "online" : null].filter(Boolean).join(", ");

/** The entry as the session describes it. */
const entryOf = (t) => ({
  title: String(t.title || "Training").slice(0, 200),
  start_at: new Date(t.starts_at).toISOString(),
  end_at: new Date(endOf(t)).toISOString(),
  location: t.mode !== "ONLINE" ? t.location || null : null,
  description: [t.description, t.join_url && t.mode !== "IN_PERSON" ? `Join: ${t.join_url}` : null].filter(Boolean).join("\n") || null,
});

async function sync(client, training, { actor = {} } = {}) {
  if (!training) return;
  if (training.status === "CANCELLED" || (!training.starts_at && training.status !== "DONE")) {
    if (training.calendar_event_id) await linked.cancel(client, training.calendar_event_id);
    return;
  }
  if (training.status === "DONE" || !isAhead(training)) return;
  const guests = await repo.accountsOn(client, training.training_id);
  let eventId = training.calendar_event_id;
  const entry = entryOf(training);
  if (!eventId) {
    if (!guests.length) return;
    eventId = await linked.create(client, {
      key: training.training_id, type: "training", title: entry.title, location: entry.location, description: entry.description,
      startAt: entry.start_at, endAt: entry.end_at, actorId: actor.user_id || null,
    });
    if (!eventId) return;
    await repo.update(client, training.training_id, { calendar_event_id: eventId });
  } else {
    await linked.restore(client, eventId);
    await linked.change(client, eventId, entry);
  }
  await linked.setGuests(client, eventId, guests);
}

/** "Fire safety, Tue 5 Jan, 09:00, Meeting room." */
async function line(client, training) {
  return `${[training.title, training.starts_at ? await linked.whenOf(client, training.starts_at) : null, whereOf(training)].filter(Boolean).join(", ")}.`;
}

/** One message to these people. `once` keeps the same news from ringing twice. */
async function tell(client, { training, userIds, title, eventTypeKey, once, actor = {}, variant = null }) {
  if (!userIds.length) return 0;
  return linked.tell(client, {
    userIds, actorId: actor.user_id || null, eventTypeKey, title, body: await line(client, training), about: { variant },
    entityRef: `training:${training.training_id}`, url: MY_TRAININGS, dedupe: once ? `training:${training.training_id}:${once}` : null,
  });
}

async function booked(client, { training, employeeId, actor }) {
  await sync(client, training, { actor });
  if (!isAhead(training)) return;
  await tell(client, {
    training, actor, userIds: await repo.accountsOf(client, [employeeId]), eventTypeKey: events.ATTENDEE_ADDED,
    title: "You are booked on a training session",
  });
}

async function unbooked(client, { training, employeeId, actor }) {
  await sync(client, training, { actor });
  if (!isAhead(training)) return;
  await tell(client, {
    training, actor, userIds: await repo.accountsOf(client, [employeeId]), eventTypeKey: events.ATTENDEE_REMOVED,
    title: "You are no longer booked on a training session",
  });
}

/** The session moved, or happens somewhere else: everybody on it is told. */
async function changed(client, { before, after, actor }) {
  await sync(client, after, { actor });
  if (!isAhead(after)) return;
  const all = await repo.accountsOn(client, after.training_id);
  const trainer = after.facilitator_employee_id && after.facilitator_employee_id !== before.facilitator_employee_id
    ? await repo.accountsOf(client, [after.facilitator_employee_id]) : [];
  if (trainer.length) {
    await tell(client, { training: after, actor, userIds: trainer, eventTypeKey: events.UPDATED, title: "You are leading a training session", variant: "trainer" });
  }
  const moved = at(before.starts_at) !== at(after.starts_at) || at(before.ends_at) !== at(after.ends_at)
    || (before.location || null) !== (after.location || null) || (before.join_url || null) !== (after.join_url || null) || before.mode !== after.mode;
  if (!moved) return;
  await tell(client, {
    training: after, actor, userIds: all.filter((u) => !trainer.includes(u)), eventTypeKey: events.UPDATED,
    variant: at(before.starts_at) !== at(after.starts_at) ? "moved" : null,
    title: at(before.starts_at) !== at(after.starts_at) ? "A training session has moved" : "A training session has changed",
  });
}

async function cancelled(client, { before, after, actor }) {
  await sync(client, after, { actor });
  if (!isAhead(before)) return;
  await tell(client, {
    training: after, actor, userIds: await repo.accountsOn(client, after.training_id), eventTypeKey: events.STATUS_CHANGED,
    title: "A training session was cancelled", once: "cancelled",
  });
}

module.exports = { sync, booked, unbooked, changed, cancelled, isAhead, MY_TRAININGS };
