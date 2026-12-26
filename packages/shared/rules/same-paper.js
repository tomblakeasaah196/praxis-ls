"use strict";
/**
 * Is it the same paper? (year-end review, PPL-07)
 *
 * The Attestation de Conformité Fiscale is one paper with several names: its
 * official French one, the short "ACF", and the English ones people translate it
 * by. A company that did not recognise the line Praxis ships added its own, and
 * each client was then asked for two certificates and counted as missing one.
 *
 * `paperOf(name)` says which shipped document type a name is another name of, or
 * null. It is read where a second name can appear: the document list (which
 * refuses the second entry) and the Account Opening Form (which does not ask for
 * the standard paper when the company already asks for it under its own name).
 */

/** Small letters, no accents, single spaces: how two names are compared. */
const plain = (v) => String(v || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

const CERTIFICATE = /\b(attestation|certificat|certificate|bescheinigung)\b/;
const NAMES = {
  FISCAL_COMPLIANCE: (name, raw) =>
    /^acf( \d{4})?$/.test(name) || /\(\s*acf\s*\)/i.test(raw)
    || (CERTIFICATE.test(name) && /\b(conformite fiscale|fiscal compliance|tax compliance)\b/.test(name))
    || /\bsteuerliche unbedenklichkeit/.test(name),
};

function paperOf(name) {
  const said = plain(name);
  if (!said) return null;
  return Object.keys(NAMES).find((code) => NAMES[code](said, String(name))) || null;
}

module.exports = { plain, paperOf };
