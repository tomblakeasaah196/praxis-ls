/**
 * Purchase order (MOD-60, KB §8.5) — made from an approved purchase request,
 * which it names, or with the reason it has none (BIL-13).
 * Lifecycle: createDraft → updateDraft → issue (lock+capture) → approve (number),
 * then paid and received in either order, whole or in parts, and it closes when
 * all of it arrived and all of it is paid (`standing`). It is paid by a payment request and received by a goods receipt, never
 * from here (`recordPayment`, `recordReceipt`). All SQL is in the repo.
 */
"use strict";

const repo = require("./purchase_order.repo");
const orderMoney = require("../order-money");
const { goodsOf } = require("../order-goods");
const events = require("./purchase_order.events");
const { assertTransition, movesOf, comesFrom, computeTotals, netPayable, dueOn, UNLOCK_FLOW, PAYABLE, OPEN, poPayState } = require("./purchase_order.rules");
const { emitEvent, audit, resolveActorId } = require("../../../shared/events/emit");
const numbering = require("../../../services/documents/numbering.service");
const documents = require("../../../services/documents/document.service");
const executor = require("../../../services/workflow/executor");
const decisions = require("../../../services/workflow/decisions");
const onApproved = require("../../../services/workflow/on-approved");
const { assertNoPendingChain } = require("../../../services/workflow/pending-guard");
const { refusalOf, decidedByChain } = require("../../../services/workflow/refusal");
const compliance = require("../../master/compliance/compliance.service");
const { decimalsOf, decimalsSettling } = require("../../../shared/finance/currency-decimals");
const fx = require("../../../shared/finance/foreign-currency");
const { AppError } = require("../../../utils/errors");
const { atomically } = require("../../../shared/db/tx");
const { sameList } = require("../../../shared/db/query-helpers");
const { assertSupplierUsable } = require("../supplier-eligibility");

// Read when used: a request asks this one for nothing, and is told what was ordered of it.
const requests = () => require("../purchase_request/purchase_request.service");
// Read when used: the signature engine loads the order back through its template.
const approverSigns = () => require("../../vault/document_signature/approver-signs");

const ref = (id) => "purchase_order:" + id;

/** The header fields a PO may carry — the legacy Finance & Treasury screen's
 *  payment block, withholding and advance (see the analysis doc §6.1). */
const HEADER_FIELDS = [
  "supplier_id", "dossier_id", "expense_category", "currency", "delivery_on",
  "delivery_location", "payment_means", "pay_days", "bank_block", "air_rate",
  "adv_paid", "terms", "remarks",
];

async function replaceItems(client, poId, items) {
  await repo.deleteItems(client, poId);
  for (const it of items) {
    /// eslint-disable-next-line no-await-in-loop
    await repo.insertItem(client, { po_id: poId, dictionary_item_id: it.dictionary_item_id || null, label: it.label || "Item", qty: it.qty || 1, unit_price: it.unit_price || 0, tax_code_id: it.tax_code_id || null });
  }
}

/** What the totals are worked out from besides the lines: a change to any of them is a new total. */
const MONEY_FIELDS = ["currency", "air_rate", "adv_paid"];

/** Recompute and persist HT/VAT/TTC from the current line rows and the header as saved. */
async function refreshTotals(client, poId, items) {
  const rates = await repo.taxRateForItems(client, items.map((i) => i.dictionary_item_id));
  const po = await repo.getPO(client, poId);
  const decimals = await decimalsOf(client, po.currency);
  const t = computeTotals(items, (id) => rates[id] || 0, decimals);
  const fields = { total_ht: t.total_ht, total_vat: t.total_vat, total_ttc: t.total_ttc };
  if (po.air_rate || po.adv_paid) fields.net_payable = netPayable({ ...t, air_rate: po.air_rate, adv_paid: po.adv_paid }, decimals);
  return repo.update(client, poId, fields);
}

