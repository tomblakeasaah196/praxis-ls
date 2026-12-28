"use strict";

/**
 * Why a supplier's bill has no purchase order (D12, BIL-06).
 *
 * A supplier's bill belongs to a purchase order. A few never do: the rent, a
 * shipping line that lets us pay at the end of the month, the electricity. Those
 * are entered with their reason and their due date, so what is owed shows with
 * the day it is owed on. A small cost paid at once is neither: it is a payment
 * request with its receipt.
 *
 * One list, read by the form that offers it and by the server that refuses a
 * bill without one. The code is what is stored; a bill keeps it, so a code is
 * never renamed or taken away.
 */
const OTHER = "OTHER";

const REASONS = Object.freeze([
  { code: "RENT", en: "Rent", fr: "Loyer" },
  { code: "CARRIER_CREDIT", en: "Shipping line or carrier on credit", fr: "Compagnie maritime ou transporteur à crédit" },
  { code: "UTILITIES", en: "Water, electricity, telephone or internet", fr: "Eau, électricité, téléphone ou internet" },
  /** Said in words, in `no_po_note`. */
  { code: OTHER, en: "Another reason", fr: "Un autre motif" },
].map((r) => Object.freeze(r)));

const CODES = Object.freeze(REASONS.map((r) => r.code));

/** The reason in one language: the words somebody wrote, else the name of the code. Null when the bill has its order. */
function said(reason, note, lang) {
  const known = REASONS.find((r) => r.code === reason);
  if (!known) return null;
  return (known.code === OTHER && note) || known[lang === "fr" ? "fr" : "en"];
}

module.exports = { OTHER, REASONS, CODES, said };
