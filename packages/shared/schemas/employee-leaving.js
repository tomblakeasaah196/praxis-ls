"use strict";
/**
 * End Employment: the last day somebody works, why, and what goes with them
 * (Empower QA PEO-02, PAY-02, owner decision 22/12/2026).
 *
 * ── WHY THIS IS SHARED ─────────────────────────────────────────────────────
 *
 * The dialog offers the reasons and opens on one of them from a link
 * (`?end=employment&reason=DISMISSAL`, which Discipline uses), and the API
 * refuses a reason it does not know. The employee page then prints the reason
 * back from the stored code. Two copies of the list disagree, and the visible
 * failure is a dialog that opens on nothing, or a leaver whose page says
 * "MUTUAL_AGREEMENT".
 *
 * `employee.termination_reason` is free text and older rows hold sentences, so
 * `leavingReasonLabel` answers a code it knows with its words and anything else
 * as it is written.
 */

const { z } = require("zod");

const LEAVING_REASONS = Object.freeze([
  { code: "RESIGNATION", label: "Resignation" },
  { code: "END_OF_CONTRACT", label: "End of contract" },
  { code: "PROBATION_ENDED", label: "Probation not confirmed" },
  { code: "MUTUAL_AGREEMENT", label: "Mutual agreement" },
  { code: "DISMISSAL", label: "Dismissal" },
  { code: "REDUNDANCY", label: "Redundancy" },
  { code: "ABANDONMENT", label: "Left without notice" },
  { code: "RETIREMENT", label: "Retirement" },
  { code: "DEATH", label: "Death" },
  { code: "OTHER", label: "Other" },
]);
const LEAVING_REASON_CODES = LEAVING_REASONS.map((r) => r.code);

const isLeavingReason = (code) => LEAVING_REASON_CODES.includes(code);

/** The words for a stored reason: the list's, or the text as it was typed. */
function leavingReasonLabel(value) {
  if (value === null || value === undefined || value === "") return null;
  const known = LEAVING_REASONS.find((r) => r.code === value);
  return known ? known.label : String(value);
}

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Give the last working day");

/** POST /employees/:id/end-employment. Both boxes are ticked unless unticked. */
const endEmployment = z
  .object({
    last_day: day,
    reason: z.enum(LEAVING_REASON_CODES, { message: "Choose why they are leaving" }),
    note: z.string().trim().max(1000).optional().nullable(),
    close_login: z.boolean().optional().default(true),
    end_contract: z.boolean().optional().default(true),
  })
  .strict();

module.exports = { LEAVING_REASONS, LEAVING_REASON_CODES, isLeavingReason, leavingReasonLabel, endEmployment };
