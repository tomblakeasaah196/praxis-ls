/**
 * What a page of a scan says: the pure half (doc/DOCUMENT_LIBRARY.md §12). The
 * program that looks at the picture (scan-page.js) gives words, each with its
 * place and how sure it is; this file judges a reading, joins two of them, and
 * fits the text Praxis AI read on to the places we know.
 *
 * WHY NOT TRUST HOW SURE IT SAYS IT IS. Under a watermark or a stamp whole
 * words are missing, and the words around them are read with 90% confidence:
 * the mean says nothing is wrong. Measured on 29/12/2026 on a real official
 * text: 254 words of 321, "89% sure". So a page is judged by what is on it and
 * was not read (`holes`), and by its share of doubtful words.
 */
"use strict";

/** Under this, a word is doubtful. */
const DOUBT = 60;
/** Letters or figures: what is worth reading. */
const SAYS = /[\p{L}\p{N}]/u;
const FIGURES = /\d/;

/**
 * The program's table, as words in reading order. `line` numbers the printed
 * lines; `para` changes where a paragraph does.
 */
function parse(tsv) {
  const words = [];
  let line = -1;
  let last = "";
  for (const row of tsv.split("\n").slice(1)) {
    const c = row.split("\t");
    if (c[0] !== "5" || c.length < 12) continue;
    const text = c.slice(11).join(" ").trim();
    if (!text) continue;
    const at = `${c[2]}.${c[3]}.${c[4]}`;
    if (at !== last) { line += 1; last = at; }
    words.push({ text, x: +c[6], y: +c[7], w: +c[8], h: +c[9], sure: Math.round(+c[10]), line, para: `${c[2]}.${c[3]}` });
  }
  return words;
}

const area = (b) => b.w * b.h;
function overlap(a, b) {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return w > 0 && h > 0 ? (w * h) / Math.max(1, Math.min(area(a), area(b))) : 0;
}
const bare = (t) => t.normalize("NFD").replace(/[^\p{L}\p{N}]/gu, "").toLowerCase();
const letters = (t) => (t.match(/[\p{L}\p{N}]/gu) || []).length;

/** Noise is not a word: no letter or figure, or hardly any among signs, and not sure of itself. */
const noise = (w) => w.sure < DOUBT && (!SAYS.test(w.text) || letters(w.text) / w.text.length < 0.5 || (letters(w.text) < 2 && w.sure < 40));

/** Whether word `i` says what they read there. "1 000" is two words to one reading and "1000" to the other: the word before it counts. */
function sameFigure(words, i, theirs) {
  const w = words[i];
  const before = words[i - 1];
  const wanted = bare(theirs);
  return bare(w.text) === wanted || (before && before.line === w.line && bare(before.text + w.text) === wanted);
}

/**
 * Two readings of one page, word by word: where both saw something the surer
 * word stays; what only one saw is kept when it is sure of it. `disagree` lists
 * the figures the two read differently, both of them sure.
 */
