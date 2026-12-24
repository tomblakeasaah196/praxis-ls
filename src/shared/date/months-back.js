/**
 * The months a "last N months" report covers.
 *
 * The current month counts as one of them, so "3 months" on 23 December is
 * October, November and December. "Current" is the company's own month: at
 * 23:30 UTC on 31 December it is already January in Douala, and a report that
 * read UTC would leave New Year's Day out of its own month.
 */
"use strict";

/** `span` months ending with the current one in `timeZone`, oldest first:
 *  ["2026-10", "2026-11", "2026-12"]. */
function monthsBack(span, timeZone, now = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit" }).formatToParts(now);
  const get = (t) => Number(parts.find((p) => p.type === t).value);
  const last = get("year") * 12 + (get("month") - 1);
  return Array.from({ length: span }, (_, i) => {
    const m = last - (span - 1 - i);
    return `${Math.floor(m / 12)}-${String((m % 12) + 1).padStart(2, "0")}`;
  });
}

module.exports = { monthsBack };
