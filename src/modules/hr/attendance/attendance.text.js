/**
 * Dates in the words a person reads (DIS-01).
 *
 * A lateness query is read by the person it is about, and it read
 * "Weekly lateness — 2026-11-23 → 2026-11-29": ISO dates, an em dash and an
 * arrow. Dates a person reads are day-first (FRONTEND_GUIDE §3.12); the stored
 * `work_date` stays ISO.
 */
"use strict";

/** "2026-11-23" (or a Date) → "23/11/2026". Anything unreadable comes back as given. */
function dayFirst(value) {
  if (value === null || value === undefined || value === "") return "";
  // node-postgres reads a `date` column as LOCAL midnight, so a Date is read
  // in local parts: toISOString() would move it a day back east of Greenwich.
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return "";
    const p2 = (n) => String(n).padStart(2, "0");
    return `${p2(value.getDate())}/${p2(value.getMonth() + 1)}/${value.getFullYear()}`;
  }
  const iso = String(value).slice(0, 10);
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : String(value);
}

module.exports = { dayFirst };
