"use strict";
/**
 * The kinds of calendar event a person picks from: ONE list, for the calendar
 * screen's Type dropdown and for Praxis AI's event card.
 *
 * The column (`calendar_event.event_type`) stays a free string on purpose (see
 * tasks.validator.js): it only picks a colour and a filter chip, and an event a
 * tenant stored under an older word must still load. What is constrained is
 * what a NEW event is offered. The screen offered these eleven while the AI
 * card offered a free text box, so "Meeting", "meeting " and "rdv" all became
 * different chips (10/12/2026).
 *
 * Requires nothing: the client bundles it by deep path.
 */
const EVENT_TYPES = Object.freeze([
  "meeting",
  "call",
  "appointment",
  "delivery",
  "pickup",
  "visit",
  "review",
  "training",
  "deadline",
  "reminder",
  "other",
]);

exports.EVENT_TYPES = EVENT_TYPES;
