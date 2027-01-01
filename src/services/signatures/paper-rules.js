/**
 * What each signable paper asks for, by type: who has to sign before it is
 * final, and how a signed one is corrected (SIG-01, SIG-03). Pure: no SQL.
 *
 * Owner decision D4 (26/12/2026): a signed paper is locked, whatever its type.
 * A correction is a new version that everybody signs again. The same rule for
 * every company; nothing here is a setting.
 *
 *   record    the table its record is in, and its key, for the two below.
 *   draft     its record has a DRAFT state. A draft is not signed: it still
 *             changes, and it carries no check code (owner decision D5).
 *   approved  approving its draft fixes what it says and signs it, before it is
 *             sent (QUO-7): approved and numbered, it is no longer a draft here.
 *   sides     "BOTH" when the paper binds two parties: with only ours on it, it
 *             waits for theirs. Every other type is final when nobody is still
 *             being asked.
 *   until     the states its record must have reached, for a paper that goes on
 *             filling in after a signature: a budget has three to collect, a
 *             cash request prints its payments.
 *   approval  the reason its last approver signs under, for a paper that goes
 *             through hands before it is approved. Sent back before that, it
 *             was never a signed paper: the seals of its steps are replaced,
 *             and it stays the version it is.
 *   numbered  it gets its number on being issued, so it is not signed without
 *             one: the number would be one nobody signed.
 *   says      it prints its version in its own words; the others have it under
 *             their number.
 *   door      how a signed one is corrected. CORRECT is Correct This Paper: the
 *             same record, back to draft, as the next version. The others are
 *             the way the paper already had, and it ends the version as well.
 */
"use strict";

const { AppError } = require("../../utils/errors");
const { eachPaper } = require("./record-papers");

const RULES = new Map(Object.entries({
  FINAL_INVOICE: { record: ["invoice", "invoice_id"], draft: true, numbered: true, door: "CREDIT_NOTE" },
  PROFORMA_ADVANCE: { door: "REFUND" },
  QUOTATION: { record: ["quotation", "quotation_id"], draft: true, approved: true, numbered: true, says: true, door: "REVISE" },
  PURCHASE_ORDER: { record: ["purchase_order", "po_id"], draft: true, door: "UNLOCK" },
  PURCHASE_REQUEST: { record: ["purchase_request", "pr_id"], draft: true, numbered: true, door: "NONE" },
  DELIVERY_NOTE: { record: ["delivery_note", "delivery_note_id"], draft: true, numbered: true, sides: "BOTH", door: "CORRECT" },
  TRANSIT_ORDER: { record: ["transit_order", "transit_order_id"], draft: true, numbered: true, sides: "BOTH", door: "CORRECT" },
  EMPLOYMENT_CONTRACT: {
    record: ["hr_contract", "hr_contract_id"], draft: true, numbered: true, door: "AMENDMENT",
    until: { column: "status", states: ["SIGNED", "ENDED"] },
  },
  COSTING: {
    record: ["costing", "costing_id"], draft: true, approval: "APPROVED_DISPATCH", door: "UNLOCK",
    until: { column: "status", states: ["APPROVED_LOCKED", "UNLOCK_REQUESTED"] },
  },
  CASH_REQUEST: {
    record: ["cash_request", "cash_request_id"], draft: true, approval: "APPROVED_PAYMENT", door: "REJECT",
    until: { column: "status", states: ["DISBURSED", "CLOSED_SHORT", "JUSTIFIED"] },
  },
  // Paid, then received: the page says when, and by whom, once it is.
  CASH_PAYMENT_RECEIPT: {
    record: ["cash_request_payment", "cash_request_payment_id"], door: "NONE",
    until: { column: "received_at", states: null },
  },
  PAYSLIP: { door: "CANCEL_RUN" },
  SALARY_ADVANCE_AGREEMENT: { door: "NONE" },
  ACCOUNT_OPENING: { says: true, door: "SEND_BACK" },
  ...eachPaper((paper) => paper.rule),
}));