function join(a, b) {
  const lines = (ws) => { const m = new Map(); for (const w of ws) { if (!m.has(w.line)) m.set(w.line, []); m.get(w.line).push(w); } return [...m.values()]; };
  const score = (ws) => ws.reduce((s, w) => s + letters(w.text) * w.sure, 0);
  const box = (ws) => { const x = Math.min(...ws.map((w) => w.x)); const y = Math.min(...ws.map((w) => w.y)); return { x, y, w: Math.max(...ws.map((w) => w.x + w.w)) - x, h: Math.max(...ws.map((w) => w.y + w.h)) - y }; };
  const main = score(b) > score(a) ? b : a;
  const other = (main === a ? b : a).filter((w) => !noise(w));
  const used = new Set();
  const disagree = [];
  const out = [];
  for (const [i, w] of main.entries()) {
    const seen = other.filter((o) => overlap(w, o) > 0.5);
    seen.forEach((o) => used.add(o));
    if (!seen.length) { if (!noise(w)) out.push(w); continue; }
    const theirs = { ...box(seen), text: seen.map((o) => o.text).join(" "), sure: Math.round(seen.reduce((s, o) => s + o.sure, 0) / seen.length), line: w.line, para: w.para };
    // One box of theirs over several of ours is their mistake to have joined them: ours stay.
    const wider = theirs.w > w.w * 1.6;
    const pick = !wider && theirs.sure > w.sure && letters(theirs.text) >= letters(w.text) * 0.6 ? theirs : w;
    if (!wider && Math.min(w.sure, theirs.sure) >= DOUBT && FIGURES.test(w.text) && FIGURES.test(theirs.text) && !sameFigure(main, i, theirs.text)) disagree.push([w.text, theirs.text]);
    if (!noise(pick)) out.push(pick);
  }
  // What only the other one saw, put in the line it stands in, or as a line of its own.
  for (const ws of lines(other.filter((o) => !used.has(o) && o.sure >= DOUBT && SAYS.test(o.text)))) {
    for (const o of ws) {
      const mid = o.y + o.h / 2;
      const host = out.filter((w) => mid > w.y && mid < w.y + w.h && w.h < o.h * 2 && o.h < w.h * 2)
        .sort((p, q) => Math.abs(p.x - o.x) - Math.abs(q.x - o.x))[0];
      out.push({ ...o, line: host ? host.line : `n${o.line}`, para: host ? host.para : `n${o.para}`, late: true });
    }
  }
  return { words: order(out), disagree };
}

/** Lines keep the order they were read in; a line only the other reading saw goes under the one above it. */
function order(words) {
  const by = new Map();
  for (const w of words) { if (!by.has(w.line)) by.set(w.line, []); by.get(w.line).push(w); }
  const known = [...by.entries()].filter(([k]) => typeof k === "number").sort((p, q) => p[0] - q[0]).map(([, ws]) => ws);
  const top = (ws) => Math.min(...ws.map((w) => w.y));
  const left = (ws) => Math.min(...ws.map((w) => w.x));
  const right = (ws) => Math.max(...ws.map((w) => w.x + w.w));
  for (const [k, ws] of by) {
    if (typeof k === "number") continue;
    let at = -1;
    known.forEach((l, i) => { if (top(l) < top(ws) && left(l) < right(ws) && right(l) > left(ws) && (at < 0 || top(l) >= top(known[at]))) at = i; });
    known.splice(at + 1, 0, ws);
  }
  return known.flatMap((ws, line) => ws.sort((p, q) => p.x - q.x).map(({ late: _l, ...w }) => ({ ...w, line })));
}

/**
 * How much of its own lines a reading left out: the width of ink standing in a
 * line and under no word, against the width of all of it. `ink(x, y)` says
 * whether that point of the picture is dark; a rule of a table is too thin to count.
 */
function holes(words, ink, width) {
  const by = new Map();
  for (const w of words) { if (!by.has(w.line)) by.set(w.line, []); by.get(w.line).push(w); }
  const edge = Math.max(0, ...words.map((w) => w.x + w.w));
  const start = Math.min(width, ...words.map((w) => w.x));
  let read = 0;
  let missed = 0;
  for (const ws of by.values()) {
    const hs = ws.map((w) => w.h).sort((a, b) => a - b);
    const h = hs[hs.length >> 1];
    if (h < 12 || ws.reduce((s, w) => s + letters(w.text), 0) < 6) continue;
    const y0 = ws.reduce((s, w) => s + w.y + w.h / 2, 0) / ws.length;
    const step = Math.max(4, Math.round(h / 6));
    // Under a word of any line: in a page of two columns the other one's words are read too, as lines of their own.
    const level = words.filter((w) => y0 > w.y - h * 0.4 && y0 < w.y + w.h + h * 0.4);
    const covered = (x) => level.some((w) => x >= w.x - h * 0.4 && x <= w.x + w.w + h * 0.4);
    read += ws.reduce((s, w) => s + w.w, 0);
    let run = 0;
    let blank = 0;
    const close = () => { if (run > h * 1.5) missed += run; run = 0; blank = 0; };
    for (let x = start; x <= edge; x += step) {
      if (covered(x)) { close(); continue; }
      let dark = 0;
      let n = 0;
      for (let dy = -h * 0.3; dy <= h * 0.3; dy += step / 2) for (let dx = 0; dx < step; dx += step / 2) { n += 1; if (ink(x + dx, y0 + dy)) dark += 1; }
      if (dark / n > 0.12) { run += step + blank; blank = 0; } else if (run) { blank += step; if (blank > h * 1.2) close(); }
    }
    close();
  }
  return read + missed ? missed / (read + missed) : 0;
}

