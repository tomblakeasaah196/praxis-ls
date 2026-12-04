/**
 * Searching a payslip by the month the way a French reader says it.
 *
 * The database names months in English ("August 2026"), so "août" found
 * nothing. The period is a code ("2026-08"), so the French name is turned into
 * the month number here and matched against the code, which needs no locale in
 * the database at all.
 */
"use strict";

const FR_MONTHS = [
  "janvier", "février", "mars", "avril", "mai", "juin",
  "juillet", "août", "septembre", "octobre", "novembre", "décembre",
];

/** Lower case, accents off: "Août" and "aout" are the same word to a person typing. */
const fold = (s) => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();

/**
 * Which months a search text names in French, and which year if it says one.
 * A prefix counts ("ao" is août, "ju" is juin and juillet) because that is how
 * a search box is used. Under two letters names nothing: "j" would be five months.
 *
 * @returns {{ months: string[], year: string|null }} months as "01".."12"
 */
function frenchMonthSearch(text) {
  const words = fold(text).split(/\s+/).filter(Boolean);
  const year = words.find((w) => /^\d{4}$/.test(w)) || null;
  const names = words.filter((w) => w !== year);
  if (names.length !== 1 || names[0].length < 2) return { months: [], year: null };
  const months = FR_MONTHS
    .map((m, i) => [fold(m), String(i + 1).padStart(2, "0")])
    .filter(([m]) => m.startsWith(names[0]))
    .map(([, n]) => n);
  return { months, year: months.length ? year : null };
}

module.exports = { frenchMonthSearch, FR_MONTHS };