async function createDraft(client, { prId = null, noRequestReason = null, noRequestNote = null, supplierId = null, dossierId = null, expenseCategory = "OPERATIONS", items = [], actor = {}, ...header }) {
  const origin = comesFrom({ pr_id: prId, no_request_reason: noRequestReason, no_request_note: noRequestNote });
  // Transactional compliance gate (§5): a hard-blocked supplier cannot receive a
  // PO. Softer states pass (freight moves) — flags show on the supplier 360.
  if (supplierId) {
    await assertSupplierUsable(client, supplierId);
    const gate = await compliance.assertAllowed(client, { kind: "supplier", partyId: supplierId, action: "po_create" });
    if (!gate.allowed) throw new AppError("COMPLIANCE_BLOCKED", gate.reason || "This supplier is hard-blocked.", 409, { blockingFlags: gate.blockingFlags });
  }
  await client.query("BEGIN");
  try {
    if (origin.pr_id) await requests().assertOrderable(client, origin.pr_id);
    const row = { ...origin, supplier_id: supplierId, dossier_id: dossierId, expense_category: expenseCategory, status: "DRAFT", issuer_id: actor.user_id || null };
    for (const k of HEADER_FIELDS) if (header[k] !== undefined && k !== "supplier_id" && k !== "dossier_id" && k !== "expense_category") row[k] = header[k];
    if (header.delivery_on && Number(header.pay_days) > 0) row.due_on = dueOn(header.delivery_on, header.pay_days);
    const po = await repo.insertPO(client, row);
    if (items.length) {
      await replaceItems(client, po.po_id, items);
      await refreshTotals(client, po.po_id, items);
    }
    await audit(client, { actorUserId: actor.user_id || null, action: events.CREATED, moduleKey: events.MODULE, entityRef: ref(po.po_id), after: po });
    if (origin.pr_id) await requests().followOrders(client, origin.pr_id, { actor });
    await client.query("COMMIT");
    return get(client, po.po_id);
  } catch (err) { await client.query("ROLLBACK"); throw err; }
}

/**
 * The order as it stands, held until the caller's transaction ends: two people
 * who decide it at the same moment take turns, and the second one sees what the
 * first did.
 */
async function held(client, poId) {
  const po = await repo.lockPO(client, poId);
  if (!po) throw new AppError("NOT_FOUND", "Purchase order not found", 404);
  return po;
}

async function updateDraft(client, { poId, items = null, patch = {}, actor = {} }) {
  await client.query("BEGIN");
  try {
    const po = await held(client, poId);
    if (po.status !== "DRAFT") throw new AppError("LOCKED", "Only a DRAFT purchase order can be edited", 422);
    await require("../../vault/document_signature/signed_paper.service").assertEditable(client, "PURCHASE_ORDER", poId);
    // Swapping the supplier on a draft is the second way one gets onto a PO.
    if (patch.supplier_id !== undefined) await assertSupplierUsable(client, patch.supplier_id);
    const origin = originOf(po, patch);
    if (origin.pr_id && origin.pr_id !== po.pr_id) await requests().assertOrderable(client, origin.pr_id);
    const fields = { ...origin };
    for (const k of HEADER_FIELDS) if (patch[k] !== undefined) fields[k] = patch[k];
    if (fields.delivery_on !== undefined || fields.pay_days !== undefined) {
      const on = fields.delivery_on !== undefined ? fields.delivery_on : po.delivery_on;
      const days = fields.pay_days !== undefined ? fields.pay_days : po.pay_days;
      if (on && Number(days) > 0) fields.due_on = dueOn(on, days); else if (fields.delivery_on !== undefined || fields.pay_days !== undefined) fields.due_on = null;
    }
    await repo.update(client, poId, fields);
    if (Array.isArray(items)) {
      await replaceItems(client, poId, items);
      await refreshTotals(client, poId, items);
    } else if (MONEY_FIELDS.some((k) => fields[k] !== undefined)) {
      const kept = await repo.listItems(client, poId);
      if (kept.length) await refreshTotals(client, poId, kept);
    }
    // Fewer than before, or another request altogether: each has more or less left to order.
    for (const prId of new Set([po.pr_id, origin.pr_id].filter(Boolean))) await requests().followOrders(client, prId, { actor });
    await client.query("COMMIT");
    return get(client, poId);
  } catch (err) { await client.query("ROLLBACK"); throw err; }
}

/**
 * What it comes from after this change: naming its request takes the reason
 * away, and giving a reason takes the request away.
 */
