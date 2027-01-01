/**
 * A client's or a supplier's last activity: "the date of their latest file,
 * invoice, payment or message, so you can spot who has gone quiet" (owner,
 * 30/12/2026). A quotation asked of us, and an order we placed, are activity too.
 *
 * Each source belongs to a module and counts for a reader who may open that
 * module: a fact about another module is not told to somebody without it (owner,
 * 08/12/2026). So two readers can be given two days, each of them the last one
 * they may open. An email counts when the reader may open its conversation
 * (mail/mail/thread.repo.js `lastOnEntity`).
 *
 * A paper counts by its own date, not by the day it was typed in: last year's
 * invoices brought in this morning are not today's activity. One dated ahead of
 * today counts by the day it was entered.
 */
"use strict";

const paperDay = (own) => `CASE WHEN ${own} <= (SELECT company_today()) THEN ${own} ELSE created_at::date END`;
/** A moment, or a day alone: a page says "3 hours ago" of the first and "today" of the second. */
const moment = (what, module, expr, from) => ({ what, module, sql: `SELECT '${what}' AS what, max(${expr}) AS at, NULL::date AS day FROM ${from}` });
const day = (what, module, expr, from) => ({ what, module, sql: `SELECT '${what}' AS what, NULL::timestamptz AS at, max(${expr}) AS day FROM ${from}` });

const SOURCES = Object.freeze({
  client: [
    moment("FILE", "MOD-29", "created_at", "dossier_visible WHERE client_id = $1"),
    moment("QUOTATION", "MOD-27", "COALESCE(sent_at, created_at)", "quotation WHERE client_id = $1"),
    day("INVOICE", "MOD-51", paperDay("issued_on"), "invoice WHERE client_id = $1"),
    day("PAYMENT", "MOD-52", paperDay("received_on"), "payment_receipt WHERE client_id = $1"),
    day("PAYMENT", "MOD-50", paperDay("received_on"), "advance WHERE client_id = $1"),
    moment("MESSAGE", "MOD-64C", "created_at", "client_message WHERE client_id = $1"),
  ],
  supplier: [
    moment("ORDER", "MOD-60", "created_at", "purchase_order WHERE supplier_id = $1"),
    day("INVOICE", "MOD-61", paperDay("invoice_date"), "supplier_invoice WHERE supplier_id = $1"),
    day("PAYMENT", "MOD-61", paperDay("paid_on"), "supplier_invoice_payment WHERE supplier_invoice_id IN (SELECT supplier_invoice_id FROM supplier_invoice WHERE supplier_id = $1)"),
    day("PAYMENT", "MOD-60", paperDay("paid_on"), "purchase_order_payment WHERE po_id IN (SELECT po_id FROM purchase_order WHERE supplier_id = $1)"),
  ],
});
const EMAIL_MODULE = "MOD-72";

/** Whose module each source is, for asking once what the reader may open. */
const modulesOf = (kind) => (SOURCES[kind] ? [...new Set([...SOURCES[kind].map((s) => s.module), EMAIL_MODULE])] : []);

/** When it was, as a time to compare: a day is its first moment. */
const time = (found) => (found ? new Date(found.at).getTime() : -Infinity);

/** The latest of what the reader may open, email aside: `{ what, at }`, or null. */
async function lastPaper(client, { kind, id, seen }) {
  const open = SOURCES[kind].filter((s) => seen.has(s.module));
  if (!open.length) return null;
  const { rows: [last] } = await client.query(
    `SELECT s.what, s.at, s.day FROM (${open.map((s) => s.sql).join(" UNION ALL ")}) s
      WHERE COALESCE(s.at, s.day) IS NOT NULL
      ORDER BY COALESCE(s.at, s.day) DESC LIMIT 1`,
    [id],
  );
  return last ? { what: last.what, at: last.at || last.day } : null;
}

const latest = (a, b) => (time(b) > time(a) ? b : a);

module.exports = { SOURCES, EMAIL_MODULE, modulesOf, lastPaper, latest };
