"use strict";
/**
 * Finding words in the text of a page, as a person types them: accents, capitals,
 * curly quotes and line breaks never stand in the way, and a word cut at the end
 * of a line ("décla-ration") is the word. The server counts them in a text it has
 * read, the reader counts them in a PDF it holds and draws them on the page: one
 * rule, so "2 of 31" is the same second one everywhere.
 *
 *   fold(text)              { text, at }: what is compared, and for each of its
 *                           characters where it stood in the original
 *   occurrences(text, q)    [{ from, to }] in the original text
 *   inPages(pages, q)       [{ page, count }], only the pages that have it
 */

const QUOTES = { "‘": "'", "’": "'", "ʼ": "'", "“": '"', "”": '"', "«": '"', "»": '"' };
/** Hyphens and dashes, and the soft hyphen nobody sees. */
const HYPHEN = /[\u00ad\u2010-\u2015\u2212-]/;
const MAX_QUERY = 200;

function fold(text) {
  const src = String(text || "");
  let out = "";
  const at = [];
  let cut = false; // a hyphen ended the line: the word goes on at the next one
  for (let i = 0; i < src.length; i += 1) {
    const ch = src[i];
    if (HYPHEN.test(ch)) {
      cut = true;
      continue;
    }
    if (/\s/.test(ch)) {
      if (cut && (ch === "\n" || ch === "\r")) continue;
      cut = false;
      if (out && !out.endsWith(" ")) {
        out += " ";
        at.push(i);
      }
      continue;
    }
    cut = false;
    const plain = (QUOTES[ch] || ch).normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/œ/g, "oe").replace(/æ/g, "ae");
    for (const c of plain) {
      out += c;
      for (let k = 0; k < c.length; k += 1) at.push(i);
    }
  }
  return { text: out, at };
}

function occurrences(text, query) {
  const wanted = fold(String(query || "").slice(0, MAX_QUERY)).text.trim();
  if (!wanted) return [];
  const { text: hay, at } = fold(text);
  const found = [];
  for (let i = hay.indexOf(wanted); i >= 0; i = hay.indexOf(wanted, i + wanted.length)) {
    found.push({ from: at[i], to: at[i + wanted.length - 1] + 1 });
  }
  return found;
}

const inPages = (pages, query) =>
  (pages || []).map((p) => ({ page: p.page, count: occurrences(p.words, query).length })).filter((p) => p.count > 0);

module.exports = { fold, occurrences, inPages, MAX_QUERY };
