"use strict";
/**
 * How an article opens (doc/HELP_CENTER.md decision 40, JBS Praxis 22/12/2026):
 * a SHORT one whole, a longer one ONE PART AT A TIME, a part being one `##`
 * section. My Workspace was 29 sections and 20,000 words on one page; a reader
 * who wanted Tasks scrolled for it and downloaded 45 pictures on the way.
 *
 * Nobody sets it: it is counted. It is a property of the CHAPTER, counted on
 * its English, so it is the same for every reader and in both languages.
 */
const { plain } = require("./inline");

/** About five minutes' reading. The guide's chapters are well under it or well over it. */
const WHOLE_WORDS = 1000;

const countWords = (text) => String(text || "").trim().split(/\s+/).filter(Boolean).length;

function wordsIn(blocks) {
  let n = 0;
  for (const b of blocks || []) {
    if (b.kind === "para") n += countWords(plain(b.inlines));
    else if (b.kind === "heading") n += countWords(b.title);
    else if (b.kind === "note") for (const p of b.paras) n += countWords(plain(p));
    else if (b.kind === "code") n += countWords(b.text);
    else if (b.kind === "table") for (const r of [{ cells: b.head }, ...b.rows]) for (const c of r.cells) n += countWords(plain(c));
    else if (b.kind === "list" || b.kind === "steps") for (const it of b.items) n += countWords(plain(it.inlines)) + wordsIn(it.blocks);
    else if (b.kind === "task") n += countWords(b.title) + wordsIn(b.blocks);
  }
  return n;
}

/** The words of a parsed chapter, its pictures' captions left out. */
function wordCount(chapter) {
  let n = wordsIn(chapter.intro);
  for (const s of chapter.sections || []) n += countWords(s.title) + wordsIn(s.blocks);
  return n;
}

/** Does the chapter open whole, or one part at a time? */
const opensWhole = (chapter) => wordCount(chapter) <= WHOLE_WORDS;

module.exports = { WHOLE_WORDS, wordCount, opensWhole };
