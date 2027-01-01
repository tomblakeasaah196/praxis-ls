"use strict";
/**
 * Compliance flags (Vault › Compliance Flags, MOD-65): the forms on the screen.
 *
 *   run             Run checks: all rules, or a subset.
 *   waive           Waive a flag: the reason is required, because a waiver is
 *                   a person deciding a gap is acceptable and the audit trail
 *                   is the whole point of it.
 *   documentRequest Request on a card or on the client's Documents tab: which
 *                   documents (types from the list, or "Other", described),
 *                   by when, from which connected mailbox, to whom (a contact
 *                   on file or any address typed), and the words of the email.
 *   chase           Chase again: every field left out is the request's own, in
 *                   the same conversation.
 *   approveReceived Approve a file that came back by email, with the fields
 *                   its document type is filed with (clientPortal.acceptDocument).
 *   sendBack        Send a file back, with the reason the party will read.
 *   matchEmailPaper Match on a client's "Received by Email": which document the
 *                   file is, and its dates when they are known. Never asked
 *                   for: checking the paper is the Verify that follows.
 *
 * Shape only. Whether a document type applies to the party, or a mailbox may
 * be sent from, is the service's to decide.
 */
const { z } = require("zod");
const { uuid, blankToUndefined, optionalDate } = require("./common");
const { acceptDocument, describedDocument } = require("./client-portal");

const email = z.string().trim().toLowerCase().email("Not an email address.");

const run = z.object({ rules: z.array(z.string()).optional() });

const waive = z
  .object({
    reason: z.string().trim().min(3, "Say why this is being waived.").max(1000),
  })
  .strict();

const LANGUAGES = ["en", "fr"];

const documentRequest = z
  .object({
    document_type_ids: z.array(uuid).max(20).optional().default([]),
    // "Other: describe it": a paper that has no type yet, in the sender's words.
    others: z.array(describedDocument).max(10).optional().default([]),
    due_on: optionalDate,
    connection_id: uuid,
    to: z.array(email).min(1, "Add at least one recipient.").max(10),
    cc: z.array(email).max(10).optional().default([]),
    bcc: z.array(email).max(10).optional(),
    // The conversation it is sent in: under its subject, from its mailbox (MAIL-1).
    conversation_id: uuid.optional().nullable(),
    language: z.enum(LANGUAGES).optional().default("en"),
    subject: blankToUndefined(z.string().trim().max(200)),
    intro: blankToUndefined(z.string().trim().max(4000)),
  })
  .strict()
  .refine((r) => r.document_type_ids.length + r.others.length > 0, { message: "Pick at least one document.", path: ["document_type_ids"] });

const chase = z
  .object({
    connection_id: uuid.optional(),
    to: z.array(email).min(1, "Add at least one recipient.").max(10).optional(),
    cc: z.array(email).max(10).optional(),
    bcc: z.array(email).max(10).optional(),
    conversation_id: uuid.optional().nullable(),
    // Only for a new email: a conversation has its own.
    subject: blankToUndefined(z.string().trim().max(200)),
    // The whole email, the documents still wanted included.
    message: blankToUndefined(z.string().trim().max(6000)),
  })
  .strict();

const approveReceived = z
  .object({
    document_type_id: uuid,
    document: acceptDocument.optional().nullable(),
  })
  .strict();

const sendBack = z
  .object({
    reason: z.string().trim().min(3, "Tell them what is wrong so they can fix it.").max(1000),
  })
  .strict();

const matchEmailPaper = z
  .object({
    document_type_id: uuid,
    issued_on: optionalDate,
    expires_on: optionalDate,
    physical_ref: blankToUndefined(z.string().trim().max(200)),
  })
  .strict();

const emailPaperParams = z.object({ partyId: uuid, attachmentId: uuid });

// Named `exports.x =` assignments, NOT `module.exports = { x }` — see index.js.
exports.LANGUAGES = LANGUAGES;
exports.run = run;
exports.waive = waive;
exports.documentRequest = documentRequest;
exports.chase = chase;
exports.approveReceived = approveReceived;
exports.sendBack = sendBack;
exports.matchEmailPaper = matchEmailPaper;
exports.emailPaperParams = emailPaperParams;
