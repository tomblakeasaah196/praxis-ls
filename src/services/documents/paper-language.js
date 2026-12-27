/**
 * The languages this company allows for a paper (LAN-01, LAN-02).
 *
 * The admin console stores English, French or both for each family of papers
 * (migration 15960). This is the only place that reads it.
 *
 *   template.service.resolveDocLanguage  prints the paper by it;
 *   the emails that carry a paper, and the page where it is signed, ask `fixed`,
 *   because they speak the paper's language (owner decision D7);
 *   the screens ask `allowed` before they offer a choice.
 *
 * With both languages allowed every answer here is "you choose", and each caller
 * does exactly what it did before this existed.
 *
 * Read from LIVE whatever the connection's environment, like the company's look
 * (services/brand-logo.service.js): there is one choice, not one per environment.
 */
"use strict";

const { AsyncLocalStorage } = require("async_hooks");
const { paperLanguages } = require("@praxis/shared");
const { logger } = require("../../config/logger");
const { AppError } = require("../../utils/errors");
const { asLang } = require("../../modules/mail/signature/language");
const { PAPERS, OWN_WORDS, familyOf } = require("./templates/families");

const { PAPER_FAMILIES, PAPER_LANGUAGES, allowedLanguages, onlyLanguage } = paperLanguages;

const chosen = new AsyncLocalStorage();

/** Every family with what is allowed: `{ OFFICIAL: ["en", "fr"], … }`. */
async function policy(client) {
  const out = Object.fromEntries(PAPER_FAMILIES.map((f) => [f, [...PAPER_LANGUAGES]]));
  try {
    const { rows } = await client.query("SELECT family, languages FROM live.paper_language");
    for (const r of rows || []) if (out[r.family]) out[r.family] = allowedLanguages(r.languages);
  } catch (err) {
    // The paper still prints, by the rules there were before this choice.
    logger.warn({ err: err && err.message }, "paper languages could not be read: both are allowed");
  }
  return out;
}

/** What is allowed for one family. */
const allowedInFamily = async (client, family) => (await policy(client))[family] || [...PAPER_LANGUAGES];

/**
 * The same answer for every document type and family at once, for the screens:
 * `{ types: { QUOTATION: ["en"], … }, families: { BUSINESS: ["en"], … } }`.
 */
async function byDocType(client) {
  const families = await policy(client);
  const types = Object.fromEntries(
    Object.entries(PAPERS).map(([docType, family]) => [docType, OWN_WORDS.has(docType) ? [...PAPER_LANGUAGES] : families[family]]),
  );
  return { types, families };
}

/** What is allowed for one document type. Words somebody wrote stay in the
 *  language they were written in, and `inLanguage` has settled it already. */
async function allowed(client, docType) {
  const settled = chosen.getStore();
  if (settled) return [settled];
  const family = familyOf(docType);
  if (!family || OWN_WORDS.has(docType)) return [...PAPER_LANGUAGES];
  return allowedInFamily(client, family);
}

/**
 * The language a paper must be in, and so what carries it: its email, and the
 * page where it is signed. Null when the company allows both, so the caller goes
 * on choosing as it always has.
 *
 * `recordLanguage` is the language the record itself is written in (a contract,
 * a quotation, an account opening), or a function that reads it when it is
 * needed: one issued before the company settled on a single language keeps its
 * own.
 */
async function fixed(client, docType, recordLanguage = null) {
  const only = onlyLanguage(await allowed(client, docType));
  if (!only) return null;
  const own = typeof recordLanguage === "function" ? await recordLanguage() : recordLanguage;
  return asLang(own) || only;
}

/**
 * Refuse to move a record to a language its papers may not be in. The screens
 * offer no such choice, so this answers what does not go through them.
 */
async function assertAllowed(client, docType, language) {
  if (!asLang(language)) return;
  const only = onlyLanguage(await allowed(client, docType));
  if (only && only !== asLang(language)) {
    const message = only === "fr" ? "This kind of document is written in French only." : "This kind of document is written in English only.";
    throw new AppError("LANGUAGE_NOT_ALLOWED", message, 422, { language: [message] });
  }
}

/** The same question for a message that carries no paper but goes to the same
 *  readers: a new arrival date to a client, a reply to a candidate. */
const fixedInFamily = async (client, family) => onlyLanguage(await allowedInFamily(client, family));

/**
 * Make a paper in a language already settled, whatever its family allows. For
 * the two the renderer cannot settle by itself: a salary advance agreement
 * already signed, which printed in another language would replace the copy the
 * person signed; and the payment list, an internal paper on the payslip's look.
 */
const inLanguage = (language, fn) => (asLang(language) ? chosen.run(asLang(language), fn) : fn());

module.exports = { policy, byDocType, allowed, allowedInFamily, fixed, assertAllowed, fixedInFamily, inLanguage };