function originOf(po, patch) {
  const given = (k) => (patch[k] === undefined ? po[k] : patch[k]);
  const byReason = patch.pr_id === undefined && !!patch.no_request_reason;
  return comesFrom({ pr_id: byReason ? null : given("pr_id"), no_request_reason: given("no_request_reason"), no_request_note: given("no_request_note") });
}

/** What was ordered cannot be cancelled or written again once some of it is here. */
async function assertNothingArrived(client, poId) {
  if ((await goodsOf(client, [poId])).get(poId).state === "NONE") return;
  throw new AppError("GOODS_ARRIVED", "Goods already arrived on this purchase order. Close it with what arrived, then make another order for the rest.", 422);
}

const transition = (client, move) => atomically(client, () => take(client, move));

/** The step itself, with the order held: where it stands is read again here, and only then does it take a number. */
async function take(client, { poId, to, reason = null, entityId = null, date = null, actor = {}, viaChain = false, proof = null, marks = null }) {
  const po = await held(client, poId);
  if (to === "RECEIVED") {
    throw new AppError("RECEIVE_THE_GOODS", "An order is received by recording what arrived, in Goods Received.", 422);
  }
  assertTransition(po.status, to);
  const because = String(reason || "").trim();
  if (to === "CLOSED" && !because) {
    throw new AppError("REASON_REQUIRED", "Say why this purchase order is closed now.", 422, { reason: ["required"] });
  }
  if (to === "DRAFT" && !because) {
    throw new AppError("REASON_REQUIRED", "Say why this purchase order is refused.", 422, { reason: ["required"] });
  }
  if (to === "CANCELLED") await assertNothingArrived(client, poId);
  // Deciding directly while a chain is live would skip it entirely (W4). Only
  // the decision is guarded — issuing, receiving and cancelling are not ones the
  // chain owns.
  if (to === "APPROVED_LOCKED" || to === "DRAFT") {
    await assertNoPendingChain(client, ref(poId), { viaChain, what: "purchase order" });
  }
  const signed = to === "APPROVED_LOCKED" && !viaChain;
  // Approved on the order itself, with no chain: the same person signs it.
  const signing = signed ? await approverSigns().confirm(client, ref(poId), { actor, proof, marks }) : null;
  // A draft may have been created before verification was revoked. Re-check
  // under a row lock at issue time, before capturing.
  if (to === "ISSUED_LOCKED") await assertSupplierUsable(client, po.supplier_id, { required: true, lock: true });
  const fields = { status: to };
  // The company is said when it is issued: it is whose number it takes. That
  // one is given once, when it is approved, and kept for life: refused before,
  // it has none; reopened after, it is issued and approved again under it (D1).
  if ((to === "ISSUED_LOCKED" || to === "APPROVED_LOCKED") && !po.doc_number) {
    const { issues_for: company } = to === "ISSUED_LOCKED" && entityId ? { issues_for: { entity_id: entityId } } : await repo.aroundPO(client, po);
    if (!company) throw new AppError("ENTITY_REQUIRED", "Choose the company this purchase order is issued for.", 422, { entity_id: ["required"] });
    fields.entity_id = company.entity_id;
    if (to === "APPROVED_LOCKED") fields.doc_number = (await numbering.allocate(client, { moduleKey: events.MODULE, entityId: company.entity_id, date: date || null })).number;
  }
  if (to === "ISSUED_LOCKED") {
    // The document must not change under the supplier after it is issued: the
    // facts it printed are captured here, the same pattern as the transit-order
    // shipment snapshot (0661) and the 0476 line labels. Each time it is
    // issued: its supplier or its lines may have changed since the last.
    const snap = await repo.supplierSnapshot(client, po.supplier_id);
    // One whose supplier's record is gone keeps what it printed before.
    const from = snap.name ? { supplier_name: snap.name, supplier_niu: snap.niu, supplier_address: snap.address, supplier_city: snap.city } : po;
    // 10721: the full block — a post-issue address change must not alter the
    // printed document, same rule as name/NIU.
    for (const k of ["supplier_name", "supplier_niu", "supplier_address", "supplier_city"]) fields[k] = from[k] || null;
    // Net payable is fixed at issue from the agreed terms (TTC − WHT − advance).
    // A PO that never got items has no total yet; leave net_payable null rather
    // than printing a zero that looks like a real settlement.
    if (po.total_ttc !== null && po.total_ttc !== undefined) {
      fields.net_payable = netPayable(
        { total_ttc: po.total_ttc, total_ht: po.total_ht, air_rate: po.air_rate, adv_paid: po.adv_paid },
        await decimalsSettling(client, po.currency, po.total_ttc),
      );
    }
  }
  if (to === "APPROVED_LOCKED") fields.approver_id = actor.user_id || null;
  if (to === "CLOSED") Object.assign(fields, { closed_reason: because, closed_by: await resolveActorId(client, actor.user_id), closed_at: new Date().toISOString() });
  const updated = await repo.update(client, poId, fields);
  // Filed when it is locked, and again once its number is on it.
  if (to === "ISSUED_LOCKED" || fields.doc_number) await documents.capture(client, { entityRef: ref(poId), docType: "PURCHASE_ORDER", status: "VERIFIED" });
  if (to === "ISSUED_LOCKED") {
    // Open the tenant's configurable approval chain on issue (bound to po.issued).
    // No workflow bound → autoApproved and the manual APPROVED_LOCKED path
    // stays available (see the note on W8 below).
    await executor.start(client, {
      eventTypeKey: "po.issued", entityRef: ref(poId), amountXaf: await fx.inFrancs(client, updated.total_ttc, updated.currency), actorUserId: actor.user_id || null,
      // No chain: Approve on the PO decides it, and it is on the list meanwhile.
      fallback: { moduleKey: events.MODULE, label: "Purchase order approval" },
    });
  }
  // Decided here (or by the chain, which already closed its own task and told
  // the requester): nothing about it waits any more.
  if (to === "APPROVED_LOCKED") await decisions.settle(client, ref(poId), { approved: true, actor, notifyRequester: !viaChain });
  if (to === "DRAFT") return refusedNow(client, { before: po, after: updated, reason: because, actor, viaChain });
  // Cancelled while waiting: its approval is withdrawn, not left on the list.
  if (to === "CANCELLED") {
    await decisions.cancel(client, ref(poId), "Closed because the purchase order was cancelled.");
    await withdrawRequests(client, poId, "Closed because the purchase order was cancelled.", actor);
    if (po.pr_id) await requests().followOrders(client, po.pr_id, { actor });
  }
  // Nothing more comes on it, so nothing more is paid on it: what came is owed on its bills.
  if (to === "CLOSED") await withdrawRequests(client, poId, "Closed because the purchase order was closed.", actor);
  await emitEvent(client, { eventTypeKey: events.transition(to), moduleKey: events.MODULE, entityRef: ref(poId), actorUserId: actor.user_id || null });
  await audit(client, { actorUserId: actor.user_id || null, action: events.transition(to), moduleKey: events.MODULE, entityRef: ref(poId), after: updated });
  const sealed = await approverSigns().seal(client, ref(poId), { actor, signing });
  return sealed === undefined ? updated : { ...updated, signed: sealed };
}

