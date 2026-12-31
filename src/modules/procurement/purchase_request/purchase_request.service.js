/**
 * Purchase request (MOD-62) — the requisition that precedes a PO.
 * Lifecycle: createDraft → submit → approve/reject → ORDERED, once its orders
 * cover all of it (BIL-13, `followOrders`). One request can give several orders.
 * Numbered + captured on submit. All SQL is in the repo.
 */
"use strict";

const decisions = require("../../../services/workflow/decisions");
const repo = require("./purchase_request.repo");
const events = require("./purchase_request.events");
const { assertTransition } = require("./purchase_request.rules");
const numbering = require("../../../services/documents/numbering.service");
const documents = require("../../../services/documents/document.service");
const executor = require("../../../services/workflow/executor");
const onApproved = require("../../../services/workflow/on-approved");
const { assertNoPendingChain } = require("../../../services/workflow/pending-guard");
const { emitEvent, audit } = require("../../../shared/events/emit");
const { atomically } = require("../../../shared/db/tx");
const { sameList } = require("../../../shared/db/query-helpers");
const { ordersOf } = require("../order-goods");
const { AppError } = require("../../../utils/errors");

const ref = (id) => "purchase_request:" + id;
// Read when used: the signature engine loads the request back through its template.
const approverSigns = () => require("../../vault/document_signature/approver-signs");

async function createDraft(client, { requestedBy = null, department = null, scopeId = null, justification = null, lines = [], actor = {} }) {
  await client.query("BEGIN");
  try {
    // scope_id is the department reference; `department` rides along as the
    // display snapshot documents print (0490, same pattern as line-item labels).
    const pr = await repo.insertPR(client, { requested_by: requestedBy || actor.user_id || null, department, scope_id: scopeId, justification, status: "DRAFT" });
    for (const l of lines || []) {
      if (!l || !l.dictionary_item_id) continue;
      await repo.insertLine(client, { pr_id: pr.pr_id, dictionary_item_id: l.dictionary_item_id, label: l.label || null, qty: Number(l.qty) || 1, unit_price: Number(l.unit_price) || 0 });
    }
    await audit(client, { actorUserId: actor.user_id || null, action: events.CREATED, moduleKey: events.MODULE, entityRef: ref(pr.pr_id), after: pr });
    await client.query("COMMIT");
    return pr;
  } catch (err) { await client.query("ROLLBACK"); throw err; }
}

/** Reaching one of these, a request has its number. */
const NUMBERED = new Set(["SUBMITTED", "APPROVED"]);

async function transition(client, { id, to, reason = null, entityId = null, date = null, actor = {}, viaChain = false, proof = null, marks = null }) {
  const pr = await repo.getPR(client, id);
  if (!pr) throw new AppError("NOT_FOUND", "Purchase request not found", 404);
  assertTransition(pr.status, to);
  // Refused here, whoever asked reads why. On a chain, the reason is on the chain's own answer.
  const because = to === "REJECTED" ? String(reason || "").trim() : "";
  if (to === "REJECTED" && !viaChain && !because) {
    throw new AppError("REASON_REQUIRED", "Say why this purchase request is refused.", 422, { reason: ["required"] });
  }
  // Deciding directly while a chain is live would skip it (W4). Before the
  // transaction, so the refusal does not open one and roll it back.
  if (to === "APPROVED" || to === "REJECTED") {
    await assertNoPendingChain(client, ref(id), { viaChain, what: "purchase request" });
  }
  return atomically(client, async () => {
    // Approved on the request itself, with no chain: the same person signs it.
    const signing = to === "APPROVED" && !viaChain ? await approverSigns().confirm(client, ref(id), { actor, proof, marks }) : null;
    let updated = await repo.setStatus(client, id, to);
    // No screen says for which company it is, so most were never numbered and
    // printed as drafts for good: it is the requester's. One submitted before
    // this takes its number when it is approved.
    const company = NUMBERED.has(to) && !pr.doc_number ? entityId || (await repo.companyOf(client, id)) : null;
    if (company) {
      const { number } = await numbering.allocate(client, { moduleKey: events.MODULE, entityId: company, date: date || null });
      updated = await repo.setDocNumber(client, id, number);
      await documents.capture(client, { entityRef: ref(id), docType: "PURCHASE_REQUEST", status: "PENDING" });
    }
    if (to === "SUBMITTED") {
      // Open the tenant's configurable approval chain (bound to pr.submitted,
      // registered in 0491). A purchase request is literally a request for
      // approval to buy something, and this module was the only such document
      // that never opened a chain — it had APPROVED/REJECTED states and an
      // "Approved" KPI, but submitting notified nobody and created no task.
      //
      // Amount is the sum of the request's lines, so threshold routing works the
      // same way it does for a PO. Null when there are no lines, which — since
      // W10 — means "needs the most scrutiny", not "skip approval".
      const lines = await repo.listLines(client, id);
      const total = lines.reduce((n, l) => n + (Number(l.qty) || 0) * (Number(l.unit_price) || 0), 0);
      await executor.start(client, {
        eventTypeKey: "pr.submitted",
        entityRef: ref(id),
        amountXaf: lines.length ? total : null,
        actorUserId: actor.user_id || null,
        // No chain: Approve on the request decides it, on the list meanwhile.
        fallback: { moduleKey: events.MODULE, label: "Purchase request approval" },
      });
    }
    if (to === "APPROVED" || to === "REJECTED") {
      await decisions.settle(client, ref(id), { approved: to === "APPROVED", actor, note: because || null, notifyRequester: !viaChain });
    }
    await emitEvent(client, { eventTypeKey: events.transition(to), moduleKey: events.MODULE, entityRef: ref(id), actorUserId: actor.user_id || null });
    await audit(client, { actorUserId: actor.user_id || null, action: events.transition(to), moduleKey: events.MODULE, entityRef: ref(id), after: because ? { ...updated, reason: because } : updated });
    const signed = await approverSigns().seal(client, ref(id), { actor, signing });
    return signed === undefined ? updated : { ...updated, signed };
  });
}