/** What the refusal tells the reader to do. One plain sentence each. */
const WAYS = {
  CORRECT: "Use Correct This Paper to make the next version.",
  REVISE: "Use Revise to make the next version.",
  UNLOCK: "Use Request Unlock to make the next version.",
  REJECT: "Reject it with the reason, then open it again as a draft.",
  CREDIT_NOTE: "Correct it with a credit note.",
  REFUND: "Refund it, then record the right one.",
  AMENDMENT: "Make an amendment to the contract.",
  CANCEL_RUN: "Cancel the payroll run, correct it and validate it again.",
  SEND_BACK: "Send it back to the applicant to correct.",
  NEW_VERSION: "Use New Version to write the next one.",
  NONE: "What was signed stays as it is.",
};

/** The papers that print what the client noted as they signed (DEL-05). */
const TAKES_COMMENTS = new Set(["DELIVERY_NOTE"]);
const takesComments = (docType) => TAKES_COMMENTS.has(docType);

const ruleOf = (docType) => RULES.get(String(docType || "").toUpperCase()) || null;
const doorOf = (docType) => (ruleOf(docType) || { door: "NONE" }).door;

/** `transit_order:<uuid>`: a paper as its signatures and the Library name it. */
const refOf = (docType, recordId) => `${String(docType).toLowerCase()}:${recordId}`;
function split(entityRef) {
  const [prefix, ...rest] = String(entityRef || "").split(":");
  return { docType: prefix.toUpperCase(), recordId: rest.join(":") };
}

/**
 * Where a paper stands, from what is on record.
 *
 *   UNSIGNED  nobody has signed it, or its signatures were withdrawn.
 *   FILED     its signed file is in the Library and holds every signature.
 *   WAITING   somebody is still being asked, a side has not signed, or its
 *             record has not reached its last state.
 *   OLD       signed before signed files were kept (15950). Its file is made by
 *             scripts/ops/file-signed-papers.js, never in passing.
 *   READY     the last person has signed: its file is to be made.
 *
 * @param {{ signatures: object[], asked: boolean, reached: boolean, file: object|null, whole: (sig: object) => boolean }} s
 */
function standing(docType, { signatures, asked, reached, file, whole }) {
  const rule = ruleOf(docType);
  if (!rule || !signatures.length) return "UNSIGNED";
  if (file && file.sealed_at && signatures.every((x) => inFile(x, file))) return "FILED";
  if (asked || !reached) return "WAITING";
  if (rule.sides === "BOTH" && !(signatures.some(theirs) && !signatures.every(theirs))) return "WAITING";
  if (!signatures.some((x) => !x.artifact_hash && whole(x))) return "OLD";
  return "READY";
}

/** Did its last approver sign it, or is it a paper that is final without one (`approval`)? */
function wasApproved(docType, signatures) {
  const { approval } = ruleOf(docType) || {};
  return !approval || signatures.some((s) => s.sign_reason === approval);
}

const theirs = (sig) => sig.party === "EXTERNAL";

/** Is this signature on that file? A hand-signed one keeps its scan, so it goes by when it came back. */
const inFile = (sig, file) => (sig.assurance_level === "WET"
  ? new Date(sig.signed_at) <= new Date(file.sealed_at)
  : sig.document_vault_id === file.doc_id && sig.artifact_hash === file.content_hash);

/** The two refusals. `asked`: nobody signed yet, but the link is out. */
function refusal(docType, { signed }) {
  if (signed) {
    return new AppError("PAPER_SIGNED", `This paper is signed, so it cannot be changed. ${WAYS[doorOf(docType)]}`, 409, { door: doorOf(docType) });
  }
  return new AppError(
    "PAPER_OUT_FOR_SIGNATURE",
    "This paper is out for signature, so it cannot be changed. Cancel the signing request first.",
    409, { door: "CANCEL_REQUEST" },
  );
}

/** A draft is not signed (`draft`), nor a paper with no number yet (`numbered`). */
function assertIssued(docType, { draft, number }) {
  const rule = ruleOf(docType);
  if (!rule || (!draft && (!rule.numbered || number))) return;
  throw new AppError("PAPER_IS_DRAFT", "This paper is still a draft. It can be signed once it is issued.", 409);
}

module.exports = { RULES, WAYS, takesComments, ruleOf, doorOf, refOf, split, standing, wasApproved, inFile, refusal, assertIssued };
