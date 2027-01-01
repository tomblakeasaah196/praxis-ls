/**
 * Why clients refuse our quotations, added up (QUO-12, MOD-27).
 *
 * A reason was read on one refused quotation at a time, in the bell and in an
 * email: nobody could see that prices lose more offers than dates do. This
 * counts each reason over a period, with what those offers were worth, and the
 * Quotations list shows the ones behind a reason (`reason` and `months`).
 *
 * The two read the same rows: the count is the length of the list. So every
 * refusal counts, a version that was then revised too. The client did refuse it.
 *
 * Amounts are with VAT, as the client read them, and one per currency: euros
 * and francs are never added together. Null for whoever may not see money.
 */
"use strict";

const repo = require("./quotation.repo");
const { WINDOWS, DEFAULT_WINDOW } = require("./quotation.margins");
const presets = require("../../../services/signatures/presets");
const { monthsBack } = require("../../../shared/date/months-back");
const { timezoneOf } = require("../../dashboard/workspace/workspace.time");

/** The first day counted, over the months the Margins screen offers: 3, 6, 12 or 24, the current one included. */
async function periodOf(client, months) {
  const span = WINDOWS.includes(Number(months)) ? Number(months) : DEFAULT_WINDOW;
  const timeZone = await timezoneOf(client);
  return { months: span, since: `${monthsBack(span, timeZone)[0]}-01`, timeZone };
}

async function refusals(client, { months } = {}, { canSeeFinancials = false } = {}) {
  const period = await periodOf(client, months);
  // The reasons on offer are there even at 0: that no one left for the dates is an answer too.
  const byReason = new Map((await presets.reasons(client, { kind: "DECLINE", docType: "QUOTATION" }))
    .map(({ reason_code, label_en, label_fr }) => [reason_code, { reason_code, label_en, label_fr, quotations: 0, amounts: [] }]));
  for (const { reason_code, label_en, label_fr, currency, quotations, total } of await repo.refusalRows(client, period)) {
    const seen = byReason.get(reason_code) || { reason_code, label_en, label_fr, quotations: 0, amounts: [] };
    seen.quotations += quotations;
    seen.amounts.push({ currency, total: Number(total) || 0, quotations });
    byReason.set(reason_code, seen);
  }
  const reasons = [...byReason.values()]
    .map((r) => ({
      ...r,
      // The currency most of them are in comes first.
      amounts: canSeeFinancials
        ? r.amounts.sort((a, b) => b.quotations - a.quotations || a.currency.localeCompare(b.currency)).map(({ currency, total }) => ({ currency, total }))
        : null,
    }))
    // What loses the most offers first, then as they are offered; those that say nothing, last.
    .sort((a, b) => Number(a.reason_code === null) - Number(b.reason_code === null) || b.quotations - a.quotations);
  return { months: period.months, since: period.since, refused: reasons.reduce((n, r) => n + r.quotations, 0), money_visible: canSeeFinancials, reasons };
}

module.exports = { refusals, periodOf };