/**
 * Refused: a draft again, with the reason, so that
 * whoever wrote it corrects it and issues it again. It stayed Issued before, and
 * anybody who may approve could then approve it as if nobody had said no.
 */
async function refusedNow(client, { before, after, reason, actor, viaChain }) {
  const id = before.po_id;
  await decisions.settle(client, ref(id), { approved: false, actor, note: reason, notifyRequester: !viaChain });
  // Somebody may have signed it while it waited: it can be corrected all the same.
  await require("../../vault/document_signature/signed_paper.service").end(client, { entityRef: ref(id), reason, actor });
  await audit(client, {
    actorUserId: actor.user_id || null, action: events.REJECTED, moduleKey: events.MODULE, entityRef: ref(id),
    before: { status: before.status }, after: { status: after.status, reason },
  });
  return after;
}

/** Its approval chain refused it. One cancelled or decided meanwhile is left as it is. */
async function rejectedByChain(client, { id, actor }) {
  const po = await repo.lockPO(client, id);
  if (!po || po.status !== "ISSUED_LOCKED") return null;
  const said = await refusalOf(client, ref(id));
  const updated = await repo.update(client, id, { status: "DRAFT" });
  return refusedNow(client, { before: po, after: updated, reason: (said && said.note) || null, actor, viaChain: true });
}