/** The share of a page's words it is not sure of, by the letters in them. */
function doubt(words) {
  const n = words.reduce((s, w) => s + letters(w.text), 0);
  return n ? words.filter((w) => w.sure < DOUBT).reduce((s, w) => s + letters(w.text), 0) / n : 0;
}

/** Whether a figure among these words is only half read: the page is searched, and nobody is told that figure. */
const unsureFigure = (words) => words.some((w) => w.sure < DOUBT && FIGURES.test(w.text));

/** The words as a text, a line per printed line and an empty one between paragraphs. */
function textOf(words) {
  let out = "";
  words.forEach((w, i) => {
    const before = words[i - 1];
    if (before) out += before.line === w.line ? " " : before.para === w.para ? "\n" : "\n\n";
    out += w.text;
  });
  return out;
}

/** The figures in some words, as they are compared: "145 625 969" and "145625969" are one amount. */
const figures = (text) => (text.replace(/(\d)[ \u00a0\u202f.,](?=\d{3}(?!\d))/g, "$1").match(/\d+/g) || []);

/**
 * Figures one text has and the other has not. `sure` are the words we read, with
 * how sure: a figure we doubted ourselves proves nothing against theirs.
 */
function figuresDiffer(theirs, sure) {
  const ours = figures(textOf(sure));
  const count = (list) => { const m = new Map(); for (const f of list) m.set(f, (m.get(f) || 0) + 1); return m; };
  const a = count(figures(theirs));
  const b = count(ours);
  const doubted = new Set(sure.filter((w) => w.sure < DOUBT).flatMap((w) => figures(w.text)));
  for (const [f, n] of a) if ((b.get(f) || 0) < n) return true;
  for (const [f, n] of b) if (!doubted.has(f) && (a.get(f) || 0) < n) return true;
  return false;
}

/** What Praxis AI writes where it cannot read a word. */
const UNREAD = "[?]";

/**
 * The text Praxis AI read, each word at the place we know for it. The two texts
 * are walked together; a word we never saw stands between its neighbours, on
 * the line of the one before it. Its marks for words it could not read are left out.
 */
function placed(text, ours) {
  const theirs = text.split(/\n/).flatMap((l, line) => l.split(/\s+/).filter((t) => t && t !== UNREAD).map((t) => ({ text: t, line })));
  const out = [];
  let at = 0;
  for (const t of theirs) {
    let hit = -1;
    for (let k = at; k < Math.min(ours.length, at + 25); k += 1) {
      if (bare(ours[k].text) && bare(ours[k].text) === bare(t.text)) { hit = k; break; }
    }
    if (hit >= 0) at = hit + 1;
    const spot = ours[hit >= 0 ? hit : Math.min(at, ours.length - 1)];
    out.push({ text: t.text, line: t.line, para: 0, sure: 100, x: spot ? spot.x : 0, y: spot ? spot.y : 0, w: spot ? spot.w : 0, h: spot ? spot.h : 0 });
  }
  return out;
}

module.exports = { parse, join, holes, doubt, textOf, unsureFigure, figuresDiffer, placed, letters, DOUBT, UNREAD };
