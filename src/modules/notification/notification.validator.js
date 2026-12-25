"use strict";
// Reads + id-path mark-read need no body. Preferences (1.2) is the one write:
// a batch of per-channel/category opt-outs the caller sets for themselves.
const { z } = require("zod");
const { AppError } = require("../../utils/errors");
const { NOTE_MODULES } = require("../../shared/people/readers");

// INTERRUPT is a pseudo-channel: not somewhere a notification is SENT, but
// whether one the user already receives may sound, persist and vibrate. It
// shares this table and this endpoint (migration 13795) so it needs no separate
// write path — but it does have to be accepted here, or saving the Preferences
// grid 422s on the column the user most wants to change.
const CHANNELS = ["IN_APP", "EMAIL", "SMS", "WHATSAPP", "INTERRUPT"];

const schemas = {
  // What a note can be written on.
  notePeople: z.object({ on: z.enum(Object.keys(NOTE_MODULES)) }),
  preferences: z.object({
    preferences: z.array(
      z.object({
        channel: z.enum(CHANNELS),
        category: z.string().min(1).max(64),
        enabled: z.boolean(),
      }),
    ).min(1).max(200),
  }),
  pushSubscribe: z.object({
    subscription: z.object({
      endpoint: z.string().url().max(1024),
      keys: z.object({ p256dh: z.string().min(1).max(256), auth: z.string().min(1).max(256) }),
    }),
  }),
  pushUnsubscribe: z.object({ endpoint: z.string().url().max(1024) }),
  // The rotation call is UNAUTHENTICATED (a service worker has no session), so
  // the schema is the first gate: a bounded, well-formed token and a real
  // subscription, or a 422 before anything touches the database.
  pushRotate: z.object({
    rotation_token: z.string().min(20).max(512),
    subscription: z.object({
      endpoint: z.string().url().max(1024),
      keys: z.object({ p256dh: z.string().min(1).max(256), auth: z.string().min(1).max(256) }),
    }),
  }),
};

const mw = (k) => (req, _res, next) => {
  const p = schemas[k].safeParse(req.body);
  if (!p.success) return next(new AppError("VALIDATION_ERROR", "Invalid body", 422, p.error.flatten().fieldErrors));
  req.body = p.data;
  return next();
};

/** `?on=`: read from the query, not the body. */
const notePeople = (req, _res, next) => {
  const p = schemas.notePeople.safeParse(req.query);
  if (!p.success) return next(new AppError("VALIDATION_ERROR", "Invalid query", 422, p.error.flatten().fieldErrors));
  req.noteOn = p.data.on;
  return next();
};

module.exports = {
  notePeople,
  preferences: mw("preferences"),
  pushSubscribe: mw("pushSubscribe"),
  pushUnsubscribe: mw("pushUnsubscribe"),
  pushRotate: mw("pushRotate"),
  CHANNELS,
  schemas,
};