// ── On W8 (autoApproved), and why nothing auto-finalises here ────────────────
//
// `executor.start` returns `{ autoApproved: true }` when no chain applies, and
// this module discards it — which the audit flagged as leaving the record with
// no task to act on and nothing to move it on.
//
// Resolved by W4 rather than by auto-finalising. `assertNoPendingChain` refuses
// the manual approval only while a task is PENDING, so:
//   · a chain exists  → the chain is the only way through, which is the rule the
//                       business asked for;
//   · no chain exists → no task is ever pending, the manual transition works
//                       exactly as before, and the record is not stuck.
//
// Auto-advancing instead would mean "nobody configured a workflow" silently
// becomes "approved by no one" — and for supplier invoices it would post to the
// general ledger unprompted. An ERP should not infer authorisation from the
// absence of configuration. `executor.start` logs every auto-approval so the
// condition stays visible.

/**
 * Money paid on an order by an approved payment request (BIL-08), called by that
 * request inside its transaction (cash_request.sources `onPaid`), and by nothing
 * else: no screen, no route and no assistant marks an order paid.
 *
 * The request booked the money as an advance to the supplier (4091). Here the
 * order keeps the fact, with that entry, and its status is worked out from what
 * was paid. The bills already posted on it take what they can straight away.
 *
 * A payment recorded before this has no entry. It still counts on the order.
 */
async function recordPayment(client, { poId, amount, paidOn, entryId, treasuryAccountId = null, note = null, actor = {}, ip = null }) {
  const po = await repo.lockPO(client, poId);
  if (!po) throw new AppError("NOT_FOUND", "Purchase order not found", 404);
  if (![...PAYABLE, "CLOSED"].includes(po.status)) {
    throw new AppError("ORDER_REOPENING", "Somebody asked to reopen this purchase order. Unlock it or refuse, before paying it.", 422);
  }
  const by = await resolveActorId(client, actor.user_id);
  await repo.insertPayment(client, { po_id: poId, amount, paid_on: paidOn, treasury_account_id: treasuryAccountId, entry_id: entryId, note, created_by: by });
  const { money, status: stands } = await standing(client, poId);
  const status = po.status === "CLOSED" ? "CLOSED" : stands;
  const updated = await repo.update(client, poId, {
    amount_paid: money.paid_here,
    ...(status === po.status ? {} : { status, paid_on: paidOn, paid_by: by }),
  });
  await emitEvent(client, { eventTypeKey: events.PAID, moduleKey: events.MODULE, entityRef: ref(poId), actorUserId: actor.user_id || null, payload: { amount, amount_paid: money.paid_here, status } });
  await audit(client, { actorUserId: actor.user_id || null, action: events.PAID, moduleKey: events.MODULE, entityRef: ref(poId), after: { amount, amount_paid: money.paid_here, status, entry_id: entryId } });
  await require("../supplier_invoice/supplier_invoice.service").takeOrderPayments(client, { poId, actor, ip });
  return updated;
}

/** How far an order is paid: what its bills paid counts, and what is paid on it never goes past its own total. */
const reachedOf = (money) => (money.paid_here > money.total ? money.paid_here : Math.min(money.total, money.paid));

/**
 * Where an approved order stands: how far its goods came, and how far its money
 * (BIL-13). Worked out from its receipts and its payments whichever came first,
 * so paid then received ends where received then paid does. It is Received once
 * all of it arrived, and closes when it is paid too. Some of it arrived, it stays
 * where its money puts it, and its goods say Partly Received.
 */
async function standing(client, poId) {
  const money = (await orderMoney.moneyOf(client, [poId])).get(poId);
  const goods = (await goodsOf(client, [poId])).get(poId);
  return { money, goods, status: poPayState(goods.state === "ALL" ? "RECEIVED" : "APPROVED_LOCKED", money.total, reachedOf(money)) };
}

/**
 * Goods arrived on it: called by the receipt that says so, inside its
 * transaction and with the order locked, and by nothing else. The last of them
 * moves the order; the ones before leave it open.
 */
