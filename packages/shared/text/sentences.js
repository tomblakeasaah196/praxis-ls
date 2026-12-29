"use strict";
/**
 * A page of a law cut into sentences: `sentences(text)` gives [{ start, end }] on the
 * page's own words. An article, a numbered paragraph and a line of a list each
 * start one: the law puts its sentences on lines, not only between full stops.
 *
 * Praxis AI quotes one of them, and the reader's voice says them one by one.
 *
 * PURE, and requires nothing: the client imports it by deep path.
 */

/** Less than this is a heading, a number or the end of a line: it goes with what follows. */
const A_SENTENCE = 25;
const NUMBER = String.raw`\s*(?:n[°o]\s*)?(\d+(?:\s?-\s?\d+|\.\d+)*|premier|1er|first)(?:er|ère)?(?:\s*(bis|ter|quater|quinquies))?(?![\d%])`;
/** "Article 45", "ART. 28-1", "Section 12" at the start of a line. In small letters, or with more of a sentence after it, it is only named: "Section 12 of this law". */
const ARTICLE = new RegExp(`^(?:Articles?|ARTICLES?|Art\\.?|ART\\.?|Section|SECTION|Sec\\.)${NUMBER}(?!\\s+(?:of|above|below|and|or|to|du|de|des|et|ou|à|ci|al|alinéa|paragraph)\\b)`, "m");
const HEADING = /^(?:chapitre|chapter|titre|title|livre|book|partie|part|annexe?)\s+[ivxlc\d]/i;
const DASH = /^[-–−•▪*]\s*\S/;
/** "(14) weeks" may only be the next line of a sentence: a number opens one after a stop. */
const NUMBERED = /^(?:\(?\d{1,3}[.)°]|\(?[a-zA-Z][.)]|\(?[ivx]{1,4}[.)])\s*\S/;
/** A full stop after one of these does not end a sentence. */
const ABBREVIATION = /(?:^|[\s(])(?:art|al|cf|no|n|p|pp|vol|etc|mr|mrs|dr|st|ste|ref|réf|par|sec|m|mm|[A-Za-z]|\d{1,3})\.$/i;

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

module.exports = { sentences, ARTICLE, NUMBER };
