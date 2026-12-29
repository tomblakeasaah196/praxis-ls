/**
 * A page of a reference text cut into sentences and passages, so a question can
 * be answered with one page of it and one sentence, word for word.
 *
 *   sentences(text)   [{ start, end }] on the page's own words. An article, a
 *                     numbered paragraph and a line of a list each start one: the
 *                     law puts its sentences on lines, not only between full stops.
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
const { takeOut } = require("./reference.abbreviations");

/** Moves when the cut or the terms change: every text is then cut again by the worker (reference.learn.js). */
const VERSION = 1;
/** A passage stops at the first sentence past this. */
const LONG = 700;
/** An article starts a new passage once the one before it is this long. */
const SHORT = 200;
/** Less than this is a heading, a number or the end of a line: it goes with what follows. */
const A_SENTENCE = 25;

const NUMBER = String.raw`\s*(?:n[°o]\s*)?(\d+(?:\s?-\s?\d+|\.\d+)*|premier|1er|first)(?:er|ère)?(?:\s*(bis|ter|quater|quinquies))?(?![\d%])`;
/** "Article 45", "ART. 28-1", "Section 12" at the start of a line. In small letters, or with more of a sentence after it, it is only named: "Section 12 of this law". */
const ARTICLE = new RegExp(`^(?:Articles?|ARTICLES?|Art\\.?|ART\\.?|Section|SECTION|Sec\\.)${NUMBER}(?!\\s+(?:of|above|below|and|or|to|du|de|des|et|ou|à|ci|al|alinéa|paragraph)\\b)`, "m");
/** The same in a question, however it is typed. */
const ARTICLE_ASKED = new RegExp(`(?:^|[\\s(,;'’])(?:articles?|art\\.?|section|sec\\.)${NUMBER}`, "gi");
const HEADING = /^(?:chapitre|chapter|titre|title|livre|book|partie|part|annexe?)\s+[ivxlc\d]/i;
const DASH = /^[-–−•▪*]\s*\S/;
/** "(14) weeks" may only be the next line of a sentence: a number opens one after a stop. */
const NUMBERED = /^(?:\(?\d{1,3}[.)°]|\(?[a-zA-Z][.)]|\(?[ivx]{1,4}[.)])\s*\S/;
/** A full stop after one of these does not end a sentence. */
const ABBREVIATION = /(?:^|[\s(])(?:art|al|cf|no|n|p|pp|vol|etc|mr|mrs|dr|st|ste|ref|réf|par|sec|m|mm|[A-Za-z]|\d{1,3})\.$/i;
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

/** Where a new sentence starts, inside one line of the page. */
function stopsIn(line) {
  const out = [];
  for (const m of line.matchAll(/[.!?](?=\s+["“«(]?\s?\p{Lu})/gu)) {
    if (!ABBREVIATION.test(line.slice(0, m.index + 1))) out.push(m.index + 1);
  }
  return out;
}

function sentences(text) {
  const src = String(text || "");
  const starts = new Set([0]);
  let at = 0;
  let before = "";
  let gap = false;
  for (const line of src.split("\n")) {
    const said = line.trim();
    if (said) {
      const own = ARTICLE.test(said) || HEADING.test(said) || DASH.test(said) || (NUMBERED.test(said) && !/[\p{L}\d,]$/u.test(before));
      const over = (/[.;:!?]$/.test(before) && !ABBREVIATION.test(before)) || HEADING.test(before);
      if (own || over || (gap && /^\P{Ll}/u.test(said))) starts.add(at);
      for (const i of stopsIn(line)) starts.add(at + i);
      before = said;
    }
    gap = !said;
    at += line.length + 1;
  }
  const cuts = [...starts].sort((a, b) => a - b);
  const out = [];
  let from = null;
  cuts.forEach((start, i) => {
    const end = cuts[i + 1] ?? src.length;
    const piece = src.slice(from ?? start, end);
    if (!piece.trim()) return void (from = null);
    const last = i === cuts.length - 1;
    // A number or a heading alone is no sentence: it opens the next one. A line of a list may be short.
    if (!last && piece.trim().length < A_SENTENCE && !/[;.!?]\s*$/.test(piece.replace(/^\s*\S{1,12}\s*$/, ""))) return void (from = from ?? start);
    const lead = piece.length - piece.trimStart().length;
    out.push({ start: (from ?? start) + lead, end: (from ?? start) + lead + piece.trim().length });
    from = null;
  });
  return out;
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
