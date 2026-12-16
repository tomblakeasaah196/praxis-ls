"use strict";
/**
 * A small, forgiving filter for in-page lists: type part of a name and the rows
 * narrow, with room for a typo. First written for the access editor's module
 * search (10 Dec 2026), moved here on 16/12/2026 so the Help Center's video
 * folders, in the app and in the platform console, find with the same rules
 * (doc/HELP_CENTER.md decision 36). The console cannot build against
 * @praxis/shared, so it keeps a copy held to this file by its own test.
 *
 *   · FOLDED: case and accents ignored, with ⌘K's own `fold` (./fold.js, no
 *     zod, so the console can load it), so "securite" finds "Sécurité".
 *   · EVERY WORD COUNTS: each typed word must match some word of the text.
 *   · A word matches as a prefix, as a substring (three letters or more), or
 *     when it is at least 80% the same as the word, or as the part of the word
 *     typed so far. 80% is one wrong letter in five: "invoces", "custmer",
 *     and two neighbours swapped count as one: "warehuose".
 *
 * It answers yes or no and keeps the list in its own order. Ranking belongs to
 * ⌘K (`search-match.ts`); this is for a list someone is already looking at.
 */
const { fold } = require("./fold");

/** How alike two words are, 0 to 1: one minus the edit distance over the longer length. */
function similarity(a, b) {
  if (a === b) return 1;
  const longest = Math.max(a.length, b.length);
  if (!longest) return 1;
  // Edit distance where two neighbours swapped ("clinet") is one edit, not two.
  let before = [];
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i += 1) {
    const cur = [i];
    for (let j = 1; j <= b.length; j += 1) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        cur[j] = Math.min(cur[j], before[j - 2] + 1);
      }
    }
    before = prev;
    prev = cur;
  }
  return 1 - prev[b.length] / longest;
}

const FUZZY_THRESHOLD = 0.8;

const words = (s) => fold(s).split(/[^a-z0-9]+/).filter(Boolean);

function wordMatches(typed, word) {
  if (word.startsWith(typed)) return true;
  if (typed.length >= 3 && word.includes(typed)) return true;
  if (similarity(typed, word) >= FUZZY_THRESHOLD) return true;
  return word.length > typed.length && similarity(typed, word.slice(0, typed.length)) >= FUZZY_THRESHOLD;
}

/** Does `query` match any of `texts`? An empty query matches everything. */
function fuzzyMatches(query, texts) {
  const typed = words(query);
  if (!typed.length) return true;
  const pool = (texts || []).flatMap((t) => (t ? words(t) : []));
  return typed.every((t) => pool.some((w) => wordMatches(t, w)));
}

module.exports = { similarity, fuzzyMatches, FUZZY_THRESHOLD };
