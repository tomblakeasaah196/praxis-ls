"use strict";
/**
 * Closing an operations file (MOD-29) and completing its milestones (MOD-31).
 *
 * Owner, 23/12/2026: opening a file starts its first milestone by itself, and
 * closing one looks at all of them. Anything still open needs a reason, and only
 * somebody with the right to close an unfinished file can close it. A milestone
 * that asks for a document is completed with it, or with a reason.
 *
 *   REASON_MIN       the shortest reason that says anything: "ok" is not one
 *   transition       a file moved along, with why when something is left open
 *   closing          which way a file is about to be closed
 *   report           whom the report of a file is for (OPS-3)
 *   supporting       the language of whoever downloads a file's supporting documents
 *   advance          a milestone moved along, with its document or why it has none,
 *                    and the next one it starts when the person said so
 *   stageDocument    the document a milestone asked for, added afterwards
 *   STAGE_EVENTS     what can complete a milestone by itself; the stage editor
 *                    offers these, and `dossier.completed` is the closing itself
 *   CHAIN_SEGMENTS   the parts a chain can be made of; the stage editor offers these
 */
const { z } = require("zod");

const REASON_MIN = 10;
const REASON_MAX = 1000;

const reason = z
  .string()
  .trim()
  .min(REASON_MIN, `Say why, in at least ${REASON_MIN} characters.`)
  .max(REASON_MAX, "At most 1,000 characters.");

/** Is this a reason, or somebody getting past the box? */
const isReason = (text) => reason.safeParse(typeof text === "string" ? text : "").success;

// DRAFT is not here: a draft leaves by being PROMOTED (its own route, which
// allocates the reference and enforces the service type's required fields) or
// cancelled. Letting it reach OPEN through the generic transition would skip
// both and leave a file holding a DRAFT- placeholder reference.
const transition = z.object({
  to: z.enum(["IN_PROGRESS", "COMPLETED", "CANCELLED"]),
  reason: reason.optional().nullable(),
});

const closing = z.object({ to: z.enum(["COMPLETED", "CANCELLED"]) });
/** The report of a file (OPS-3): whom it is for, and the language of whoever downloads it. */
const report = z.object({ for: z.enum(["us", "client"]), lang: z.enum(["en", "fr"]).optional() });
/** The supporting documents of a file in one download (BIL-04): the language of whoever asks. */
const supporting = z.object({ lang: z.enum(["en", "fr"]).optional() });

const advance = z.object({
  to: z.enum(["IN_PROGRESS", "DONE", "BLOCKED", "PENDING"]),
  evidence_vault_id: z.string().guid().optional().nullable(),
  evidence_missing_reason: reason.optional().nullable(),
  // The client may open this document from their portal. Nothing said, they may not.
  show_to_client: z.boolean().optional(),
  // Force majeure. Recorded alongside the measured variance, never instead of
  // it, so an excused delay is still a delay in the numbers.
  cause_reason_code: z.string().max(64).optional(),
  cause_note: z.string().max(500).optional(),
  // The one named beside "Start the next one", by id: what is started is what
  // the person read, whatever the chain has become since.
  start_next_id: z.string().guid().optional().nullable(),
});

const stageDocument = z.object({ evidence_vault_id: z.string().guid(), show_to_client: z.boolean().optional() }).strict();

const STAGE_EVENTS = Object.freeze([
  "transit_order.lodged",
  "delivery_note.issued",
  "delivery_note.delivered",
  "invoice.issued",
  "dossier.completed",
]);

// Named exports: see common.js.
exports.REASON_MIN = REASON_MIN;
exports.REASON_MAX = REASON_MAX;
exports.isReason = isReason;
exports.transition = transition;
exports.closing = closing;
exports.report = report;
exports.supporting = supporting;
exports.advance = advance;
exports.stageDocument = stageDocument;
exports.STAGE_EVENTS = STAGE_EVENTS;

// Every part a shipped chain uses: a chain the product ships must be one a
// company can edit and publish again.
exports.CHAIN_SEGMENTS = Object.freeze(["MAIN", "INBOUND", "MANDATE", "STEADY", "OUTBOUND", "RENEWAL"]);