/* ── The orders it gives (BIL-13) ─────────────────────────────────────────── */

/** An order is made from an approved request. Locked, so two orders made at once each see the other. */
async function assertOrderable(client, id) {
  const pr = await repo.lockPR(client, id);
  if (!pr) throw new AppError("NOT_FOUND", "Purchase request not found", 404, { pr_id: ["invalid"] });
  if (pr.status === "ORDERED") throw new AppError("REQUEST_ORDERED", "Everything on this purchase request is already ordered.", 422, { pr_id: ["invalid"] });
  if (pr.status !== "APPROVED") throw new AppError("REQUEST_NOT_APPROVED", "This purchase request is not approved, so nothing can be ordered from it yet.", 422, { pr_id: ["invalid"] });
}

/**
 * One of its orders was made, changed or cancelled: it is Ordered once they
 * cover all of it, and goes back to Approved when something is left to order
 * again. Called by the order, inside its transaction.
 */
async function followOrders(client, id, { actor = {} } = {}) {
  const pr = await repo.lockPR(client, id);
  if (!pr || !["APPROVED", "ORDERED"].includes(pr.status)) return;
  const { state } = (await ordersOf(client, [id])).get(id);
  if (state === "ALL" && pr.status === "APPROVED") await transition(client, { id, to: "ORDERED", actor });
  if (state !== "ALL" && pr.status === "ORDERED") {
    const after = await repo.setStatus(client, id, "APPROVED");
    await audit(client, { actorUserId: actor.user_id || null, action: events.UPDATED, moduleKey: events.MODULE, entityRef: ref(id), before: pr, after });
  }
}

/** Each with the orders it gave and how much of it they cover (`order_state`). */
async function withOrders(client, rows) {
  const by = await ordersOf(client, rows.map((r) => r.pr_id));
  return rows.map((r) => ({ ...r, orders: by.get(r.pr_id)?.orders ?? [], order_state: by.get(r.pr_id)?.state ?? "NONE" }));
}

/** The approved requests with something left to order, each with its lines and what is left of them, for the form that makes an order. */
async function toOrder(client, { id = null, q = null, limit = null, offset = 0 } = {}, scopeIds = null) {
  const rows = await repo.listToOrder(client, { id, q, limit, offset }, scopeIds);
  const by = await ordersOf(client, rows.map((r) => r.pr_id));
  return rows.map((r) => ({ ...r, lines: by.get(r.pr_id).lines, order_state: by.get(r.pr_id).state }));
}

async function get(client, id) {
  const pr = await repo.getPR(client, id);
  if (!pr) return null;
  const { state, orders, lines } = (await ordersOf(client, [id])).get(id);
  return { ...pr, lines, orders, order_state: state };
}
// scopeIds threads the caller's organigramme closure through to the repo, which
// narrows the list to their part of the company (audit finding A2). Null =
// unrestricted, which is every caller with no scope assignment.
async function list(client, q, scopeIds = null) {
  const requests = await repo.listPR(client, q, scopeIds);
  return sameList(requests, await withOrders(client, requests));
}

// A cleared approval chain approves the request (BUILD_CONVENTIONS §2/§5), and a
// rejected one rejects it — so the central Approvals inbox and the procurement
// queue can't disagree about the same document.
onApproved.register("purchase_request", (client, { id, actor }) =>
  transition(client, { id, to: "APPROVED", actor: actor || {}, viaChain: true }), { atomic: true });
onApproved.registerReject("purchase_request", (client, { id, actor }) =>
  transition(client, { id, to: "REJECTED", actor: actor || {}, viaChain: true }));

/* ── My purchase requests (My Workspace › My Requests, TRX-72) ─────────────
 *
 * Anyone signed in may ask for a purchase and follow what they asked for: a
 * request is asking, and the approval chain is the control (Transact
 * restructure §8). The requester is always the session's user; a request that
 * is not theirs answers 404, as if it did not exist. Approving, rejecting and
 * ordering stay on the Procurement routes and MOD-62.
 */
const notYours = () => new AppError("NOT_FOUND", "Purchase request not found", 404);
const sameUser = (a, b) => !!a && !!b && String(a).toLowerCase() === String(b).toLowerCase();

async function ownPR(client, userId, id) {
  if (!userId) throw notYours();
  const pr = await repo.getPR(client, id);
  if (!pr || !sameUser(pr.requested_by, userId)) throw notYours();
  return pr;
}

const listMine = async (client, userId, q = {}) => (userId ? withOrders(client, await repo.listMine(client, userId, q)) : []);

async function getMine(client, userId, id) {
  const pr = await ownPR(client, userId, id);
  const [shown] = await withOrders(client, [pr]);
  return { ...shown, ref: pr.doc_number || null, lines: await repo.listLines(client, id) };
}

function createMine(client, { department = null, scopeId = null, justification = null, lines = [], actor = {} }) {
  if (!actor.user_id) throw new AppError("AUTH_REQUIRED", "Sign in to ask for a purchase", 401);
  return createDraft(client, { requestedBy: actor.user_id, department, scopeId, justification, lines, actor });
}

/** Send my draft for approval. The only move a requester makes from here. */
async function submitMine(client, { id, entityId = null, date = null, actor = {} }) {
  await ownPR(client, actor.user_id, id);
  return transition(client, { id, to: "SUBMITTED", entityId, date, actor });
}

module.exports = { createDraft, transition, assertOrderable, followOrders, toOrder, get, list, listMine, getMine, createMine, submitMine, ownPR };
