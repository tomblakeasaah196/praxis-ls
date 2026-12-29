/**
 * What a purchase order was asked, paid, and still is to be, with the bills that
 * came on it (BIL-08).
 *
 * TWO DOORS, ONE DEBT. The money of an order leaves on a payment request for the
 * order itself (an advance, before its bill), or on one for its bill. Both count
 * here, so neither can be asked for what the other already asked.
 *
 *   - `here`: asked on the order, with what was recorded on it before payment
 *     requests (15974, no entry);
 *   - `billed`: what its posted bills come to for the supplier, less the advance
 *     the order says was already paid (`adv_paid`). The order's own total leaves
 *     that advance out, so its bill must too, or it is paid a second time.
 *
 * What the order pays goes to its bills as they are posted, oldest first
 * (supplier_invoice.service `takeOrderPayments`). So a bill is covered by the
 * order's money first, and only the rest of it is asked on the bill:
 *
 *     left to ask on the order = its total less the larger of `requested` and `billed`
 *
 * `requested` is everything asked, through either door. It counted the order's
 * own requests only, so an order of 1,192,500 with 477,000 asked on its bill and
 * 715,500 on itself still offered 477,000 (INV-32).
 */
"use strict";

const { supplierNetSql } = require("../../shared/finance/invoice-owed.sql");

/** A sum or a difference of amounts already rounded to their currency: this only drops the binary dust. */
const round2 = (n) => Math.round(Number(n || 0) * 100) / 100;

const POSTED = "('POSTED_LOCKED','PAID')";
/** What a live request will really pay: one settled short pays only what it did. */
const ASKED = "CASE WHEN c.status = 'CLOSED_SHORT' THEN c.disbursed_amount ELSE c.amount END";

const FACTS = `
  SELECT po.po_id, CASE WHEN po.status = 'CANCELLED' THEN 0 ELSE COALESCE(po.net_payable, po.total_ttc, 0) END AS total,
         CASE WHEN po.net_payable IS NULL THEN 0 ELSE COALESCE(po.adv_paid, 0) END AS advanced,
         own.paid AS paid_here, own.unbooked, ask.asked AS asked_here,
         bill.billed, bill.paid AS paid_there, bill.unasked AS paid_unasked_there, bill.asked AS asked_there
    FROM purchase_order po
    LEFT JOIN LATERAL (
      SELECT COALESCE(SUM(p.amount), 0) AS paid, COALESCE(SUM(p.amount) FILTER (WHERE p.entry_id IS NULL), 0) AS unbooked
        FROM purchase_order_payment p WHERE p.po_id = po.po_id) own ON true
    LEFT JOIN LATERAL (
      SELECT COALESCE(SUM(${ASKED}), 0) AS asked
        FROM cash_request c WHERE c.source_kind = 'PURCHASE_ORDER' AND c.source_id = po.po_id AND c.status <> 'REJECTED') ask ON true
    LEFT JOIN LATERAL (
      SELECT COALESCE(SUM(${supplierNetSql("si")}), 0) AS billed, COALESCE(SUM(got.paid), 0) AS paid,
             COALESCE(SUM(got.unasked), 0) AS unasked, COALESCE(SUM(req.asked), 0) AS asked
        FROM supplier_invoice si
        LEFT JOIN LATERAL (
          SELECT SUM(sp.amount) AS paid,
                 SUM(sp.amount) FILTER (WHERE COALESCE(je.source_doc_ref, '') NOT LIKE 'cash_request:%') AS unasked
            FROM supplier_invoice_payment sp LEFT JOIN journal_entry je ON je.entry_id = sp.entry_id
           WHERE sp.supplier_invoice_id = si.supplier_invoice_id AND sp.po_payment_id IS NULL) got ON true
        LEFT JOIN LATERAL (
          SELECT SUM(${ASKED}) AS asked FROM cash_request c
           WHERE c.source_kind = 'SUPPLIER_INVOICE' AND c.source_id = si.supplier_invoice_id AND c.status <> 'REJECTED') req ON true
       WHERE si.po_id = po.po_id AND si.status IN ${POSTED} AND COALESCE(si.currency, 'XAF') = COALESCE(po.currency, 'XAF')) bill ON true
   WHERE po.po_id = ANY($1::uuid[])`;

/** The figures of one order, from its facts. Pure. */
function orderMoney(f) {
  const total = round2(f.total);
  const billed = Math.max(0, round2(Number(f.billed) - Number(f.advanced)));
  const here = round2(Number(f.asked_here) + Number(f.unbooked));
  const requested = round2(here + Number(f.asked_there) + Number(f.paid_unasked_there));
  const spoken = Math.max(requested, billed);
  const paid = round2(Number(f.paid_here) + Number(f.paid_there));
  return {
    total,
    billed,
    /** Everything asked for, on the order or on its bills. */
    requested,
    paid,
    /** Still to pay the supplier: a bill above its order is owed in full. */
    left: Math.max(0, round2(Math.max(total, billed) - paid)),
    /** What a request on the order may still ask for. */
    to_request: Math.max(0, round2(total - spoken)),
    /** What its bills ask for, or still will, beyond the order's own money. */
    billed_apart: Math.max(0, round2(spoken - here)),
    /** Of what its bills come to, what nobody asked for yet: it is asked on them. */
    bills_to_ask: Math.max(0, round2(billed - requested)),
    paid_here: round2(f.paid_here),
    unbooked: round2(f.unbooked),
  };
}

