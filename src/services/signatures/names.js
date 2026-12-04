/**
 * How a signer's name and job title print under a signature (owner, 4 Dec 2026).
 *
 * ── THE RULE ───────────────────────────────────────────────────────────────
 *
 * "Name appears First name in sentence case last name in capitals. Then the
 * Job title below in Sentence case and then smaller font size."
 *
 *   signerName   given names capitalised, the surname in capitals:
 *                "Timothee MASSOMBA", "Joel EFALA".
 *   signerRole   sentence case, acronyms kept: "Operations manager",
 *                "Head of HR", "Chef de quai".
 *
 * ── WHICH WORD IS THE SURNAME ──────────────────────────────────────────────
 *
 * Names are stored whole (`app_user.full_name`), and this corridor writes them
 * both ways round ("ESSAMA EFALA Joel Raphael", "Aïssatou Njoya"). So:
 *
 *   1. A word ALREADY typed in capitals is the surname, and keeps its place.
 *      "NJOYA Aïssatou" prints "NJOYA Aïssatou"; "Joel EFALA" is unchanged.
 *   2. Otherwise the LAST word is the surname: "aïssatou njoya" prints
 *      "Aïssatou NJOYA".
 *
 * The exact form a person wants on paper is `employee.signatory_name`, which
 * signInternal prefers over the full name. Typed in the form above it passes
 * through unchanged, so the rule only ever has to guess for someone whose
 * record has no signatory name.
 *
 * Applied when the seal is DRAWN (kit.sealBlock), not when it is stored: the
 * signature row keeps the name exactly as it was at the moment of signing, and
 * the verification page shows that.
 */
"use strict";

const LOCALE = "fr";
const upper = (s) => s.toLocaleUpperCase(LOCALE);
const lower = (s) => s.toLocaleLowerCase(LOCALE);
const hasLetter = (w) => /\p{L}/u.test(w);

/** Every letter is a capital, and there are at least two of them ("EFALA", not "A"). */
function isCapitals(word) {
  const letters = word.replace(/[^\p{L}]/gu, "");
  return letters.length >= 2 && letters === upper(letters) && letters !== lower(letters);
}

/** "jean-baptiste" → "Jean-Baptiste", "o'neil" → "O'Neil". */
function capitalise(word) {
  return lower(word).replace(/(^|[-'’])(\p{L})/gu, (_, sep, ch) => sep + upper(ch));
}

/**
 * The signer's name as it prints: given names capitalised, the surname in
 * capitals. A single word is capitalised only (nothing says it is a surname).
 */
function formatSignerName(name) {
  const words = String(name === null || name === undefined ? "" : name).trim().split(/\s+/).filter(Boolean);
  if (!words.length) return "";
  if (words.length === 1) return isCapitals(words[0]) ? words[0] : capitalise(words[0]);
  const typedCaps = words.some((w) => hasLetter(w) && isCapitals(w));
  return words
    .map((w, i) => {
      if (!hasLetter(w)) return w;
      const surname = typedCaps ? isCapitals(w) : i === words.length - 1;
      return surname ? upper(w) : capitalise(w);
    })
    .join(" ");
}

/**
 * A job title in sentence case: the first letter capital, every other word in
 * lower case, except a word typed in capitals (an acronym: HR, CEO, DAF) and a
 * word carrying a digit, which are kept as typed.
 */
function formatSignerRole(role) {
  const words = String(role === null || role === undefined ? "" : role).trim().split(/\s+/).filter(Boolean);
  return words
    .map((w, i) => {
      if (isCapitals(w) || /\d/.test(w)) return w;
      const l = lower(w);
      return i === 0 ? l.replace(/\p{L}/u, (ch) => upper(ch)) : l;
    })
    .join(" ");
}

module.exports = { formatSignerName, formatSignerRole, isCapitals };
