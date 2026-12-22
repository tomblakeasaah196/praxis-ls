"use strict";
/**
 * Which of the product's two languages a text is written in: French or English.
 *
 * Written for the mail assistant (src/modules/mail/assist/assist.language.js),
 * so that a reply follows the language of the message it answers. Moved here on
 * 22/12/2026 because Praxis AI's Listen button needs the same answer in the
 * browser: a French answer read by an English voice cannot be understood. One
 * copy, so the two can never disagree about a word.
 *
 * It counts function words, which business prose in either language cannot
 * avoid, and says nothing (null) when the text is too short or too mixed to
 * call. The caller decides what to do then.
 *
 * PURE, and requires nothing: the client imports it by deep path.
 */

/**
 * Function words and mail formulae, by language.
 *
 * Words that are common in BOTH languages are deliberately absent, because
 * they would vote for whichever list they were put in: "a" (French "has",
 * English article), "on", "me", "plus", "son", "an" ("par an"), "per",
 * "date", "service". So are French words that are also ordinary English in
 * this trade: "car" (car carriers) and "mon" (as in "Mon, 3 Nov"). The lists
 * favour words a short business email cannot avoid using.
 */
const FR = new Set([
  "le", "la", "les", "un", "une", "des", "du", "de", "au", "aux", "et", "est", "sont",
  "nous", "vous", "je", "il", "elle", "ils", "elles", "notre", "votre", "nos", "vos", "leur", "leurs",
  "ma", "mes", "ce", "cette", "ces", "cet", "qui", "que", "quoi", "dont", "où", "ou",
  "pour", "avec", "dans", "sur", "sous", "par", "sans", "chez", "entre", "vers", "depuis", "avant", "après",
  "pas", "ne", "mais", "donc", "si", "aussi", "très", "bien", "déjà", "encore", "toujours",
  "tout", "tous", "toute", "toutes", "être", "avoir", "été", "avons", "avez", "sera", "serait", "fait",
  "peut", "pouvez", "pourriez", "pouvons", "souhaitons", "souhaitez", "merci", "bonjour", "bonsoir",
  "cordialement", "salutations", "veuillez", "ci-joint", "ci-jointe", "ci-dessous", "madame", "monsieur",
  "concernant", "suite", "afin", "lors", "également", "comme", "beaucoup", "retour", "y",
]);

const EN = new Set([
  "the", "and", "is", "are", "was", "were", "be", "been", "being", "we", "you", "your", "our", "ours",
  "they", "their", "them", "it", "its", "this", "that", "these", "those", "i", "my", "us",
  "for", "with", "to", "of", "from", "at", "by", "in", "into", "about", "as", "or", "but", "if",
  "will", "would", "could", "should", "can", "shall", "have", "has", "had", "not", "do", "does", "did",
  "which", "what", "when", "where", "there", "here", "also", "any", "all", "just", "let", "know",
  "please", "kindly", "regards", "thanks", "thank", "attached", "dear", "hello", "hi", "sincerely",
  "find", "below", "above", "received", "following", "regarding", "best",
]);

/** French elision: l'équipe, d'accord, qu'il, n'est, c'est, j'ai, s'il. */
const ELISION = /^(?:l|d|j|m|n|s|t|c|qu|jusqu|lorsqu|puisqu)'[a-zà-ÿœæ]/;
/** English contraction: don't, we're, we'll, I've, I'm, it's, we'd. */
const CONTRACTION = /[a-z](?:n't|'re|'ll|'ve|'m|'s|'d)$/;
/** A letter only French uses among these two languages. */
const FR_LETTER = /[éèêëàâîïôûùüçœ]/;

/** Below this many signal points the text is too short to call. */
const MIN_SIGNAL = 3;
/** The winner must carry at least this multiple of the loser's points. */
const MARGIN = 2;

/**
 * Score a text. Exported for tests and for anyone asking "why French?".
 * @returns {{ fr: number, en: number }}
 */
function scoreLanguage(value) {
  const text = String(value || "")
    .toLowerCase()
    .replace(/[’‘`´]/g, "'")
    // URLs and addresses are not prose, and a domain like "transports.fr" or
    // "the-shipping-co.com" would otherwise vote.
    .replace(/\b(?:https?:\/\/|www\.)\S+/g, " ")
    .replace(/\S+@\S+/g, " ");
  const tokens = text.match(/[a-zà-ÿœæ]+(?:['-][a-zà-ÿœæ]+)*/g) || [];
  let fr = 0;
  let en = 0;
  for (const tok of tokens) {
    if (FR.has(tok)) { fr += 1; continue; }
    if (EN.has(tok)) { en += 1; continue; }
    if (ELISION.test(tok)) {
      // The elided article/pronoun is itself the signal; the word after it
      // ("équipe") still gets its accent point below.
      fr += 1;
      if (FR_LETTER.test(tok)) fr += 0.5;
      continue;
    }
    if (CONTRACTION.test(tok)) { en += 1; continue; }
    // Half a point: accents are a strong hint but a single "café" or a
    // client's name ("Hélène") in English prose must not decide the language.
    if (FR_LETTER.test(tok)) fr += 0.5;
  }
  return { fr, en };
}

/**
 * The language a text is written in, or null when it cannot be told with
 * confidence: too little text, or too even a split.
 * @returns {'en'|'fr'|null}
 */
function whichLanguage(value) {
  const { fr, en } = scoreLanguage(value);
  const win = Math.max(fr, en);
  const lose = Math.min(fr, en);
  if (win < MIN_SIGNAL) return null;
  if (win < MARGIN * lose) return null;
  return fr > en ? "fr" : "en";
}

module.exports = { whichLanguage, scoreLanguage, MIN_SIGNAL, MARGIN };
