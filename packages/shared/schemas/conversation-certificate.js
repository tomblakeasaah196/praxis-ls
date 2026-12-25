"use strict";
/**
 * Print and Authenticate: a conversation certified as evidence (owner request,
 * 24/12/2026).
 *
 *   dayQuery   the messages of one day (or any stretch up to two), to pick the
 *              first and the last from
 *   ends       the first and the last message, as the picker sends them to be
 *              checked before anything is printed
 *   issue      the same, with the language and the company whose letterhead it
 *              prints on
 *
 * Shared because the dialog and the API must agree on the limits: a period the
 * dialog lets through and the API refuses is a person sent back to the start.
 */
const { z } = require("zod");
const { uuid } = require("./common");

/**
 * What one certificate holds. A longer period is refused with its number, never
 * cut short: a certificate that left messages out would say something untrue.
 * The figures keep one document inside the renderer's minute and a file a
 * person can still send by email.
 */
const LIMITS = Object.freeze({
  messages: 2000,
  photos: 100,
  files: 200,
  bytes: 250 * 1024 * 1024, // read back and compared with their fingerprints
  day: 1000, // messages one page of the picker holds
});

const LANGUAGES = Object.freeze(["en", "fr"]);
const instant = z.iso.datetime({ offset: true, message: "Use a full date and time." });
const TWO_DAYS_MS = 48 * 60 * 60 * 1000;

const dayQuery = z
  .object({ since: instant, until: instant })
  .refine((v) => Date.parse(v.until) > Date.parse(v.since), { message: "The end comes before the start.", path: ["until"] })
  .refine((v) => Date.parse(v.until) - Date.parse(v.since) <= TWO_DAYS_MS, { message: "Ask for one day at a time.", path: ["until"] });

/** Which of a client's conversations: one of their shipments, or the general one. */
const clientThread = z.object({ client_id: uuid, thread: z.union([z.literal("general"), uuid]) });

const ends = z.object({ from_message_id: uuid, to_message_id: uuid });

const issue = ends.extend({
  language: z.enum(LANGUAGES),
  entity_id: uuid.nullish(),
}).strict();

module.exports = { LIMITS, LANGUAGES, clientThread, dayQuery, ends, issue };
