"use strict";
/**
 * A day as a person reads it, for a sentence the server writes: "2026-12-01" is
 * "01/12/2026". It takes an ISO day or moment, or a Date (a `date` column).
 * Anything else comes back as it was.
 */
function dayFirst(value) {
  const iso = value instanceof Date ? value.toISOString() : String(value ?? "");
  const [, year, month, day] = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso) || [];
  return day ? `${day}/${month}/${year}` : iso;
}

module.exports = { dayFirst };
