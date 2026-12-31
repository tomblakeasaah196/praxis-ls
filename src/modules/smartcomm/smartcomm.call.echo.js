/**
 * Two phones in one room (doc/SMART_COMMS_GROUP_CALLS_ENGINEERING_GUIDE.md, G4).
 *
 * Both hear the same voice, so the same sentence comes back twice, once under
 * the name of whoever said it and once, more quietly, under the name of the
 * person beside them. The quieter one goes.
 *
 * A sentence goes only when nearly all of ITS words are being said at that moment
 * by one other person, louder. So a line in which somebody was overheard and then
 * said something of their own stays. And something short is not an echo of the
 * same words: two people say "yes" or "I agree with that" at once, and each did.
 * Under seven words only a sentence that is far quieter goes, and none where
 * nobody knows how loud the two were. The same sentence under two names can be
 * seen; an agreement that is gone cannot.
 *
 * Only what is shown changes. What was transcribed stays as it is in the table.
 */
"use strict";

const { usableSegments, levelIn } = require("./smartcomm.call.voice");

/** The same sentence is at the same time to within this. */
const WITHIN_S = 2;
/** So much of a sentence has to be in the other one, word after word. */
const SAME = 0.8;
/** With fewer words than this, two people may well have said the same. */
const FEW_WORDS = 7;
const MUCH_QUIETER_DB = 10;

const wordsOf = (text) => String(text).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];

/** How many of `a` are in `b`, in the same order. */
function inOrder(a, b) {
  let before = new Array(b.length + 1).fill(0);
  for (const word of a) {
    const now = [0];
    for (let i = 1; i <= b.length; i += 1) now[i] = word === b[i - 1] ? before[i - 1] + 1 : Math.max(before[i], now[i - 1]);
    before = now;
  }
  return before[b.length];
}

function isEcho(q, others) {
  const near = new Map();
  for (const s of others) {
    if (s.side === q.side || s.at > q.end + WITHIN_S || s.end < q.at - WITHIN_S) continue;
    if (q.words.length < FEW_WORDS && !(q.level !== null && s.level !== null && s.level - q.level >= MUCH_QUIETER_DB)) continue;
    near.set(s.side, [...(near.get(s.side) || []), s]);
  }
  return [...near.values()].some((said) => inOrder(q.words, said.sort((a, b) => a.at - b.at).flatMap((s) => s.words)) >= SAME * q.words.length);
}

/**
 * The rows of a transcript without what one phone only overheard. `offsets` says
 * where each part begins in the call (smartcomm.call.transcript.js partOffsets).
 * A row that loses a sentence is given back with the ones that are left.
 */
function withoutEchoes({ rows, parts, offsets }) {
  const sentences = [];
  for (const row of rows) {
    const key = `${row.side}:${Number(row.part_index)}`;
    if (!offsets.has(key)) continue;
    const base = offsets.get(key);
    const part = parts.find((p) => p.side === row.side && Number(p.part_index) === Number(row.part_index));
    for (const s of usableSegments(row)) {
      const end = Number.isFinite(s.end) && s.end >= s.start ? s.end : s.start;
      sentences.push({ row, s, side: row.side, at: base + s.start, end: base + end, words: wordsOf(s.text), level: levelIn(part, s.start * 1000, end * 1000) });
    }
  }
  // The quietest first, and once it is gone it covers nobody: of two that are the
  // same, one is always left.
  const left = new Set(sentences);
  const quietest = [...sentences].filter((s) => s.words.length)
    .sort((a, b) => (a.level ?? 0) - (b.level ?? 0) || b.at - a.at || (a.side < b.side ? 1 : -1));
  for (const q of quietest) {
    left.delete(q);
    if (!isEcho(q, left)) left.add(q);
  }
  if (left.size === sentences.length) return rows;
  return rows.map((row) => {
    const mine = sentences.filter((x) => x.row === row);
    const kept = mine.filter((x) => left.has(x));
    if (kept.length === mine.length) return row;
    return { ...row, segments: kept.map((x) => x.s), text: kept.map((x) => x.s.text).join(" ") };
  });
}

module.exports = { withoutEchoes };
