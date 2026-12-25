"use strict";
/**
 * Certified copies of emails, every payload. The API's validator parses with
 * these and so does the Certified Copy window.
 *
 * Whether the emails belong to the conversation, and whether the person may
 * read it, are the SERVICE's: both need the database.
 */

const { z } = require("zod");

/** The most emails one copy may hold: about an hour of reading, and a PDF a phone still opens. */
const MAX_EMAILS = 100;
const LANGUAGES = ["en", "fr"];

const issue = z.object({
  message_ids: z.array(z.string().guid())
    .min(1, "Choose at least one email.")
    .max(MAX_EMAILS, `A copy holds ${MAX_EMAILS} emails at most.`),
  language: z.enum(LANGUAGES),
}).strict();

/** Withdrawing says why: the reason is kept in the audit trail, not on the public page. */
const withdraw = z.object({
  reason: z.string().trim().min(3, "Say why this copy is withdrawn.").max(500),
}).strict();

module.exports = { MAX_EMAILS, LANGUAGES, issue, withdraw };
