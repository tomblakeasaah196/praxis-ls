/**
 * A page of a reference text cut into sentences and passages, so a question can
 * be answered with one page of it and one sentence, word for word.
 *
 *   sentences(text)   [{ start, end }] on the page's own words
 *                     (packages/shared/text/sentences.js: the reader's voice cuts a page the same way)
 *   passages(text)    [{ start, end, terms }]: a few sentences together, what is
 *                     compared with a question. A new article starts a new one.
 *   askedOf(question) what a question looks for, in the same terms
 *
 * TERMS are the words folded and stemmed as the Help Center's are
 * (packages/shared/guide), in the page's language; and `art:45` for the passage
 * where article 45 begins, because a page that only names it is not the answer.
 *
 * A page that lists the contents has the words of every article and the text of
 * none: it gives no passage.
 */
"use strict";
const { words, LITTLE } = require("@praxis/shared/guide/search");
const { stem, stemFr } = require("@praxis/shared/guide/stem");
const { ARTICLE, NUMBER, sentences } = require("@praxis/shared/text/sentences");
const { takeOut } = require("./reference.abbreviations");

/** Moves when the cut or the terms change: every text is then cut again by the worker (reference.learn.js). */
const VERSION = 1;
/** A passage stops at the first sentence past this. */
const LONG = 700;
/** An article starts a new passage once the one before it is this long. */
const SHORT = 200;

/** The same in a question, however it is typed. */
const ARTICLE_ASKED = new RegExp(`(?:^|[\\s(,;'’])(?:articles?|art\\.?|section|sec\\.)${NUMBER}`, "gi");
/** The dots that lead from a name to its page in a list of contents. */
const LEADS = /(?:\.\s?){5,}\s*\d{1,4}\s*$|…{2,}\s*\d{1,4}\s*$/;

/** "Within how long", "at what rate": the answer holds a figure. */
const AMOUNT_ASKED = /\b(?:combien|d[ée]lais?|dur[ée]e|taux|montant|minimum|minimal|maximum|maximale?|p[ée]riode|plafond|seuil|[âa]ge|how (?:long|many|much|old|soon)|rate|limit|deadline|period|notice|threshold)\b/i;

/** What a question is wrapped in, and what no page of a law answers by. */
const ASKING = new Set([
  "que", "dit", "dire", "doit", "doivent", "dois", "devons", "faut", "peut", "peuvent", "combien", "temps", "article", "articles", "art", "quand", "avoir",
  "must", "has", "have", "had", "say", "says", "said", "long", "last", "many", "much", "may", "will", "shall", "was", "were", "been", "any", "there", "if", "not", "section", "about", "per", "under", "than", "between",
  "si", "ne", "pas", "a", "ont", "sera", "etre", "cas", "case", "today", "aujourd", "hui",
]);

const articleKey = (n, more = "") => `art:${/^(?:premier|1er|first)$/i.test(n) ? "1" : n.replace(/\s+/g, "").replace(/\./g, "-")}${String(more || "").toLowerCase()}`;

function isContents(text) {
  const lines = text.split("\n");
  return lines.filter((l) => LEADS.test(l)).length >= Math.max(4, lines.length * 0.2);
}

/** The terms of some words in one language, or in both when a page is or cannot be called. */
function termsOf(text, language) {
  const out = new Set();
  for (const w of words(text)) {
    if (LITTLE.has(w) || (w.length < 2 && !/\d/.test(w))) continue;
    if (language !== "fr") out.add(stem(w));
    if (language !== "en") out.add(stemFr(w));
  }
  return out;
}

function passages(text, language = null) {
  const src = String(text || "");
  if (isContents(src)) return [];
  const out = [];
  let now = null;
  for (const s of sentences(src)) {
    const article = ARTICLE.exec(src.slice(s.start, s.end));
    if (now && (now.end - now.start >= LONG || (article && now.end - now.start >= SHORT))) now = null;
    if (!now) out.push((now = { start: s.start, end: s.end, articles: [] }));
    now.end = s.end;
    if (article) now.articles.push(articleKey(article[1], article[2]));
  }
  return out
    .map((p) => ({ start: p.start, end: p.end, terms: [...termsOf(src.slice(p.start, p.end), language), ...p.articles] }))
    .filter((p) => p.terms.length > 2);
}

/**
 * What a question looks for: `words`, each as the terms that would say it (a
 * question is too short to be sure of its language, so both are looked for), and
 * the articles it names, and `amount` when it asks how long or how much;
 * `measure` marks the words that ask it ("durée"), which a figure answers for. An
 * abbreviation is one word, and its full name another way to say it (reference.abbreviations.js).
 */
function askedOf(question) {
  const text = String(question || "");
  const articles = [...text.matchAll(ARTICLE_ASKED)];
  // The number of an article is looked for as an article, not as any 45 on a page.
  const rest = articles.reduce((t, m) => t.replace(m[0], " "), text);
  const { rest: plain, groups } = takeOut(rest);
  const said = [...new Set(words(plain))].filter((w) => !LITTLE.has(w) && !ASKING.has(w) && (w.length > 1 || /\d/.test(w)));
  return {
    words: [...said.map((w) => [...new Set([stem(w), stemFr(w)])]), ...groups],
    articles: [...new Set(articles.map((m) => articleKey(m[1], m[2])))],
    amount: AMOUNT_ASKED.test(text),
    /** The abbreviations among them: a chapter called by one is where to look. */
    names: groups,
    measure: [...said.map((w) => AMOUNT_ASKED.test(w)), ...groups.map(() => false)],
  };
}

/** Whether these words are where one of `articles` begins. */
const opens = (text, articles) => {
  const m = ARTICLE.exec(text);
  return Boolean(m && articles.includes(articleKey(m[1], m[2])));
};

/** Where an article begins in a sentence that has the heading above it too; 0 when none does. */
const articleAt = (text) => ARTICLE.exec(text)?.index || 0;

module.exports = { ARTICLE, VERSION, opens, articleAt, sentences, passages, termsOf, askedOf };
