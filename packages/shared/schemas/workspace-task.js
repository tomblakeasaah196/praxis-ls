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

/** What the window saves. */
const settings = z.object({ senders }).strict();
/** What the setting holds. Tolerant of a key a later version adds. */
const settingsStored = z.object({ senders: z.array(guid).max(SENDERS_MAX).optional() }).passthrough();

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
const aiNote = note.extend({ task_id: guid });

module.exports = {
  SENDERS_MAX, NOTE_MAX, STATUSES, AUDIENCES, settings, settingsStored, note, statusChange, aiStatusChange, aiNote,
};
