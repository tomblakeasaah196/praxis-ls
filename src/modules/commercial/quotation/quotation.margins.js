/**
 * Sales & CRM, Margins (MOD-27): what our quotations earn, added up.
 *
 * Totals only, never one line per quotation (owner, 23/12/2026: "it gives like
 * just totals not individual lines"). One quotation's margin is on its own
 * Margin tab, and the Quotations list shows it beside each row. This replaced
 * the Margin Simulation screen, whose rows were what-ifs saved one by one.
 *
 * ── WHAT COUNTS ─────────────────────────────────────────────────────────────
 *
 * Each offer once, at the version last sent: a revision being drafted is not an
 * offer yet, and the version it replaced no longer is one (repo COUNTS_ONCE).
 * A quotation with no charge on it has nothing to earn and is left out.
 *
 * The margin is the Margin tab's (packages/shared `quotation.figuresOf`): the price of
 * every line less what each costs, before VAT. A line nobody costed counts at
 * 0, so its quotation reads too well, and the number of those is returned
 * rather than hidden.
 *
 * ONE CURRENCY AT A TIME. A quotation in euros and one in francs are not added
 * together, and turning one into the other needs a rate the quotation does not
 * carry. The reader picks; the currency most quotations are in comes first.
 */
"use strict";

const repo = require("./quotation.repo");
const { quotation: { marginOf } } = require("@praxis/shared");
const { monthsBack } = require("../../../shared/date/months-back");
const { decimalsTable } = require("../../../shared/finance/currency-decimals");
const { timezoneOf } = require("../../dashboard/workspace/workspace.time");

/** The windows the screen offers, in months. */
const WINDOWS = [3, 6, 12, 24];
const DEFAULT_WINDOW = 12;
/** In the order an offer goes through them. Invoiced is an accepted offer. */
const STATUSES = ["DRAFT", "SENT", "ACCEPTED", "REJECTED", "EXPIRED"];
const statusOf = (r) => (r.status === "CONVERTED" ? "ACCEPTED" : r.status);

const num = (v) => Number(v) || 0;

function totalsOf(rows, decimals) {
  return {
    quotations: rows.length,
    ...marginOf(rows.reduce((a, r) => a + num(r.price), 0), rows.reduce((a, r) => a + num(r.cost), 0), decimals),
    uncosted: rows.filter((r) => num(r.uncosted) > 0).length,
  };
}

/** The lowest margin first: this is read to find what to price higher. */
function groupsOf(rows, decimals, keyOf, nameOf) {
  const groups = new Map();
  for (const r of rows) {
    const key = keyOf(r) || null;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(r);
  }
  return [...groups]
    .map(([key, list]) => ({ key, ...nameOf(list[0]), ...totalsOf(list, decimals) }))
    // One with no price has no percentage. It goes last, not first as if at 0 %.
    .sort((a, b) => (a.percent ?? Infinity) - (b.percent ?? Infinity) || b.price - a.price);
}

/** Pure: the report over rows already read. `decimalsOf` gives a currency's decimals (`decimalsTable`). */
function reportOf(rows, { window, status = null, currency = null, decimalsOf }) {
  const counts = new Map();
  for (const r of rows) counts.set(r.currency, (counts.get(r.currency) || 0) + 1);
  const currencies = [...counts]
    .map(([code, quotations]) => ({ currency: code, quotations }))
    .sort((a, b) => b.quotations - a.quotations || a.currency.localeCompare(b.currency));
  const chosen = counts.has(currency) ? currency : currencies.length ? currencies[0].currency : "XAF";
  const decimals = decimalsOf(chosen);

  const inCurrency = rows.filter((r) => r.currency === chosen);
  const shown = status ? inCurrency.filter((r) => statusOf(r) === status) : inCurrency;
  return {
    currency: chosen,
    currencies,
    months: window.length,
    status,
    totals: totalsOf(shown, decimals),
    by_status: STATUSES.map((s) => ({ status: s, ...totalsOf(inCurrency.filter((r) => statusOf(r) === s), decimals) })).filter((s) => s.quotations > 0),
    by_month: window.map((month) => ({ month, ...totalsOf(shown.filter((r) => r.month === month), decimals) })),
    by_service: groupsOf(shown, decimals, (r) => r.service_type_id, (r) => ({ name_en: r.service_en || null, name_fr: r.service_fr || null })),
    by_client: groupsOf(shown, decimals, (r) => r.party_id, (r) => ({ name_en: r.party_name || null, name_fr: r.party_name || null })),
  };
}

async function margins(client, { months, status = null, currency = null } = {}) {
  const span = WINDOWS.includes(Number(months)) ? Number(months) : DEFAULT_WINDOW;
  const timeZone = await timezoneOf(client);
  const window = monthsBack(span, timeZone);
  const rows = await repo.marginRows(client, { since: `${window[0]}-01`, timeZone });
  return reportOf(rows, { window, status: STATUSES.includes(status) ? status : null, currency, decimalsOf: await decimalsTable(client) });
}

module.exports = { WINDOWS, DEFAULT_WINDOW, STATUSES, margins, reportOf, totalsOf };
