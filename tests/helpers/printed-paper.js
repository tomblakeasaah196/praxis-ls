"use strict";
/**
 * A printed page that has prices, read as a person reads it: the figures in its
 * columns and what stands under them, never the data it was built from. So a
 * test can add the page up the way a client or a tax officer does.
 *
 *   rows   [{ label, qty, unit, vat, amount }], a family's heading left out
 *   parts  [[words, amount]], what stands above the total
 *   total  the amount beside "Total"
 *   after  [[words, amount]], what stands under it (an advance, what is left)
 *
 * The rest reads the approved look box by box (sheet.js): `boxes`, `box`,
 * `summary`, `signers`.
 */
const text = (html) => html.replace(/<style[^>]*>[\s\S]*?<\/style>/g, " ").replace(/<[^>]*>/g, " ").replace(/&amp;/g, "&").replace(/&#39;/g, "'").replace(/[\s\u00a0\u202f]+/g, " ").trim();
const figure = (s) => (/\d/.test(s) ? Number(s.replace(/[^\d,.-]/g, "").replace(",", ".")) : null);
const rowsOf = (table) => [...table.matchAll(/<tr([^>]*)>([\s\S]*?)<\/tr>/g)].map(([, attr, inner]) => ({
  attr, cells: [...inner.matchAll(/<t[hd]([^>]*)>([\s\S]*?)<\/t[hd]>/g)].map(([, a, c]) => ({ wide: /colspan/.test(a), text: text(c) })),
}));

/** The rows of every price table on the page: a long costing repeats its heading. */
function priceRows(html) {
  const out = [];
  for (const [, table] of html.matchAll(/<table[^>]*>([\s\S]*?)<\/table>/g)) {
    const [head, ...body] = rowsOf(table);
    const at = (name) => (head ? head.cells.findIndex((c) => name.test(c.text)) : -1);
    const col = { label: at(/^(Description|Désignation)/), qty: at(/^(Qty|Qté)/), unit: at(/^(Unit|P\.U\.|Prix unitaire)/), vat: at(/^(VAT|TVA)/), amount: at(/^(Amount|Montant)/) };
    if (col.label < 0 || col.amount < 0) continue;
    for (const { cells } of body) {
      if (!cells.length || cells.some((c) => c.wide)) continue;
      const read = (key) => (col[key] < 0 ? null : figure(cells[col[key]].text));
      out.push({ label: cells[col.label].text, qty: read("qty"), unit: read("unit"), vat: read("vat"), amount: read("amount") });
    }
  }
  return out;
}

/** The rows of boxes under the figures: the parts and the total, then what comes off it and what is left. */
const sums = (html) => [...html.matchAll(/<div class="s-sum"[^>]*>([\s\S]*?)(?=<div class="(?:s-sum|blk|grow|strip|sfoot|pair)"|$)/g)].map((m) => m[1]);

/** What stands under the rows, in order, `grand` on a total. */
function under(html) {
  const table = /<table class="(?:totals|cst-tot)">([\s\S]*?)<\/table>/.exec(html);
  if (table) {
    // "of which" says again a part of the row above it.
    return rowsOf(table[1]).filter((r) => !/"sub"/.test(r.attr)).map((r) => ({ words: r.cells[0].text, amount: figure(r.cells[1].text), grand: /"(grand|g)"/.test(r.attr) }));
  }
  return sums(html).flatMap((block) => {
    const net = block.indexOf('class="net"');
    return [...block.matchAll(/<div class="k">([\s\S]*?)<\/div><div class="v"[^>]*>([\s\S]*?)<\/div>/g)]
      .map((m) => ({ words: text(m[1]), amount: figure(text(m[2])), grand: m.index > net }));
  });
}

function readPaper(html) {
  const list = under(html);
  const at = list.findIndex((r) => r.grand);
  const pair = (r) => [r.words, r.amount];
  return { rows: priceRows(html), parts: list.slice(0, at).map(pair), total: list[at].amount, after: list.slice(at + 1).map(pair), text: text(html) };
}

/**
 * Every box of the approved look, in the order a person meets them: its small
 * heading, what it holds, and the lines under that. A total's last box has the
 * amount in words under it.
 */
const boxes = (html) => [...html.matchAll(/<div class="k">([\s\S]*?)<\/div><div class="v[^"]*"[^>]*>([\s\S]*?)<\/div>(?:<div class="(sub|w)">([\s\S]*?)<\/div>)?/g)]
  .map(([, label, value, kind, more]) => ({ label: text(label), value: text(value), ...(kind ? { [kind === "w" ? "words" : "sub"]: text(more) } : {}) }));

/** What one box holds, by its heading; undefined when the page has no such box. */
const box = (html, label) => (boxes(html).find((b) => b.label === label) || {}).value;

/** The boxes along the foot of the figures, as [heading, amount]: parts, total, and what comes off it. */
const summary = (html) => sums(html).flatMap(boxes).map((b) => [b.label, b.value]);

/** The names over the places where people sign. */
const signers = (html) => [...html.matchAll(/<div class="sb"[^>]*><div class="hd"[^>]*>([\s\S]*?)<\/div>/g)].map((m) => text(m[1]));

/** Amounts added up, without the dust binary leaves on cents. */
const add = (amounts) => Math.round(amounts.reduce((n, v) => n + (v || 0), 0) * 100) / 100;

/**
 * What a reader who adds the page up finds: the amounts of its rows with their
 * VAT, and the parts above the total. Both are the total on a page that adds up.
 */
const addedUp = (paper) => ({ rows: add([...paper.rows.map((r) => r.amount), ...paper.rows.map((r) => r.vat)]), parts: add(paper.parts.map(([, amount]) => amount)) });

module.exports = { readPaper, addedUp, text, boxes, box, summary, signers, priceRows };
