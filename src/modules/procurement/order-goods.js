/**
 * What of a purchase order arrived and what is still to come, and in the same
 * way what of a purchase request was ordered (BIL-13).
 *
 * Neither is stored: each is worked out from the papers that say it, the
 * receipts of an order and the orders of a request, so the two never disagree.
 *
 * A line of a receipt is the order's line of the same charge, or of the same
 * words when it names none, as the three-way match reads them. One ordered on
 * two lines fills the first, then the second.
 */
"use strict";

const words = (s) => String(s || "").trim().replace(/\s+/g, " ").toLowerCase();
const qty = (n) => Math.round(Number(n || 0) * 10000) / 10000;

/** Finds which of `lines` another line is about: its key, or null when it is about none. */
function finder(lines) {
  const byWords = new Map();
  const ids = new Set();
  for (const l of lines) {
    const key = l.dictionary_item_id || `=${words(l.label)}`;
    if (l.dictionary_item_id) ids.add(key);
    if (!byWords.has(words(l.label))) byWords.set(words(l.label), key);
  }
  return (l) => {
    if (l.dictionary_item_id && ids.has(l.dictionary_item_id)) return l.dictionary_item_id;
    return byWords.get(words(l.label)) || null;
  };
}

/**
 * `wanted` lines ({ qty }) against the `given` ones ({ qty }). `papers` is how
 * many papers gave something, and `whole` says one of them gave all of it without
 * saying what: a receipt made before receipts had lines.
 *
 * state: NONE, PART or ALL. With no line to compare, one paper is all of it.
 */
function cover(wanted, given, { papers = 0, whole = false } = {}) {
  const find = finder(wanted);
  const pool = new Map();
  for (const g of given) {
    const key = find(g);
    if (key) pool.set(key, qty((pool.get(key) || 0) + Number(g.qty || 0)));
  }
  const lines = wanted.map((w) => {
    const key = find(w);
    const asked = qty(w.qty);
    const done = whole ? asked : Math.min(asked, pool.get(key) || 0);
    pool.set(key, qty((pool.get(key) || 0) - done));
    return { ...w, key, asked, done, left: qty(asked - done) };
  });
  const all = papers > 0 && lines.every((l) => l.left <= 0);
  return { state: all ? "ALL" : lines.some((l) => l.done > 0) ? "PART" : "NONE", lines };
}

const ITEMS = `COALESCE((SELECT jsonb_agg(jsonb_build_object('dictionary_item_id', i.dictionary_item_id, 'label', i.label, 'qty', i.qty)
                                          ORDER BY i.line_no NULLS FIRST, i.po_item_id)
                          FROM purchase_order_item i WHERE i.po_id = po.po_id), '[]')`;

const ARRIVED = `
  SELECT po.po_id, po.status, ${ITEMS} AS wanted,
         COALESCE((SELECT jsonb_agg(jsonb_build_object('dictionary_item_id', l.dictionary_item_id, 'label', l.label, 'qty', l.received))
                     FROM goods_received_line l JOIN goods_received_note g ON g.grn_id = l.grn_id WHERE g.po_id = po.po_id), '[]') AS given,
         (SELECT COUNT(*)::int FROM goods_received_note g WHERE g.po_id = po.po_id) AS papers,
         EXISTS (SELECT 1 FROM goods_received_note g WHERE g.po_id = po.po_id
                   AND NOT EXISTS (SELECT 1 FROM goods_received_line l WHERE l.grn_id = g.grn_id)) AS whole
    FROM purchase_order po WHERE po.po_id = ANY($1::uuid[])`;

/** What arrived of several orders, by order: `state`, and each line ordered, received and still to come. */
async function goodsOf(client, poIds) {
  const ids = [...new Set((poIds || []).filter(Boolean))];
  if (!ids.length) return new Map();
  const { rows } = await client.query(ARRIVED, [ids]);
  return new Map(rows.map((r) => {
    // Said received by hand before receipts were the only way to say it.
    const byHand = r.status === "RECEIVED" && r.papers === 0;
    const { state, lines } = cover(r.wanted, r.given, { papers: byHand ? 1 : r.papers, whole: r.whole || byHand });
    return [r.po_id, {
      state,
      items: lines.map((l) => ({ key: l.key, dictionary_item_id: l.dictionary_item_id, label: l.label, ordered: l.asked, received: l.done, to_come: l.left })),
    }];
  }));
}

const LINES = `COALESCE((SELECT jsonb_agg(jsonb_build_object('dictionary_item_id', l.dictionary_item_id, 'label', l.label, 'qty', l.qty, 'unit_price', l.unit_price)
                                          ORDER BY l.line_no NULLS FIRST, l.purchase_request_line_id)
                          FROM purchase_request_line l WHERE l.pr_id = pr.pr_id), '[]')`;

const ORDERED = `
  SELECT pr.pr_id, ${LINES} AS wanted,
         COALESCE((SELECT jsonb_agg(jsonb_build_object('dictionary_item_id', i.dictionary_item_id, 'label', i.label, 'qty', i.qty))
                     FROM purchase_order_item i JOIN purchase_order po ON po.po_id = i.po_id
                    WHERE po.pr_id = pr.pr_id AND po.status <> 'CANCELLED'), '[]') AS given,
         COALESCE((SELECT jsonb_agg(jsonb_build_object('po_id', po.po_id, 'ref', po.doc_number, 'status', po.status) ORDER BY po.created_at, po.po_id)
                     FROM purchase_order po WHERE po.pr_id = pr.pr_id AND po.status <> 'CANCELLED'), '[]') AS orders
    FROM purchase_request pr WHERE pr.pr_id = ANY($1::uuid[])`;

/** What was ordered of several requests, by request: `state`, its orders, and each line asked, ordered and still to order. A draft counts, a cancelled one does not. */
async function ordersOf(client, prIds) {
  const ids = [...new Set((prIds || []).filter(Boolean))];
  if (!ids.length) return new Map();
  const { rows } = await client.query(ORDERED, [ids]);
  return new Map(rows.map((r) => {
    const { state, lines } = cover(r.wanted, r.given, { papers: r.orders.length });
    return [r.pr_id, {
      state,
      orders: r.orders,
      lines: lines.map((l) => ({ dictionary_item_id: l.dictionary_item_id, label: l.label, qty: l.asked, unit_price: Number(l.unit_price || 0), ordered: l.done, to_order: l.left })),
    }];
  }));
}

module.exports = { cover, finder, goodsOf, ordersOf };
