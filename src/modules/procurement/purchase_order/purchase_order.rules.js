/** Purchase order (MOD-60) — pure lifecycle + totals.
 *  DRAFT→ISSUED_LOCKED→APPROVED_LOCKED, then paid and received in either order,
 *  whole or in parts (BIL-13), →CLOSED (or CANCELLED before anything arrives). */
"use strict";
const { orderWithoutRequest, rounding } = require("@praxis/shared");
const { round, percentOf } = rounding;
const { AppError } = require("../../../utils/errors");

/**
 * The moves somebody makes. How far an approved order is paid and received is
 * not one of them: that is worked out from its payments and its receipts
 * (`poPayState`). What a person may still say is that nothing more will come
 * on it, with the reason: CLOSED.
 */
const NEXT = {
  DRAFT: ["ISSUED_LOCKED", "CANCELLED"],
  // DRAFT is a refusal (APP-51): corrected and issued again, under its number.
  ISSUED_LOCKED: ["APPROVED_LOCKED", "DRAFT", "CANCELLED"],
  APPROVED_LOCKED: ["CLOSED", "CANCELLED"],
  PARTIAL: ["CLOSED"],
  RECEIVED: ["CLOSED"],
  PAID: ["CLOSED"],
  // It waits for the answer to the request (UNLOCK_FLOW), and moves by nothing else.
  UNLOCK_REQUESTED: [],
  CLOSED: [],
  CANCELLED: [],
};

function assertTransition(from, to) {
  if (!NEXT[from] || !NEXT[from].includes(to)) throw new AppError("BAD_STATE", `Cannot move purchase order ${from} -> ${to}`, 422);
  return true;
}

/** The unlock loop (10721) — same shape as costing's UNLOCK_FLOW (10718). */
const UNLOCK_FLOW = {
  REQUEST_UNLOCK: { from: "APPROVED_LOCKED", to: "UNLOCK_REQUESTED" },
  // DRAFT is the only status updateDraft will edit, so reopening anywhere else
  // would be unlocked in name and still uneditable in fact (costing's reasoning,
  // 10718).
  UNLOCK: { from: "UNLOCK_REQUESTED", to: "DRAFT" },
  DENY_UNLOCK: { from: "UNLOCK_REQUESTED", to: "APPROVED_LOCKED" },
};

/**
 * What may be done next with an order as it stands, for its page: only what the
 * service would accept. `arrived`: some of its goods are here. `chain`: an
 * approval chain decides it, so nobody approves or refuses it from here.
 * Whether this reader may is their grant, which the page checks.
 */
function movesOf(status, { arrived = false, chain = false } = {}) {
  const shut = new Set([...(arrived ? ["CANCELLED"] : []), ...(chain ? ["APPROVED_LOCKED", "DRAFT"] : [])]);
  return {
    allowed_transitions: (NEXT[status] || []).filter((to) => !shut.has(to)),
    allowed_unlock: Object.keys(UNLOCK_FLOW).filter((k) => UNLOCK_FLOW[k].from === status && (!arrived || k === "DENY_UNLOCK")),
  };
}

/** An order money can be asked for: approved, and not yet paid in full or closed. */
const PAYABLE = ["APPROVED_LOCKED", "PARTIAL", "RECEIVED"];
/** Approved and not finished: goods may arrive on it, whatever was paid (BIL-13). */
const OPEN = [...PAYABLE, "PAID"];

/**
 * What an order comes from (BIL-13): the approved purchase request it names, or
 * the reason it has none. Returns the columns to store: an order with its
 * request keeps no reason.
 */
