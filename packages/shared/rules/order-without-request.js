"use strict";

/**
 * Why a purchase order has no purchase request (BIL-13, owner decision,
 * 29/12/2026).
 *
 * An order is made from an approved request, which it names. Some never had
 * one: a truck breaks down on the road, a file needs a carrier today. Those say
 * why, so whoever approves the order knows nobody approved the need before.
 *
 * One list, read by the form that offers it and by the server that refuses an
 * order without one. The code is what is stored; an order keeps it, so a code is
 * never renamed or taken away.
 */
const OTHER = "OTHER";

const REASONS = Object.freeze([
  { code: "URGENT", en: "Urgent, it could not wait for a request", fr: "Urgent, impossible d'attendre une demande" },
  { code: "FOR_A_FILE", en: "Needed for an operations file", fr: "Nécessaire pour un dossier d'exploitation" },
  { code: "REGULAR", en: "Bought regularly from this supplier", fr: "Achat régulier chez ce fournisseur" },
  /** Said in words, in `no_request_note`. */
  { code: OTHER, en: "Another reason", fr: "Un autre motif" },
].map((r) => Object.freeze(r)));

const CODES = Object.freeze(REASONS.map((r) => r.code));

/** The reason in one language: the words somebody wrote, else the name of the code. Null when the order has its request. */
function said(reason, note, lang) {
  const known = REASONS.find((r) => r.code === reason);
  if (!known) return null;
  return (known.code === OTHER && note) || known[lang === "fr" ? "fr" : "en"];
}

module.exports = { OTHER, REASONS, CODES, said };
