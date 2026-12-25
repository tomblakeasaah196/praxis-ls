"use strict";
/**
 * The number inside a cell written for people, in English or in French.
 *
 * An answer's table reaches the screen and the Excel export as TEXT, and the two
 * languages use the comma for opposite things: "1,250" is one thousand two
 * hundred and fifty in English and one and a quarter in French. Everything read
 * the English way turned a French answer's 1 250,50 into 125 050 in the
 * spreadsheet, and 19,25 % into 1 925 % (24/12/2026).
 *
 * One cell can be unreadable alone ("12,500"), so a COLUMN is read as a whole:
 * `commaIsDecimal(cells)` looks for a cell that settles it, and `numberIn(cell,
 * comma)` reads each one the same way. One copy, for the Excel export
 * (assistant.export.js) and the panel's own sort (right-pane.tsx), so a column
 * never sorts one way and totals another.
 *
 * PURE, and requires nothing: the client imports it by deep path.
 */

/** Spaces French groups thousands with: ordinary, no-break, narrow no-break. */
const SPACES = /[\s\u00A0\u202F]/g;

/** Optional sign or bracket, digits with , . or space grouping, optional % or currency code. */
const NUMBER = /^\(?\s*([-+\u2212]?)\s*(\d[\d.,\s\u00A0\u202F]*)\s*\)?\s*(%|[A-Z]{3}|FCFA)?\s*\)?$/;

/** A comma nobody can read as grouping: "0,5", "12,75", "1 250,500". */
const DECIMAL_COMMA = /^0,\d|,\d{1,2}$|,\d{4,}$|[\s\u00A0\u202F]\d{3},\d+$/;

/** A comma nobody can read as a decimal: "1,250,000", "1,250.50". */
const GROUPING_COMMA = /,\d{3},\d{3}|,\d{3}\.\d/;

/** The digits of a cell, without its sign, brackets, percent or currency. */
function digitsOf(cell) {
  const m = NUMBER.exec(String(cell === null || cell === undefined ? "" : cell).trim());
  return m ? m[2].trim() : null;
}

/**
 * Whether the comma is the decimal mark in these cells, read together.
 *
 * @param {Array<unknown>} cells one column
 * @param {boolean} [otherwise] what to answer when no cell settles it
 */
function commaIsDecimal(cells, otherwise = false) {
  for (const cell of cells || []) {
    const digits = digitsOf(cell);
    if (!digits || !digits.includes(",")) continue;
    if (GROUPING_COMMA.test(digits)) return false;
    // "1.250,50": the point groups and the comma is the decimal.
    if (/\.\d{3},\d/.test(digits)) return true;
    if (DECIMAL_COMMA.test(digits)) return true;
  }
  return otherwise;
}

/**
 * The number in one cell, or null when the cell is not one. A percentage comes
 * back in points (19,25 % is 19.25). "SBX-2026-0001", a date and a version
 * number are not numbers and stay text.
 *
 * @param {unknown} cell
 * @param {boolean} [comma] the comma is the decimal mark (see commaIsDecimal)
 * @returns {{ value: number, unit: string|null }|null}
 */
function numberIn(cell, comma = false) {
  const text = String(cell === null || cell === undefined ? "" : cell).trim();
  const m = NUMBER.exec(text);
  if (!m) return null;
  let digits = m[2].replace(SPACES, "");
  if (comma) digits = (digits.includes(",") ? digits.replace(/\./g, "") : digits).replace(",", ".");
  else digits = digits.replace(/,/g, "");
  // A second decimal mark means it was never a number (a version, an id).
  if (!/^\d+(\.\d*)?$/.test(digits)) return null;
  const n = Number(digits);
  if (!Number.isFinite(n)) return null;
  const negative = /^\(.*\)$/.test(text) || m[1] === "-" || m[1] === "\u2212";
  return { value: negative ? -n : n, unit: m[3] || null };
}

exports.commaIsDecimal = commaIsDecimal;
exports.numberIn = numberIn;
