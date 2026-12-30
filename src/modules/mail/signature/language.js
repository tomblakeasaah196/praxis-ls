/**
 * Outbound language resolution — ONE function.
 *
 * Three language axes exist in this product and they must not be conflated
 * (engineering guide §3.9):
 *
 *   1. UI language        — the operator's own preference.
 *   2. Recipient language — party.preferred_language (this file).
 *   3. Message language   — detected per inbound message.
 *
 * Signatures, templates and (in PR-4) AI translation all call this. Three
 * copies of the rule is how a French client starts receiving English invoices.
 *
 * PURE. No I/O.
 */
"use strict";

const { whichLanguage, scoreLanguage, MIN_SIGNAL, MARGIN } = require("@praxis/shared/text/which-language");

const SUPPORTED = new Set(["en", "fr"]);
/** What the law makes a German company print is also written in German (signature.statutory). */
const WITH_GERMAN = new Set(["en", "fr", "de"]);

function asLang(v, supported = SUPPORTED) {
  if (v === null || v === undefined) return null;
  const s = String(v).trim().toLowerCase().slice(0, 2);
  return supported.has(s) ? s : null;
}

/**
 * Resolution order, stated so a reviewer can check it against the guide:
 *
 *   1. explicit choice in the composer
 *   2. the bound party's preferred_language
 *   3. language of the message being replied to
 *   4. the sender's own UI language
 *   5. tenant default (falls to 'en')
 *
 * @param {object} ctx
 * @param {string} [ctx.explicit]
 * @param {string} [ctx.partyLanguage]
 * @param {string} [ctx.repliedMessageLanguage]
 * @param {string} [ctx.senderUiLanguage]
 * @param {string} [ctx.tenantDefault]
 * @returns {'en'|'fr'}
 */
function resolveLanguage(ctx = {}, supported = SUPPORTED) {
  return (
    asLang(ctx.explicit, supported)
    || asLang(ctx.partyLanguage, supported)
    || asLang(ctx.repliedMessageLanguage, supported)
    || asLang(ctx.senderUiLanguage, supported)
    || asLang(ctx.tenantDefault, supported)
    || "en"
  );
}

/** German function words that are not also English or French ones ("die", "den", "des", "war"). */
const DE = new Set([
  "und", "der", "das", "dem", "ein", "eine", "einen", "einer", "ist", "sind", "nicht", "mit", "für", "von", "auf", "zu", "zum", "zur",
  "wir", "ich", "sie", "ihr", "ihre", "ihren", "ihrer", "ihnen", "uns", "unser", "unsere", "unseren", "bitte", "danke", "vielen", "dank",
  "sehr", "geehrte", "geehrter", "geehrten", "herr", "herren", "damen", "hallo", "guten", "anbei", "im", "haben", "hat", "werden", "wird",
  "können", "auch", "oder", "aber", "wenn", "dass", "noch", "bei", "nach", "über", "freundlichen", "grüßen", "grüssen", "gruß",
]);

/**
 * The language a text is written in, German included, or null when it is too
 * short or too mixed to tell. Beside whichLanguage, which knows the two
 * languages the product is written in and would take German for neither.
 */
function writtenLanguage(value) {
  const words = String(value || "").toLowerCase()
    .replace(/\b(?:https?:\/\/|www\.)\S+|\S+@\S+/g, " ")
    .match(/\p{L}+/gu) || [];
  const de = words.filter((w) => DE.has(w)).length;
  const { fr, en } = scoreLanguage(value);
  if (de >= MIN_SIGNAL && de >= MARGIN * Math.max(fr, en)) return "de";
  return de > Math.max(fr, en) ? null : whichLanguage(value);
}

module.exports = { resolveLanguage, writtenLanguage, asLang, SUPPORTED, WITH_GERMAN };
