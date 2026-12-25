"use strict";
/**
 * My Workspace › Task Settings, and the notes on a task (LED-09): every
 * payload. The API's adapter (`task-messages.validator.js`) and the settings
 * hub parse with these, and so does the window, so "what the window offers" and
 * "what the API accepts" are one definition.
 */

const { z } = require("zod");

/** The most people an automatic task can come from: each one writes to the receiver. */
const SENDERS_MAX = 3;

const guid = z.string().guid();
const once = (ids) => [...new Set(ids)];

/**
 * Who the tasks Praxis gives out by itself come from. An empty list is an
 * answer: the active accounts with the CEO role, whoever they are that day.
 */
const senders = z.array(guid).max(20).transform(once)
  .pipe(z.array(guid).max(SENDERS_MAX, `at most ${SENDERS_MAX} people`));

/**
 * The tasks Praxis gives out by itself, and what each one starts as. A new lead
 * starts on High (owner, 23/12/2026), and so does money a client says they sent.
 */
const PRIORITIES = ["LOW", "NORMAL", "HIGH", "URGENT"];
const AUTO_KINDS = ["LEAD_NEW", "ENQUIRY", "QUOTATION_ACCEPTED", "PAYMENT_PROOF", "CLIENT_DOCUMENT"];
const STARTS_ON = { LEAD_NEW: "HIGH", PAYMENT_PROOF: "HIGH" };
/** Never switched off: an open lead always has a next step, and this is the first one. */
const ALWAYS_ON = ["LEAD_NEW"];
/** TEAM is everyone who may do the work, PEOPLE the ones chosen by name. */
const RECEIVERS = ["TEAM", "PEOPLE"];
const RECEIVERS_MAX = 20;
const autoDefault = (kind) => ({ on: true, receivers: "TEAM", user_ids: [], priority: STARTS_ON[kind] || "NORMAL" });

const autoTask = (kind) => z.object({
  on: ALWAYS_ON.includes(kind) ? z.literal(true, { message: "this one is always on" }) : z.boolean(),
  receivers: z.enum(RECEIVERS),
  user_ids: z.array(guid).max(RECEIVERS_MAX, `at most ${RECEIVERS_MAX} people`).transform(once),
  priority: z.enum(PRIORITIES),
}).strict().refine((v) => v.receivers !== "PEOPLE" || v.user_ids.length > 0, { path: ["user_ids"], message: "choose at least one person" });

const kinds = z.object(Object.fromEntries(AUTO_KINDS.map((k) => [k, autoTask(k).optional()]))).strict();

/** What the window saves. A task left out keeps what it had. */
const settings = z.object({ senders, kinds: kinds.optional() }).strict();
/** What the setting holds. Tolerant of a key a later version adds. */
const settingsStored = z.object({
  senders: z.array(guid).max(SENDERS_MAX).optional(),
  kinds: z.record(z.string(), z.object({
    on: z.boolean().optional(), receivers: z.enum(RECEIVERS).optional(),
    user_ids: z.array(guid).max(RECEIVERS_MAX).optional(), priority: z.enum(PRIORITIES).optional(),
  }).passthrough()).optional(),
}).passthrough();

const NOTE_MAX = 2000;
const noteBody = z.string().trim().min(1, "write the note first").max(NOTE_MAX);
/** Add a note. */
const note = z.object({ body: noteBody }).strict();

const STATUSES = ["TO_DO", "IN_PROGRESS", "IN_REVIEW", "DONE", "CANCELLED"];
/** Who the caller is asking to see. Narrowed to what they may see in the service. */
const AUDIENCES = ["mine", "team", "all"];
/**
 * Move a task. The note is "done, and here is what I did": kept on the task, and
 * in the message that tells whoever gave it. The audience is the reach the board
 * was drawn at; the server narrows it.
 */
const statusChange = z.object({
  status: z.enum(STATUSES),
  audience: z.enum(AUDIENCES).optional(),
  note: z.preprocess((v) => (typeof v === "string" && !v.trim() ? null : v), z.string().trim().max(NOTE_MAX).nullish()),
}).strict();
const aiStatusChange = statusChange.extend({ task_id: guid });
/** Take It: who takes it is whoever asks, so there is nothing to send. */
const take = z.object({}).strict().optional();
const aiTake = z.object({ task_id: guid }).strict();
const aiNote = note.extend({ task_id: guid });

module.exports = {
  SENDERS_MAX, NOTE_MAX, STATUSES, AUDIENCES, PRIORITIES,
  AUTO_KINDS, ALWAYS_ON, RECEIVERS, RECEIVERS_MAX, autoDefault,
  settings, settingsStored, note, statusChange, aiStatusChange, aiNote, take, aiTake,
};
