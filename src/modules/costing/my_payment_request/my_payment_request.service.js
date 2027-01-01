/**
 * My payment requests (Transact restructure §8, TRX-70 to TRX-73).
 *
 * The person signed in raises, follows and answers for their OWN payment
 * requests from My Workspace › My Requests, with no MOD-49 grant: raising a
 * request is asking, and the approval chain is the control (§8). Finance's
 * queue still sees every request (§4).
 *
 * ── ONE SERVICE, NOT TWO ───────────────────────────────────────────────────
 *
 * Every write here is `cash_request.service`, called exactly as Finance's
 * routes call it. This file adds only what self-service needs on top:
 *
 *   1. WHOSE. The requester is the session's user, always. A request that is
 *      not theirs answers 404, never 403, so the endpoint cannot be used to
 *      learn which ids exist.
 *   2. WHAT KIND. A person raises MANUAL_ADMIN (an overhead request) or
 *      MANUAL_OPS on a file they work on (my_payment_request.repo). The cash
 *      advance flag and the costing are not theirs to set: Finance decides the
 *      first before approval (TRX-31), and the file decides the second.
 *   3. WHICH STEPS. A requester submits, reopens what came back rejected,
 *      acknowledges the cash they took and justifies their own spend. Every
 *      decision (validate, approve, reject, disburse, settle short) stays on
 *      the Finance routes and their grants.
 */
"use strict";

const crService = require("../cash_request/cash_request.service");
const crRepo = require("../cash_request/cash_request.repo");
const costingService = require("../costing/costing.service");
const repo = require("./my_payment_request.repo");
const { AppError } = require("../../../utils/errors");

const notFound = () => new AppError("NOT_FOUND", "Payment request not found", 404);
const same = (a, b) => !!a && !!b && String(a).toLowerCase() === String(b).toLowerCase();

/** The request, if it is this person's; otherwise the same 404 as no request. */
async function own(client, userId, id) {
  if (!userId) throw notFound();
  const cr = await crRepo.getCR(client, id);
  if (!cr || !same(cr.requested_by, userId)) throw notFound();
  return cr;
}

/** A file the person may raise an operations request on, or a refusal that says why. */
async function assertMyFile(client, userId, dossierId) {
  if (!dossierId) throw new AppError("OPS_CONTEXT_REQUIRED", "Choose the operations file this money is for", 422);
  if (!(await repo.worksOn(client, userId, dossierId))) {
    throw new AppError(
      "NOT_YOUR_FILE",
      "You can raise an operations request only on a file you work on. Ask Finance to raise it for you.",
      403,
    );
  }
}

/** The file's live costing, if it has one: what an operations request draws on. */
async function costingOf(client, dossierId) {
  const g = await costingService.gate(client, { dossierId });
  return (g && g.costing && g.costing.costing_id) || null;
}

/** My requests, newest first. Only status and stage filters are read from the query. */
async function list(client, userId, q = {}) {
  if (!userId) return [];
  return crRepo.list(client, {
    status: q.status, stage: q.stage, limit: q.limit, offset: q.offset,
    requested_by: userId,
  });
}

/** The figures over my requests: the same counters as Finance's strip, mine only. */
async function kpis(client, userId) {
  if (!userId) return null;
  return crRepo.kpis(client, { requested_by: userId });
}

const files = async (client, userId, q = {}) => (userId ? repo.filesFor(client, userId, q) : []);

/** Where a file's budget has got to, for a file I work on (the form's costing panel). */
async function gate(client, userId, dossierId) {
  await assertMyFile(client, userId, dossierId);
  return costingService.gate(client, { dossierId });
}

async function get(client, userId, id) {
  await own(client, userId, id);
  return crService.get(client, id);
}

/** The budget ledger my request is measured against, leaving my request out. */
async function budget(client, userId, id) {
  const cr = await own(client, userId, id);
  if (!cr.costing_id) return null;
  return costingService.budget(client, cr.costing_id, { excludeCashRequestId: id });
}

async function create(client, actor, b) {
  const userId = actor && actor.user_id;
  if (!userId) throw new AppError("AUTH_REQUIRED", "Sign in to raise a payment request", 401);
  const category = String(b.category || "OPS").toUpperCase();
  let costingId = null;
  if (category === "OPS") {
    await assertMyFile(client, userId, b.dossier_id);
    costingId = await costingOf(client, b.dossier_id);
  }
  return crService.createDraft(client, {
    dossierId: category === "OPS" ? b.dossier_id : null,
    costingId,
    requestedBy: userId,
    lines: b.lines || [],
    beneficiary: b.beneficiary,
    category,
    costCenter: b.cost_center,
    overheadJustification: b.overhead_justification,
    remarks: b.remarks,
    disbursementMethod: b.disbursement_method,
    disbursementDetails: b.disbursement_details,
    currency: b.currency,
    exchangeRateToXaf: b.exchange_rate_to_xaf,
    actor,
  });
}

/** The context fields a requester may change on their draft (the file is fixed once raised). */
const PATCHABLE = ["beneficiary", "cost_center", "overhead_justification", "remarks", "disbursement_method", "disbursement_details", "currency", "exchange_rate_to_xaf"];

async function update(client, actor, id, b) {
  await own(client, actor && actor.user_id, id);
  const patch = {};
  for (const k of PATCHABLE) if (b[k] !== undefined) patch[k] = b[k];
  return crService.updateDraft(client, { id, lines: b.lines || null, patch, actor });
}

async function importCosting(client, actor, id) {
  await own(client, actor && actor.user_id, id);
  return crService.importCostingLines(client, { id, actor });
}

/** Submit my draft, or reopen my rejected request. Nothing else moves from here. */
async function transition(client, actor, id, b) {
  await own(client, actor && actor.user_id, id);
  if (b.to !== "SUBMITTED" && b.to !== "DRAFT") {
    throw new AppError("NOT_YOURS_TO_DECIDE", "Finance validates, approves and pays a request. You can submit it or reopen it.", 403);
  }
  return crService.transition(client, {
    id, to: b.to, entityId: b.entity_id || null, date: b.date || null,
    overBudgetReason: b.over_budget_reason || null, actor,
  });
}

/** I took this instalment: the third signature on the voucher, in my own name. */
async function acknowledge(client, actor, id, paymentId) {
  await own(client, actor && actor.user_id, id);
  return crService.acknowledgeReceipt(client, { id, paymentId, ackKind: "IN_APP", actor });
}

/**
 * I account for what I spent. I SUBMIT it, with a receipt per line I spent on,
 * and Finance checks it before anything posts (15570): the person who spent
 * the money is never the one who says the spending is justified.
 */
async function justify(client, actor, id, b) {
  await own(client, actor && actor.user_id, id);
  return crService.submitJustification(client, { id, lines: b.lines || [], actor });
}

/** A receipt for my own request, filed before I submit its justification. */
async function receipt(client, actor, id, { file, slug }) {
  await own(client, actor && actor.user_id, id);
  return crService.attachReceipt(client, { id, file, slug, actor });
}

module.exports = {
  list, kpis, files, gate, get, budget, create, update, importCosting, transition, acknowledge, justify, receipt,
  // For the tests: the two rules this file exists for.
  own, assertMyFile,
};
