/**
 * Purchase request (MOD-62) — the requisition that precedes a PO.
 * Lifecycle: createDraft → submit → approve → ORDERED, once its orders cover all
 * of it (BIL-13, `followOrders`). One request can give several orders. Refused, it
 * is a draft again, with the reason, and is corrected and sent again. It takes its
 * number when it is approved (D1); until then it goes by who asked and what for
 * (shared/records/unnumbered-paper.js). All SQL is in the repo.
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
const { refusalOf } = require("../../../services/workflow/refusal");
const { emitEvent, audit } = require("../../../shared/events/emit");
const { atomically } = require("../../../shared/db/tx");
const { sameList } = require("../../../shared/db/query-helpers");
const { ordersOf } = require("../order-goods");
const { AppError } = require("../../../utils/errors");

const ref = (id) => "purchase_request:" + id;
// Read when used: the signature engine loads the request back through its template.
const approverSigns = () => require("../../vault/document_signature/approver-signs");
const signedPapers = () => require("../../vault/document_signature/signed_paper.service");

/** Its lines, as they are written. One with no item says nothing to buy, so it is left out. */
async function writeLines(client, id, lines) {
  for (const l of lines || []) {
    if (!l || !l.dictionary_item_id) continue;
    await repo.insertLine(client, { pr_id: id, dictionary_item_id: l.dictionary_item_id, label: l.label || null, qty: Number(l.qty) || 1, unit_price: Number(l.unit_price) || 0 });
  }
}

const createDraft = (client, { requestedBy = null, department = null, scopeId = null, justification = null, lines = [], actor = {} }) => atomically(client, async () => {
  // scope_id is the department reference; `department` rides along as the
  // display snapshot documents print (0490, same pattern as line-item labels).
  const pr = await repo.insertPR(client, { requested_by: requestedBy || actor.user_id || null, department, scope_id: scopeId, justification, status: "DRAFT" });
  await writeLines(client, pr.pr_id, lines);
  await audit(client, { actorUserId: actor.user_id || null, action: events.CREATED, moduleKey: events.MODULE, entityRef: ref(pr.pr_id), after: pr });
  return pr;
});

/** The request as it stands, held until the caller's transaction ends: two people who decide it at once take turns. */
async function held(client, id) {
  const pr = await repo.lockPR(client, id);
  if (!pr) throw new AppError("NOT_FOUND", "Purchase request not found", 404);
  return pr;
}

/** What may be written again on a draft, by the name the body gives it. */
const WRITTEN = ["department", "scope_id", "justification"];

/**
 * Written again before it is sent, or after it came back: whoever asked corrects
 * it and sends it again. The lines given replace the ones it had.
 */
const updateDraft = (client, { id, patch = {}, lines = null, actor = {}, scopeIds = null }) => atomically(client, async () => {
  const before = await held(client, id);
  // The part of the company the writer is held to, as on the list; what they asked for is theirs wherever it is.
  if (scopeIds && before.scope_id && !scopeIds.includes(before.scope_id) && !sameUser(before.requested_by, actor.user_id)) throw notYours();
  if (before.status !== "DRAFT") throw new AppError("LOCKED", "This purchase request was sent, so it cannot be changed. It can be once it is sent back.", 422);
  await signedPapers().assertEditable(client, "PURCHASE_REQUEST", id);
  const fields = Object.fromEntries(WRITTEN.filter((k) => patch[k] !== undefined).map((k) => [k, patch[k]]));
  const after = Object.keys(fields).length ? await repo.updatePR(client, id, fields) : before;
  if (Array.isArray(lines)) {
    await repo.deleteLines(client, id);
    await writeLines(client, id, lines);
  }
  await audit(client, { actorUserId: actor.user_id || null, action: events.UPDATED, moduleKey: events.MODULE, entityRef: ref(id), before, after: lines ? { ...after, lines } : after });
  return after;
});

const transition = (client, move) => atomically(client, () => take(client, move));