function comesFrom({ pr_id: prId, no_request_reason: reason, no_request_note: note }) {
  if (prId) return { pr_id: prId, no_request_reason: null, no_request_note: null };
  const said = String(note || "").trim() || null;
  if (!reason) {
    throw new AppError("REQUEST_OR_REASON", "Choose the purchase request of this order, or say why it has none.", 422, { no_request_reason: ["required"] });
  }
  if (!orderWithoutRequest.CODES.includes(reason)) {
    throw new AppError("BAD_REASON", "Choose one of the reasons an order can have no purchase request.", 422, { no_request_reason: ["invalid"] });
  }
  if (reason === orderWithoutRequest.OTHER && !said) {
    throw new AppError("REASON_NEEDED", "Say in a few words why this order has no purchase request.", 422, { no_request_note: ["required"] });
  }
  return { pr_id: null, no_request_reason: reason, no_request_note: reason === orderWithoutRequest.OTHER ? said : null };
}

/**
 * The status a PO is in once `paid` of `requested` has been paid — DERIVED,
 * never set by hand (same rule as cash_request.disbursementState and
 * supplier_invoice.payState). `current` is where its goods put it: RECEIVED once
 * all of them arrived, and that one closes when it is paid in full (the delivery
 * and the settlement are both done); a RECEIVED PO partly paid keeps its
 * delivery state — the money figure lives on amount_paid. Over-payment is
 * refused, not clamped: the money has left the treasury by the time this runs.
 */
function poPayState(current, requested, paid) {
  const req = round2(Number(requested || 0));
  const out = round2(Number(paid || 0));
  if (out > req) {
    throw new AppError("OVER_PAID", `Payments total ${out} against a PO of ${req}: ${round2(out - req)} more than it owes`, 422);
  }
  if (out <= 0) return current;
  const full = out >= req;
  if (current === "RECEIVED") return full ? "CLOSED" : "RECEIVED";
  return full ? "PAID" : "PARTIAL";
}

/** A sum or a difference of amounts already rounded to their currency: this only drops the binary dust. */
const round2 = (n) => Math.round(n * 100) / 100;

/**
 * HT / VAT / TTC totals for a PO, with VAT resolved per line.
 *
 * `taxRateOf(dictionaryItemId)` returns the effective VAT rate percent for a
 * line (from the dictionary item's tax_code — versioned rows, never literals),
 * or 0/null when the item has none. A line without a tax code is HT-only; a
 * débours line is exactly that case. Rounding is per line (each line's amount
 * and VAT rounded to what the currency has, then summed) so the document's line
 * table always adds up to its totals.
 */
function computeTotals(items, taxRateOf, decimals) {
  if (!Array.isArray(items) || items.length === 0) throw new AppError("NO_ITEMS", "a purchase order needs at least one item", 422);
  const rateOf = typeof taxRateOf === "function" ? taxRateOf : () => 0;
  let ht = 0;
  let vat = 0;
  items.forEach((it, i) => {
    const qty = Number(it.qty);
    const up = Number(it.unit_price);
    if (!Number.isFinite(qty) || qty <= 0) throw new AppError("INVALID_QTY", `item ${i + 1}: qty must be > 0`, 422);
    if (!Number.isFinite(up) || up < 0) throw new AppError("INVALID_PRICE", `item ${i + 1}: unit_price must be >= 0`, 422);
    const lineHt = round(qty * up, decimals);
    ht += lineHt;
    vat += percentOf(lineHt, rateOf(it.dictionary_item_id || null), decimals);
  });
  return { total_ht: round2(ht), total_vat: round2(vat), total_ttc: round2(ht + vat) };
}

/** Net payable = TTC − withholding (air_rate % of HT) − advance already paid. */
function netPayable({ total_ttc, total_ht, air_rate, adv_paid }, decimals) {
  return round2(Number(total_ttc || 0) - percentOf(total_ht, air_rate, decimals) - round(adv_paid, decimals));
}

/** Due date = delivery date + payment days, when both are known. */
function dueOn(deliveryOn, payDays) {
  const days = Number(payDays || 0);
  if (!deliveryOn || days <= 0) return null;
  const d = new Date(String(deliveryOn).slice(0, 10) + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

module.exports = { NEXT, assertTransition, movesOf, comesFrom, computeTotals, netPayable, dueOn, UNLOCK_FLOW, PAYABLE, OPEN, poPayState };
