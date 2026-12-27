"use strict";
/**
 * The languages a company's papers may be in (LAN-01; owner decisions D6 and
 * D7, doc/YEAR_END_REVIEW_ENGINEERING_GUIDE.md).
 *
 * Every paper the app makes belongs to one of four families. For each family a
 * company is allowed English, French or both. That is set in the admin console
 * and nowhere else: a company cannot change it from its own Settings, and there
 * is no exception per client.
 *
 *   OFFICIAL  what an authority asks for: financial statements, tax and social
 *             security returns.
 *   STAFF     what an employee signs or receives.
 *   BUSINESS  what a client, a supplier or a bank reads.
 *   INTERNAL  what only the company's own people read.
 *
 * WITH BOTH ALLOWED NOTHING CHANGES: each paper picks its language as it always
 * has. With one allowed, there is nothing to choose, so nobody is asked.
 *
 * Which document type is in which family is
 * src/services/documents/templates/families.js, beside the templates.
 *
 * Pure, no requires: the API, the admin console's validator and the app's
 * screens read the same answer.
 */

const PAPER_FAMILIES = Object.freeze(["OFFICIAL", "STAFF", "BUSINESS", "INTERNAL"]);
const PAPER_LANGUAGES = Object.freeze(["en", "fr"]);

/** What is allowed, in a fixed order. Nothing usable stored means both: a
 *  company nobody has set up keeps every choice it has today. */
function allowedLanguages(value) {
  const list = Array.isArray(value) ? value.map((v) => String(v || "").trim().toLowerCase()) : [];
  const kept = PAPER_LANGUAGES.filter((l) => list.includes(l));
  return kept.length ? kept : [...PAPER_LANGUAGES];
}

/** The one language when only one is allowed, else null: somebody still chooses. */
function onlyLanguage(value) {
  const allowed = allowedLanguages(value);
  return allowed.length === 1 ? allowed[0] : null;
}

module.exports = { PAPER_FAMILIES, PAPER_LANGUAGES, allowedLanguages, onlyLanguage };