/** The step itself, with the request held: where it stands is read again here, and only then does it take a number. */
async function take(client, { id, to, reason = null, entityId = null, date = null, actor = {}, viaChain = false, proof = null, marks = null }) {
  const pr = await held(client, id);
  assertTransition(pr.status, to);
  const because = String(reason || "").trim();
  if (to === "DRAFT" && !because) {
    throw new AppError("REASON_REQUIRED", "Say why this purchase request is refused.", 422, { reason: ["required"] });
  }
  // Deciding directly while a chain is live would skip it (W4).
  if (to === "APPROVED" || to === "DRAFT") await assertNoPendingChain(client, ref(id), { viaChain, what: "purchase request" });
  if (to === "DRAFT") return sentBack(client, { before: pr, reason: because, actor });
  // Approved on the request itself, with no chain: the same person signs it.
  const signing = to === "APPROVED" && !viaChain ? await approverSigns().confirm(client, ref(id), { actor, proof, marks }) : null;
  let updated = await repo.setStatus(client, id, to);
  // Its number is given once, when it is approved, and kept for life (D1). One
  // submitted before that rule has its own already. No screen says for which
  // company it is: it is the requester's.
  const company = to === "APPROVED" && !pr.doc_number ? entityId || (await repo.companyOf(client, id)) : null;
  if (company) {
    const { number } = await numbering.allocate(client, { moduleKey: events.MODULE, entityId: company, date: date || null });
    updated = await repo.setDocNumber(client, id, number);
  }
  // Filed when it is sent, and again once its number is on it.
  if (to === "SUBMITTED" || company) await documents.capture(client, { entityRef: ref(id), docType: "PURCHASE_REQUEST", status: "PENDING" });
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
  if (to === "APPROVED") await decisions.settle(client, ref(id), { approved: true, actor, notifyRequester: !viaChain });
  await emitEvent(client, { eventTypeKey: events.transition(to), moduleKey: events.MODULE, entityRef: ref(id), actorUserId: actor.user_id || null });
  await audit(client, { actorUserId: actor.user_id || null, action: events.transition(to), moduleKey: events.MODULE, entityRef: ref(id), after: updated });
  const signed = await approverSigns().seal(client, ref(id), { actor, signing });
  return signed === undefined ? updated : { ...updated, signed };
}

/**
 * Refused: a draft again, with the reason, so that whoever asked corrects it and
 * sends it again. It was Rejected for good before, and had to be written again
 * from nothing.
 */
async function sentBack(client, { before, reason, actor, viaChain = false }) {
  const id = before.pr_id;
  const after = await repo.setStatus(client, id, "DRAFT");
  await decisions.settle(client, ref(id), { approved: false, actor, note: reason, notifyRequester: !viaChain });
  // Somebody may have signed it while it waited: it can be corrected all the same.
  await signedPapers().end(client, { entityRef: ref(id), reason, actor });
  await emitEvent(client, { eventTypeKey: events.REJECTED, moduleKey: events.MODULE, entityRef: ref(id), actorUserId: actor.user_id || null });
  await audit(client, {
    actorUserId: actor.user_id || null, action: events.REJECTED, moduleKey: events.MODULE, entityRef: ref(id),
    before: { status: before.status }, after: { status: after.status, reason },
  });
  return after;
}

/** Its approval chain refused it. One decided meanwhile is left as it is. */
async function rejectedByChain(client, { id, actor }) {
  const pr = await repo.lockPR(client, id);
  if (!pr || pr.status !== "SUBMITTED") return null;
  const said = await refusalOf(client, ref(id));
  return sentBack(client, { before: pr, reason: (said && said.note) || null, actor: actor || {}, viaChain: true });
}

/** Who refused it, when and why, for one that came back (or was refused for good, before it could be corrected). */
const whyRefused = async (client, pr) => (["DRAFT", "REJECTED"].includes(pr.status) ? refusalOf(client, ref(pr.pr_id)) : null);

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
// rejected one sends it back — so the central Approvals inbox and the procurement
// queue can't disagree about the same document.
onApproved.register("purchase_request", (client, { id, actor }) =>
  transition(client, { id, to: "APPROVED", actor: actor || {}, viaChain: true }), { atomic: true });
onApproved.registerReject("purchase_request", rejectedByChain);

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
  return {
    ...shown, ref: pr.doc_number || null, lines: await repo.listLines(client, id),
    asked_by: await repo.askedBy(client, id), refusal: await whyRefused(client, pr),
  };
}

function createMine(client, { department = null, scopeId = null, justification = null, lines = [], actor = {} }) {
  if (!actor.user_id) throw new AppError("AUTH_REQUIRED", "Sign in to ask for a purchase", 401);
  return createDraft(client, { requestedBy: actor.user_id, department, scopeId, justification, lines, actor });
}

/** Write my draft again, or correct one that came back. */
async function updateMine(client, { id, patch = {}, lines = null, actor = {} }) {
  await ownPR(client, actor.user_id, id);
  return updateDraft(client, { id, patch, lines, actor });
}

/** Send my draft for approval. The only move a requester makes from here. */
async function submitMine(client, { id, actor = {} }) {
  await ownPR(client, actor.user_id, id);
  return transition(client, { id, to: "SUBMITTED", actor });
}

module.exports = { createDraft, updateDraft, transition, whyRefused, assertOrderable, followOrders, toOrder, get, list, listMine, getMine, createMine, updateMine, submitMine, ownPR };