async function recordReceipt(client, { po, actor = {} }) {
  const { status } = await standing(client, po.po_id);
  if (status === po.status) return po;
  const updated = await repo.update(client, po.po_id, { status });
  await emitEvent(client, { eventTypeKey: events.transition(status), moduleKey: events.MODULE, entityRef: ref(po.po_id), actorUserId: actor.user_id || null });
  await audit(client, { actorUserId: actor.user_id || null, action: events.transition(status), moduleKey: events.MODULE, entityRef: ref(po.po_id), before: { status: po.status }, after: updated });
  return updated;
}

/**
 * Its bill was paid, or a paid one was reversed: the order stands where its
 * money stands (INV-41). Only what was paid on the order itself moved it, so one
 * whose bill was paid last stayed Approved, with nothing left to pay.
 *
 * One closed stays closed, and one somebody asked to reopen waits for that
 * answer. Inside the caller's transaction, with the order locked before its bill.
 */
async function followBills(client, { poId, paidOn = null, actor = {} }) {
  const po = await repo.lockPO(client, poId);
  if (!po || !OPEN.includes(po.status)) return po;
  const { money, status } = await standing(client, poId);
  if (status === po.status) return po;
  const back = ["PAID", "PARTIAL"].includes(po.status) && reachedOf(money) < money.total;
  const settled = ["PAID", "PARTIAL", "CLOSED"].includes(status);
  const by = settled ? await resolveActorId(client, actor.user_id) : null;
  const updated = await repo.update(client, poId, { status, paid_on: settled ? paidOn || po.paid_on : null, paid_by: by });
  if (!back) await emitEvent(client, { eventTypeKey: events.PAID, moduleKey: events.MODULE, entityRef: ref(poId), actorUserId: actor.user_id || null, payload: { status } });
  await audit(client, { actorUserId: actor.user_id || null, action: back ? events.UPDATED : events.PAID, moduleKey: events.MODULE, entityRef: ref(poId), before: { status: po.status }, after: { status, paid: money.paid } });
  return updated;
}

/** What it was asked to pay goes with it: a request that paid nothing is refused, with the reason. */
const withdrawRequests = (client, poId, reason, actor) => require("../../costing/cash_request/cash_request.service")
  .withdrawForSource(client, { sourceKind: "PURCHASE_ORDER", sourceId: poId, reason, actor });

/**
 * REQUEST_UNLOCK / UNLOCK / DENY_UNLOCK — the way out of APPROVED_LOCKED,
 * mirrored from costing 10718. The request parks the PO in UNLOCK_REQUESTED so
 * "someone has asked" is visible in the list; the decision returns it to DRAFT
 * (the only status updateDraft edits) or back to APPROVED_LOCKED.
 *
 * Permission split follows costing.routes.js: asking is the issuer's own act
 * (`edit`), granting/refusing is a decision (`approve` + APPROVER).
 */
