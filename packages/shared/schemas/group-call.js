"use strict";
/**
 * What a page sends about a group call
 * (doc/SMART_COMMS_GROUP_CALLS_ENGINEERING_GUIDE.md §3.8). Shared because the
 * call screens and the API both hold these shapes, and a page that sends one the
 * API refuses is a person who cannot leave, or cannot come back.
 *
 * How many people a call holds is not here: it is the server's setting, and the
 * API says so in words ("This call is full") where a form would only say "not
 * valid".
 */

const { z } = require("zod");

/** The first page that knows a call can hold more than two people, and records its
 *  own person's voice there. A page says how new it is with every one of these;
 *  one that cannot is given no group: it would be the voice that is missing from
 *  the transcript. */
const APP_LEVEL = 3;

const app = z.number().int().min(APP_LEVEL).max(1000);
const person = z.string().guid();
/** One coming in of one person. Whatever is said for an older one is late. */
const stay = z.number().int().min(1).max(99);
/** Far more than a call holds, and far less than a list that was never meant. */
const MOST_NAMED = 50;

/** Start one, from a conversation. Nobody ticked is allowed. */
const start = z.object({
  app,
  group_id: z.string().guid(),
  ring: z.array(person).max(MOST_NAMED).default([]),
  record: z.boolean().optional(),
}).strict();

/** Answer, join, or come back: with `stay` when it is the same page. `showing`:
 *  it lost the line only, and still has the picture it was showing (G5).
 *  `leave_current`: End and Join. The call this person is on ends with it, or, if
 *  there is no place on this one, goes on as if nothing had been asked. */
const join = z.object({
  app, stay: stay.optional(), showing: z.boolean().optional(), leave_current: z.boolean().optional(),
}).strict();

/** `closing`: only the page closes, and it may be opening again. */
const leave = z.object({ stay: stay.optional(), closing: z.boolean().optional() }).strict();

/** Call these people into it. */
const people = z.object({ app: app.optional(), user_ids: z.array(person).min(1).max(MOST_NAMED) }).strict();

const lock = z.object({ locked: z.boolean() }).strict();

/** Hand over now (`user_id`), or say who leads when I leave (`next`, null to
 *  name nobody). One of the two. */
const host = z.object({ user_id: person.optional(), next: person.nullable().optional() }).strict()
  .refine((b) => (b.user_id === undefined) !== (b.next === undefined), { message: "Name one person", path: ["user_id"] });

/** Show a screen, or stop (G5). `user_id`: whose picture the host stops; left
 *  out, it is one's own. */
const show = z.object({ on: z.boolean(), stay: stay.optional(), user_id: person.optional() }).strict()
  .refine((b) => !(b.on && b.user_id), { message: "Only your own screen", path: ["user_id"] });

module.exports = { APP_LEVEL, start, join, leave, people, lock, host, show };
