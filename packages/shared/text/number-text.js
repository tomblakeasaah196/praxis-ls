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
 * `readColumn(cells)` looks for a cell that settles what its comma and its point
 * are, and gives back the reader for every one of them. An amount of money
 * settles it too: none has three decimals, so "950,000 XAF" and "950.000 XAF"
 * are both nine hundred and fifty thousand, whatever the language. One copy, for the Excel export
 * (assistant.export.js) and the panel's own sort (right-pane.tsx), so a column
 * never sorts one way and totals another.
 *
 * PURE, and requires nothing: the client imports it by deep path.
 */

/** Spaces French groups thousands with: ordinary, no-break, narrow no-break. */
const SPACES = /[\s\u00A0\u202F]/g;

/** Optional sign or bracket, digits with , . or space grouping, and a % or a currency, « F CFA » and € included. */
const NUMBER = /^\(?\s*([-+\u2212]?)\s*(?:(XAF|XOF|EUR|USD|GBP|FCFA|[\u20AC$\u00A3])\s*)?(\d[\d.,\s\u00A0\u202F]*)\s*\)?\s*(%|[A-Z]{3}|F[\s\u00A0\u202F]?CFA|[\u20AC$\u00A3])?\s*\)?$/;

const SIGNS = { "\u20AC": "EUR", $: "USD", "\u00A3": "GBP" };

/** A currency said by a column's heading: "Montant (XAF)", "Amount FCFA", "Prix €". */
const MONEY = /(?:^|[^A-Z])(?:XAF|XOF|FCFA|CFA|EUR|USD|GBP)(?![A-Z])|[\u20AC$\u00A3]/;

/** A comma nobody can read as grouping: "0,5", "12,75", "1 250,500". */
const DECIMAL_COMMA = /^0,\d|,\d{1,2}$|,\d{4,}$|[\s\u00A0\u202F]\d{3},\d+$/;

/** A comma nobody can read as a decimal: "1,250,000", "1,250.50". */
const GROUPING_COMMA = /,\d{3},\d{3}|,\d{3}\.\d/;

/** The digits of a cell, without its sign, brackets, percent or currency. */
function digitsOf(cell) {
  const m = NUMBER.exec(String(cell === null || cell === undefined ? "" : cell).trim());
  return m ? m[3].trim() : null;
}

/** The unit of a cell, a currency as its code. */
const unitOf = (m) => {
  const said = (m[4] || m[2] || "").replace(SPACES, "");
  return SIGNS[said] || said || null;
};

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
 * @param {boolean} [points] the point groups thousands: "250.000" is 250 000
 * @returns {{ value: number, unit: string|null }|null}
 */
function numberIn(cell, comma = false, points = false) {
  const text = String(cell === null || cell === undefined ? "" : cell).trim();
  const m = NUMBER.exec(text);
  if (!m) return null;
  let digits = m[3].replace(SPACES, "");
  if (points) digits = digits.replace(/\./g, "").replace(",", ".");
  else if (comma) digits = (digits.includes(",") ? digits.replace(/\./g, "") : digits).replace(",", ".");
  else digits = digits.replace(/,/g, "");
  // A second decimal mark means it was never a number (a version, an id).
  if (!/^\d+(\.\d*)?$/.test(digits)) return null;
  const n = Number(digits);
  if (!Number.isFinite(n)) return null;
  const negative = /^\(.*\)/.test(text) || m[1] === "-" || m[1] === "\u2212";
  return { value: negative ? -n : n, unit: unitOf(m) };
}

/** Whether the point groups thousands in these cells: "1.250.000", "1.250,50", and "250.000" for money. */
function pointGroups(cells, money) {
  const dotted = cells.map(digitsOf).filter((d) => d && d.includes("."));
  if (dotted.some((d) => /\.\d{3}\.\d{3}|\.\d{3},\d/.test(d))) return true;
  return money && dotted.length > 0 && dotted.every((d) => /^[1-9]\d{0,2}\.\d{3}$/.test(d));
}

/**
 * The reader of one column: what `numberIn` gives for each of its cells, with
 * the comma and the point meaning the same thing in all of them.
 *
 * @param {Array<unknown>} cells
 * @param {{ header?: string, french?: boolean, money?: boolean }} [about] the
 *   heading, the language where the cells do not say, and whether it is known
 *   to be money
 */
function readColumn(cells, { header = "", french = false, money = false } = {}) {
  const texts = (cells || []).map((c) => String(c === null || c === undefined ? "" : c).trim()).filter(Boolean);
  const isMoney = money || MONEY.test(String(header)) || texts.some((c) => {
    const m = NUMBER.exec(c);
    const unit = m && unitOf(m);
    return Boolean(unit) && unit !== "%";
  });
  const comma = commaIsDecimal(texts, french && !isMoney);
  const points = pointGroups(texts, isMoney);
  return (cell) => numberIn(cell, comma, points);
}

exports.readColumn = readColumn;
exports.commaIsDecimal = commaIsDecimal;
exports.numberIn = numberIn;
