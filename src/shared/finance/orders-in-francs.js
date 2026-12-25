/**
 * What purchase orders add up to, in francs (E2E-95). An order has a currency
 * and no rate of its own, so the rate of its day says. One whose currency has
 * none that day is left out and named under `unconverted`: never added as if
 * its amount were francs.
 */
"use strict";

const fx = require("./foreign-currency");
const { sumOf } = require("@praxis/shared").rounding;

/** `where` is the caller's own SQL over `purchase_order`, with its `params`. */
async function ordersInFrancs(client, where, params = []) {
  const { rows } = await client.query(
    `SELECT currency, CASE WHEN currency = '${fx.BASE}' THEN NULL ELSE created_at::date::text END AS day,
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

module.exports = { ordersInFrancs };