/** The figures of several orders, by order. */
async function moneyOf(client, poIds) {
  const ids = [...new Set((poIds || []).filter(Boolean))];
  if (!ids.length) return new Map();
  const { rows } = await client.query(FACTS, [ids]);
  return new Map(rows.map((r) => [r.po_id, orderMoney(r)]));
}

/** What the screens read, on each order's row. */
async function withMoney(client, orders) {
  const by = await moneyOf(client, orders.map((o) => o.po_id));
  return orders.map((o) => {
    const { requested, paid, left, to_request: toRequest } = by.get(o.po_id);
    return { ...o, money: { requested, paid, left, to_request: toRequest } };
  });
}

/**
 * The posted bills of an order that still owe something nobody asked for on them,
 * oldest first: what the order's money can go to. What a bill's own request asks
 * for and has not paid yet is left out, or the two would pay it twice.
 */
async function billsWithRoom(client, poId, { lock = false } = {}) {
  const { rows } = await client.query(
    `SELECT si.supplier_invoice_id, si.doc_number, si.supplier_id, si.entity_id, si.currency, si.entry_id, si.amount_paid::numeric AS paid,
            je.entry_date::text AS entry_date,
            (${supplierNetSql("si")} - COALESCE(si.amount_paid, 0) - (
              SELECT COALESCE(SUM(${ASKED} - c.disbursed_amount), 0) FROM cash_request c
               WHERE c.source_kind = 'SUPPLIER_INVOICE' AND c.source_id = si.supplier_invoice_id AND c.status <> 'REJECTED'))::numeric AS room
       FROM supplier_invoice si
       JOIN purchase_order po ON po.po_id = si.po_id AND COALESCE(po.currency, 'XAF') = COALESCE(si.currency, 'XAF')
       LEFT JOIN journal_entry je ON je.entry_id = si.entry_id
      WHERE si.po_id = $1 AND si.status = 'POSTED_LOCKED'
      ORDER BY je.entry_date NULLS FIRST, si.created_at, si.supplier_invoice_id${lock ? " FOR UPDATE OF si" : ""}`,
    [poId],
  );
  return rows.map((r) => ({ ...r, paid: Number(r.paid), room: round2(r.room) })).filter((r) => r.room > 0);
}

/** The payments of an order that are in the books, with what of each no bill has taken yet. One a reversed bill took is free again. */
async function paymentsWaiting(client, poId) {
  const { rows } = await client.query(
    `SELECT * FROM (
       SELECT p.payment_id, p.entry_id, p.paid_on::text AS paid_on, p.amount::numeric AS amount, COALESCE((
                SELECT SUM(sp.amount) FROM supplier_invoice_payment sp
                  JOIN supplier_invoice si ON si.supplier_invoice_id = sp.supplier_invoice_id AND si.status <> 'REVERSED'
                 WHERE sp.po_payment_id = p.payment_id), 0)::numeric AS taken
         FROM purchase_order_payment p WHERE p.po_id = $1 AND p.entry_id IS NOT NULL) w
      WHERE w.taken < w.amount ORDER BY w.paid_on, w.payment_id`,
    [poId],
  );
  return rows.map((r) => ({ ...r, amount: Number(r.amount), taken: Number(r.taken) }));
}

/**
 * What the order's money still owes one of its bills: asked on the order and not
 * paid yet, or paid outside payment requests (recorded on it before they existed,
 * or the advance written on it). It is not asked again on
 * the bill. Shared over its bills as they will take it, oldest first.
 */
async function comingFromOrder(client, { poId, supplierInvoiceId }) {
  if (!poId) return 0;
  const { rows: [f] } = await client.query(FACTS, [[poId]]);
  if (!f) return 0;
  const waiting = (await paymentsWaiting(client, poId)).reduce((sum, p) => sum + p.amount - p.taken, 0);
  const booked = Number(f.paid_here) - Number(f.unbooked);
  let pool = round2(Number(f.asked_here) - booked + Number(f.unbooked) + Number(f.advanced) + waiting);
  for (const b of await billsWithRoom(client, poId)) {
    const part = Math.min(pool, b.room);
    if (b.supplier_invoice_id === supplierInvoiceId) return round2(part);
    pool = round2(pool - part);
  }
  return 0;
}

module.exports = { orderMoney, moneyOf, withMoney, billsWithRoom, paymentsWaiting, comingFromOrder };
