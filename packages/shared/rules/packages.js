"use strict";
/**
 * What a cargo is packed as: rows of identical packages, each with its size in
 * centimetres when the client knows it (E2E-19). Air freight is priced on the
 * larger of its weight and its volume, so a request with neither count nor size
 * cannot be priced.
 *
 * One reader for the website, the portal, the desk and the paper, so a volume
 * is worked out once. A row is `{ qty, length_cm, width_cm, height_cm }`.
 */
const MAX_ROWS = 20;
const MAX_SIDE_CM = 10000;

const rowsOf = (rows) => (Array.isArray(rows) ? rows : []).filter((r) => r && Number(r.qty) > 0);
const sides = (r) => [r.length_cm, r.width_cm, r.height_cm].map(Number);
const sized = (r) => sides(r).every((n) => Number.isFinite(n) && n > 0);

/** How many packages in all, or null when none is counted. */
const countOf = (rows) => {
  const list = rowsOf(rows);
  return list.length ? list.reduce((sum, r) => sum + Math.trunc(Number(r.qty)), 0) : null;
};

/**
 * The volume in m³, or null unless EVERY row gives its three sides: the volume
 * of some of the packages would be read, and priced, as the volume of all.
 */
const volumeOf = (rows) => {
  const list = rowsOf(rows);
  if (!list.length || !list.every(sized)) return null;
  const cm3 = list.reduce((sum, r) => sum + Number(r.qty) * sides(r).reduce((a, b) => a * b, 1), 0);
  return Math.round(cm3 / 100) / 1e4;
};

/** "2 of 120 × 80 × 100 cm, 3 of 60 × 40 × 40 cm": the rows that give a size. */
const sizesText = (rows, lang, figure = String) =>
  rowsOf(rows)
    .filter(sized)
    .map((r) => `${figure(Number(r.qty))} ${lang === "fr" ? "de" : "of"} ${sides(r).map((n) => figure(n)).join(" × ")} cm`)
    .join(", ");

/**
 * The count and the sizes as one phrase: "4 of 120 × 80 × 100 cm" when they are
 * all alike, "5 (2 of …, 3 of …)" when they are not. Only the count once the
 * desk has corrected it: sizes that no longer add up to it would contradict it.
 * `figure` writes a number the reader's way.
 */
const describe = (count, rows, lang, figure = String) => {
  const total = Number(count);
  if (!(total > 0)) return "";
  const sizes = countOf(rows) === total ? sizesText(rows, lang, figure) : "";
  if (!sizes) return figure(total);
  return rowsOf(rows).length === 1 ? sizes : `${figure(total)} (${sizes})`;
};

/**
 * A request's cargo figures from what the form sent. The sizes win over a
 * typed total, because the total is what they add up to.
 */
const figures = ({ package_sizes: rows, package_count: count, volume_cbm: volume } = {}) => ({
  package_sizes: rowsOf(rows),
  package_count: countOf(rows) ?? count ?? null,
  volume_cbm: volumeOf(rows) ?? volume ?? null,
});

exports.MAX_ROWS = MAX_ROWS;
exports.MAX_SIDE_CM = MAX_SIDE_CM;
exports.countOf = countOf;
exports.volumeOf = volumeOf;
exports.sizesText = sizesText;
exports.describe = describe;
exports.figures = figures;
