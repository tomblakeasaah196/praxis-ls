/**
 * Whoever approves a paper last signs it (SIG-08, owner decision, 29/12/2026:
 * "approving every submitted document should get the signature, more like the
 * final approver in case there are several approvers in the chain").
 *
 * The transit order, the delivery note and the quotation sign inside their own
 * approval, because nothing is numbered before it. The papers below only had an
 * approval: signing one was left to somebody who thought of it, no screen
 * offered it, and the paper printed no code. Each is one line here.
 *
 *   confirm  the last approver says it is them, before anything is decided.
 *            Null for a paper that is not in the list, and in a company that
 *            does not sign in the app: it is approved as before.
 *   seal     their signature, once the approval has done its work: the invoice
 *            has its number by then. It answers whether the signature is there;
 *            the approval stands either way (paper-signature.js says why).
 *
 * The approvals engine asks both (workflow.service.actApproval). A record that
 * is approved on its own page, with no chain, asks them itself.
 *
 * Its approval and its signature are one transaction: a prefix listed here is
 * registered atomic (approver-signs.test.js holds it to that).
 */
"use strict";

const { paperSignature } = require("../../operations/_shared/paper-signature");
const factPapers = require("./fact-papers");

/** Why the last approver signs, as the company words it (Vault, signing reasons). */
const REASON = "REVIEWED_ACCEPTED";

/**
 * By the prefix its approval goes by; its signature goes by its document type.
 * `approved`: the states it stands in once it is approved. A paper of what has
 * already happened has none: its approval is its own (fact-papers.js).
 * `sentBack`: the state a refusal leaves it in, for one that is decided on its
 * own page. It has no effect until it is approved. `final`: a letter is not
 * corrected, so one that is refused stays refused and a new one is written.
 * `onPage`: nothing asks anybody to approve it, so it is signed on its own page
 * once it is out. The chain an advance may go through decides its write-off too,
 * which is no reason to sign the advance.
 */
const PAPERS = new Map([
  ["invoice", { docType: "FINAL_INVOICE", approved: ["ISSUED_LOCKED", "APPROVED_LOCKED", "POSTED_LOCKED"] }],
  ["credit_note", { docType: "CREDIT_NOTE", approved: ["POSTED_LOCKED"], sentBack: "DRAFT" }],
  ["bank_authorisation", { docType: "BANK_AUTHORISATION", approved: ["APPROVED"], sentBack: "REJECTED", final: true }],
  ["dunning_letter", { docType: "DUNNING_LETTER", approved: ["APPROVED"], sentBack: "REJECTED", final: true }],
  ["purchase_order", { docType: "PURCHASE_ORDER", approved: ["APPROVED_LOCKED", "PARTIAL", "RECEIVED", "PAID", "CLOSED"] }],
  ["purchase_request", { docType: "PURCHASE_REQUEST", approved: ["APPROVED", "ORDERED"] }],
  // Approved on their own screens, never through a chain.
  ["reconciliation", { docType: "BANK_RECONCILIATION", approved: ["APPROVED_LOCKED"] }],
  ["cash_count", { docType: "CASH_COUNT_SHEET", approved: ["APPROVED_LOCKED"] }],
  ["dossier_reconciliation", { docType: "RECONCILIATION_STATEMENT", approved: ["SETTLED"] }],
  ["deposit_invoice", { docType: "DEPOSIT_INVOICE", approved: ["ISSUED"], onPage: true }],
  ["regie_advance", { docType: "REGIE_ADVANCE", approved: ["ISSUED", "PARTIALLY_JUSTIFIED", "JUSTIFIED", "AGED_UNJUSTIFIED", "QUERIED"], onPage: true }],
  ["sop_document", { docType: "SOP_DOCUMENT", approved: ["IN_FORCE"], onPage: true }],
  ...[...factPapers.PAPERS.keys()].map((docType) => [docType.toLowerCase(), { docType }]),
].map(([prefix, paper]) => [
  prefix,
  { ...paper, signature: paperSignature({ docType: paper.docType, prefix: paper.docType.toLowerCase(), reason: REASON }) },
]));
const BY_TYPE = new Map([...PAPERS.values()].map((paper) => [paper.docType, paper]));

/** `invoice:<id>`, as the approvals name a record. */
function paperOf(entityRef) {
  const [prefix, id] = String(entityRef || "").split(":");
  const paper = PAPERS.get(prefix);
  return paper && id && !paper.onPage ? { ...paper, id } : null;
}

/** Does approving this record sign its paper, in a company that signs in the app? */
const signs = (entityRef) => Boolean(paperOf(entityRef));

async function confirm(client, entityRef, { actor = {}, proof = null, marks = null } = {}) {
  const paper = paperOf(entityRef);
  if (!paper) return null;
  const settled = await paper.signature.confirm(client, { id: paper.id, actor, proof });
  return settled ? { settled, marks } : null;
}

/** @returns {Promise<boolean|undefined>} undefined when nobody was asked to sign. */
async function seal(client, entityRef, { actor = {}, signing = null } = {}) {
  const paper = signing && signing.settled ? paperOf(entityRef) : null;
  if (!paper) return undefined;
  // The company whose paper it is: its seal is the one that may go on it.
  const { loadRecord } = require("../../documents/template/template.service");
  const record = await loadRecord(client, paper.docType, paper.id);
  return paper.signature.seal(client, { id: paper.id, entityId: record && record.entity_id, actor, ...signing });
}

/**
 * Approved, and nobody signed it for the company: before this rule, with no
 * approval chain set, or when the signature could not be put on it. Somebody who
 * can sign does it on the paper's own page.
 */
async function awaited(client, { docType, recordId, status, draft = false }) {
  const paper = BY_TYPE.get(docType);
  if (!paper || draft) return false;
  const approved = paper.approved ? paper.approved.includes(status) : await factPapers.mayBeSigned(client, docType, recordId);
  return approved && paper.signature.awaited(client, recordId);
}

/**
 * Where its approval stands, for its own page: Approve and Reject for whoever
 * decides it, and the reason of a refusal for whoever corrects it. Null when
 * there is nothing to say, or when it is decided somewhere else.
 */
async function standing(client, { docType, recordId, status }) {
  const paper = BY_TYPE.get(docType);
  if (!paper || !paper.sentBack) return factPapers.standing(client, docType, recordId);
  const last = await factPapers.lastTask(client, `${docType.toLowerCase()}:${recordId}`);
  if (last && last.status === "PENDING") return { state: "WAITING", counts: false };
  if (!last || last.status !== "REJECTED" || status !== paper.sentBack) return null;
  return { state: "REFUSED", counts: false, ...(paper.final ? { final: true } : {}), by: last.by, at: last.at, note: last.note || null };
}

module.exports = { PAPERS, REASON, signs, confirm, seal, awaited, standing };
