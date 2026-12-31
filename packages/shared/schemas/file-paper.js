"use strict";
/**
 * The papers of an operations file that go to the client: the transit order
 * (MOD-30) and the delivery note (MOD-32). Drafted, approved, then sent from
 * their own page, the way a quotation is (owner decision, 23/12/2026).
 *
 *   APPROVAL_STATES  where a DRAFT stands with its chain; null = not asked yet
 *   send             the Send to Client dialog, the same for both papers;
 *                    `sign_online` asks the client to sign a transit order from
 *                    the email itself; `signatory` is who may sign it for them,
 *                    named when nobody was listed yet; `from_connection_id` is
 *                    the mailbox it leaves from (absent: the company's outgoing
 *                    address), and `conversation_id` sends it as a reply in a conversation
 *                    already open with the client
 *   unlock           why an approved paper is opened again to be corrected
 *   transitionsOf    what may happen next to a paper: a draft is only issued
 *                    once it is approved, and never once its file is closed, so
 *                    no screen offers it
 */
const { z } = require("zod");
const { named: signatory } = require("./party-signatory");

const APPROVAL_STATES = Object.freeze(["PENDING", "APPROVED", "REJECTED"]);

const emailAddress = z.string().trim().email("Enter a valid email address.").max(320);

const send = z
  .object({
    to: emailAddress,
    cc: z.array(emailAddress).max(10, "At most ten copies.").optional(),
    bcc: z.array(emailAddress).max(10, "At most ten copies.").optional(),
    subject: z.string().trim().min(1, "Write a subject.").max(200, "At most 200 characters."),
    message: z.string().trim().max(5000, "At most 5,000 characters.").optional().nullable(),
    language: z.enum(["EN", "FR"]).optional(),
    sign_online: z.boolean().optional(),
    signatory: signatory.optional(),
    from_connection_id: z.string().guid().optional().nullable(),
    conversation_id: z.string().guid().optional().nullable(),
  })
  .strict();

/** Send for Approval and Withdraw say nothing: the paper is the request. */
const approval = z.object({}).strict();

/** Unlock: the approver reads this reason before approving the paper again. */
const unlock = z.object({ reason: z.string().trim().min(1, "Write the reason.").max(500, "At most 500 characters.") }).strict();

/** The states a paper may move to: `next` from its lifecycle, less Issue until it is approved or once its file is closed. */
function transitionsOf(paper, next) {
  const states = Array.isArray(next) ? next : [];
  const p = paper || {};
  if (p.status !== "DRAFT" || (p.approval_state === "APPROVED" && !p.file_closed)) return states;
  return states.filter((s) => s !== "ISSUED");
}

// Named exports: see common.js.
exports.APPROVAL_STATES = APPROVAL_STATES;
exports.send = send;
exports.approval = approval;
exports.unlock = unlock;
exports.transitionsOf = transitionsOf;
