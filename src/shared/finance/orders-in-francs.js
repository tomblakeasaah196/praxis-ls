/**
 * What purchase orders add up to, in francs (E2E-95). An order has a currency
 * and no rate of its own, so the rate of its day says. One whose currency has
 * none that day is left out and named under `unconverted`: never added as if
 * its amount were francs.
 */
"use strict";

const fx = require("./foreign-currency");
const { decimalsOf } = require("./currency-decimals");
const { round, sumOf } = require("@praxis/shared").rounding;

/** `where` is the caller's own SQL over `purchase_order`, with its `params`. */
async function ordersInFrancs(client, where, params = []) {
  const { rows } = await client.query(
    `SELECT currency, CASE WHEN currency = '${fx.BASE}' THEN NULL ELSE company_today(created_at)::text END AS day,
            COUNT(*)::int AS n, COALESCE(SUM(total_ttc), 0) AS total
       FROM purchase_order WHERE ${where} GROUP BY 1, 2`,
    params,
  );
  const amounts = [];
  const unconverted = { count: 0, currencies: [] };
  for (const r of rows) {
    const francs = await fx.francsOrNull(client, Number(r.total), r.currency, r.day || undefined);
    if (francs !== null) amounts.push(francs);
    else {
      unconverted.count += r.n;
      if (!unconverted.currencies.includes(r.currency)) unconverted.currencies.push(r.currency);
    }
  }
  return { count: rows.reduce((s, r) => s + r.n, 0), total: sumOf(amounts, 2), unconverted };
}

/**
 * The same for a list: each order with `total_ttc_xaf`, null where its currency
 * has no rate, so a total over the page never adds euros to francs. `day` is the
 * order's own (a date as text), and does not leave with the rows.
 */
async function eachInFrancs(client, rows) {
  if (!rows.length) return rows;
  const decimals = await decimalsOf(client, fx.BASE);
  const rates = new Map();
  for (const { currency, day } of rows) {
    const key = `${currency} ${day}`;
    if (!rates.has(key)) rates.set(key, await fx.rateOrNull(client, currency, day || undefined));
  }
  return rows.map(({ day, ...r }) => {
    const rate = rates.get(`${r.currency} ${day}`);
    return { ...r, total_ttc_xaf: rate === null ? null : rate === 1 ? Number(r.total_ttc || 0) : round(Number(r.total_ttc || 0) * rate, decimals) };
  });
}

module.exports = { ordersInFrancs, eachInFrancs };