async function unlockTransition(client, { poId, action, reason = null, actor = {} }) {
  const step = UNLOCK_FLOW[action];
  if (!step) throw new AppError("BAD_ACTION", "unknown unlock action", 422);
  await client.query("BEGIN");
  try {
    const po = await held(client, poId);
    if (po.status !== step.from) {
      throw new AppError("BAD_STATE", `${action} needs a purchase order in ${step.from}; this one is ${po.status}`, 422);
    }
    if (action !== "DENY_UNLOCK") await assertNothingArrived(client, poId);
    if (action === "REQUEST_UNLOCK" && !String(reason || "").trim()) {
      throw new AppError("REASON_REQUIRED", "Say why the purchase order needs reopening", 422);
    }
    // Checked on the GRANT, not the request: asking is harmless, and the invoice
    // may well be reversed between the two. Same reasoning as costing's
    // assertInvoiceNotPosted — the priced basis cannot change under a posted AP.
    if (action === "UNLOCK") {
      const inv = await repo.postedInvoiceForPO(client, poId);
      if (inv) {
        throw new AppError(
          "INVOICE_POSTED",
          `Supplier invoice ${inv.doc_number || inv.supplier_invoice_id} is ${inv.status}. Reverse it before reopening the purchase order it was matched against.`,
          422,
        );
      }
    }

    const patch = { status: step.to };
    if (action === "REQUEST_UNLOCK") {
      // DATA 2.4 — FK to app_user lives in LIVE while this row may land in
      // SANDBOX; resolveActorId returns null instead of raising 23503.
      patch.unlock_requested_by = await resolveActorId(client, actor.user_id);
      patch.unlock_requested_at = new Date().toISOString();
      patch.unlock_reason = reason;
    }
    if (action === "UNLOCK") {
      patch.unlocked_by = await resolveActorId(client, actor.user_id);
      patch.unlocked_at = new Date().toISOString();
    }
    // DENY_UNLOCK keeps the request metadata: a reopening asked for and refused
    // is the audit trail (same as costing).
    const updated = await repo.update(client, poId, patch);
    // An unlock request waits on an approver: on the Approvals list and in
    // Awaiting Me until it is granted or refused. The people of the order's own
    // approval chain are told, by alert and by email (CST-17).
    if (action === "REQUEST_UNLOCK") {
      await decisions.askToUnlock(client, {
        entityRef: ref(poId), requestedBy: actor.user_id || null,
        amountXaf: await fx.francsOrNull(client, po.total_ttc, po.currency),
      });
    } else {
      await decisions.settle(client, ref(poId), { approved: action === "UNLOCK", actor });
    }
    // Editable again, so what was signed is the version before (SIG-01).
    if (action === "UNLOCK") {
      // Its amounts can change now, so what was asked at the old ones is asked again.
      await withdrawRequests(client, poId, "Closed because the purchase order was reopened to be changed.", actor);
      await require("../../vault/document_signature/signed_paper.service").end(client, {
        entityRef: ref(poId), reason: po.unlock_reason || "Unlocked to be changed.", actor,
      });
    }
    await emitEvent(client, { eventTypeKey: events.unlockEvent(action), moduleKey: events.MODULE, entityRef: ref(poId), actorUserId: actor.user_id || null });
    await audit(client, { actorUserId: actor.user_id || null, action: events.unlockEvent(action), moduleKey: events.MODULE, entityRef: ref(poId), before: po, after: updated });
    await client.query("COMMIT");
    return updated;
  } catch (err) { await client.query("ROLLBACK"); throw err; }
}

/**
 * Each with what it was asked, paid, and still is to be (`money`), and what
 * arrived of it (`receipt`). One closed has nothing more to ask: what is left is
 * what its bills still owe.
 */
async function shown(client, found) {
  const rows = await orderMoney.withMoney(client, found);
  const goods = await goodsOf(client, rows.map((r) => r.po_id));
  const closed = await orderMoney.moneyOf(client, rows.filter((r) => r.closed_reason).map((r) => r.po_id));
  return rows.map((r) => {
    const m = closed.get(r.po_id);
    return {
      ...r, receipt: goods.get(r.po_id),
      ...(m ? { money: { ...r.money, left: Math.max(0, Math.round((m.billed - m.paid) * 100) / 100), to_request: 0 } } : {}),
    };
  });
}

async function get(client, id) {
  const found = await repo.getPO(client, id);
  if (!found) return null;
  const [po] = await shown(client, [found]);
  po.items = await repo.listItems(client, id);
  po.payments = await repo.listPayments(client, id);
  Object.assign(po, { ref: po.doc_number }, await repo.aroundPO(client, found));
  // What its page may offer next, and why it came back when it was refused.
  Object.assign(po, movesOf(po.status, { arrived: po.receipt.state !== "NONE", chain: await decidedByChain(client, ref(id)) }));
  po.refusal = po.status === "DRAFT" ? await refusalOf(client, ref(id)) : null;
  return po;
}
async function list(client, q = {}) {
  const orders = await repo.listPO(client, q);
  return sameList(orders, await shown(client, orders));
}

// A cleared approval chain approves+locks the issued PO (BUILD_CONVENTIONS §2/§5).
// In one transaction with the decision: its last approver signs it (approver-signs.js).
onApproved.register("purchase_order", (client, { id, actor }) => transition(client, { poId: id, to: "APPROVED_LOCKED", actor: actor || {}, viaChain: true }), { atomic: true });
onApproved.registerReject("purchase_order", (client, { id, actor }) => rejectedByChain(client, { id, actor: actor || {} }));

module.exports = { createDraft, updateDraft, transition, recordPayment, recordReceipt, followBills, unlockTransition, get, list, assertSupplierUsable };
