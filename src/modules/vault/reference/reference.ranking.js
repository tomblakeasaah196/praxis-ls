/**
 * Which page answers a question best, and which of its sentences says it. Pure:
 * the passages, how rare each word of the question is, and how near each passage
 * is in meaning come from the caller (reference.find.js).
 *
 *   words     the share of the question's words the passage has, a rare word
 *             counting for more; a word the document's own name says counts for
 *             little: it tells which text, and stands on all of its pages
 *   together  the same share for its best sentence: words that stand together
 *             answer, words spread over a page are chance
 *   meaning   how near the passage is to the question, across languages
 *   article   the passage where the article the question names begins
 *   chapter   what its chapter is called says what it is about: under "Société à
 *             responsabilité limitée" an article says "la société" alone
 *   figure    asked how long or how much, a sentence with a figure: "forty hours"
 *             says a duration without the word
 *
 * A passage that is only the nearest there is does not answer: below the floors
 * nothing is found, and the person is told so.
 */
"use strict";
const { says } = require("./reference.abbreviations");
const { articleAt, opens, sentences, termsOf } = require("./reference.passages");

/** In words: this share of the question. In meaning: this similarity. Under both, no answer. */
const ENOUGH_WORDS = 0.6;
const ENOUGH_MEANING = Number(process.env.LEARNING_MEANING_MIN_SIMILARITY || 0.38);
/** What similarity is worth nothing, and what is worth everything, on the current model. */
const FAR = 0.2;
const NEAR = 0.65;
const NUMBER_WORDS = "une?|deux|trois|quatre|cinq|six|sept|huit|neuf|dix|douze|quinze|vingt|trente|quarante|soixante|cent|one|two|three|four|five|seven|eight|nine|ten|twelve|fifteen|twenty|thirty|forty|sixty|hundred";
const UNITS = "%|millions?|milliards?|p\\.\\s?100|jours?|mois|ans?\\b|ann[ée]es?|heures?|semaines?|francs?|f\\s?cfa|days?|months?|years?|hours?|weeks?|per\\s?cent|pour\\s?cent|kg|kilo";
const FIGURE = new RegExp(`(?:\\d|\\b(?:${NUMBER_WORDS}))\\s*\\)?\\s*(?:clear\\s+|working\\s+|de\\s+)?(?:${UNITS})`, "i");
/** "The rates are fixed as follows:": the figure is in the lines after it, this near. */
const FOLLOWS = 250;

/** The law on it, before a law that only mentions it: a chapter called by the abbreviation asked for. */
const ABOUT = 0.2;

/** What a word of the question is still worth in a document whose name says it. */
const NAMED = 0.2;

/** How much each word of a question says, from how many of the passages have it. */
const rarity = (total, having) => having.map((n) => Math.log(1 + (total - n + 0.5) / (n + 0.5)));

function share(asked, weights, has, figure = false) {
  const all = weights.reduce((a, b) => a + b, 0);
  return all ? asked.words.reduce((sum, forms, i) => sum + (says(forms, has) || (figure && asked.measure[i]) ? weights[i] : 0), 0) / all : 0;
}

/** `{ start, end, share }` of the sentence that says most of it, of a passage's own words. */
function bestSentence(p, asked, weights, more) {
  let best = null;
  const all = sentences(p.text);
  // Asked for an article, what stands before it is of another one.
  const from = p.head ? Math.max(0, all.findIndex((s) => opens(p.text.slice(s.start, s.end), asked.articles))) : 0;
  for (const s of p.head && !more ? all.slice(from, from + 1) : all.slice(from)) {
    const words = p.text.slice(s.start, s.end);
    const terms = termsOf(words, p.language);
    const figure = asked.amount && FIGURE.test(/:$/.test(words) ? words + p.text.slice(s.end, s.end + FOLLOWS) : words);
    const of = share(asked, weights, (t) => terms.has(t), figure);
    const value = of + (figure ? 0.15 : 0);
    if (!best || value > best.value + 0.001) best = { start: s.start + articleAt(words), end: s.end, share: of, value, figure };
  }
  return best;
}

/** The best first. Six pages of a tax code say "rate" and "VAT" as well: then the one that says it in the fewest words. */
const lengthOf = (p) => (p.sentence ? p.sentence.end - p.sentence.start : Infinity);
const better = (a, b) => Math.round(b.score * 1000) - Math.round(a.score * 1000) || (lengthOf(a) < lengthOf(b) ? -1 : lengthOf(a) > lengthOf(b) ? 1 : a.page - b.page);

/**
 * The passages that answer, best first, each with `score`, `sentence` and how
 * sure the sentence is (`said`: the share of the question it holds).
 *
 * @param {{ text, language, terms: Set, title: Set, under?: Set, head: boolean, similarity: number|null }[]} list
 */
function rank(list, asked, weights) {
  return list
    .map((p) => {
      const worth = weights.map((w, i) => (says(asked.words[i], (t) => p.title.has(t)) ? w * NAMED : w));
      const words = share(asked, worth, (t) => p.terms.has(t) || p.title.has(t) || Boolean(p.under?.has(t)), asked.amount && FIGURE.test(p.text));
      const more = asked.words.some((forms, i) => worth[i] === weights[i]);
      const s = bestSentence(p, asked, worth, more);
      const said = 0.65 * words + 0.35 * (s ? s.share : 0);
      const about = asked.names.some((forms) => says(forms, (t) => Boolean(p.under?.has(t))));
      const near = p.similarity === null || p.similarity === undefined ? null : Math.min(1, Math.max(0, (p.similarity - FAR) / (NEAR - FAR)));
      const score = (near === null ? said : 0.45 * said + 0.55 * near) + (p.head ? 0.6 : 0) + (s && s.figure && s.share > 0 ? 0.12 : 0) + (about ? ABOUT : 0);
      // Asked for an article and nothing else, only the article answers. Else at least one word that the name does not say.
      const own = asked.words.some((forms, i) => (!more || worth[i] === weights[i]) && says(forms, (t) => p.terms.has(t)));
      const answers = p.head || (own && (more || !asked.articles.length) && words >= ENOUGH_WORDS) || (near !== null && p.similarity >= ENOUGH_MEANING);
      return { ...p, score, answers, sentence: s, said: s ? s.share : 0 };
    })
    .filter((p) => p.answers)
    .sort(better);
}

module.exports = { better, rank, rarity, ENOUGH_WORDS, ENOUGH_MEANING };
