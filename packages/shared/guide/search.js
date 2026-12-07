"use strict";
/**
 * The words engine (doc/HELP_CENTER.md §8.2): BM25 over passages, with
 *
 *   - words folded (case, accents, apostrophes) and stemmed (stem.js);
 *   - a title worth more than a line;
 *   - other words for the same thing from THE one synonym list,
 *     `packages/shared/schemas/search.js` (rule four of CLAUDE.md), never a
 *     list of its own;
 *   - a word one slip away (one letter changed, added, dropped or swapped);
 *   - the last word as a prefix while it is being typed;
 *   - little words (how, do, my, comment, je) left out;
 *   - under two letters, nothing.
 *
 * It ranks; it does not gate. The caller drops what the reader may not receive
 * after ranking (guide/index.js), so one index serves every reader.
 */

const { stem: stemEn } = require("./stem");
const synonyms = require("../schemas/search");

const K1 = 1.2;
const B = 0.75;
const TITLE_BOOST = 1.8;
const SYNONYM_WEIGHT = 0.7;
const SLIP_WEIGHT = 0.6;
const PREFIX_WEIGHT = 0.8;

// Groups of the synonym list that say what a person WANTS, not what they want
// it about: "how to" and "help" narrow ⌘K to the guide (search.service's type
// hint); inside the guide they name nothing, so they expand to nothing.
const INTENT = new Set(["help"]);

// The words a "how do I" question is wrapped in, English and French. Not the
// words of the product: "post", "open" and "new" stay searchable.
const LITTLE = new Set([
  "a", "an", "the", "and", "or", "of", "to", "in", "on", "at", "for", "by", "from", "with", "as", "into",
  "how", "do", "does", "did", "doing", "i", "me", "my", "we", "our", "you", "your", "it", "its", "is", "are",
  "be", "can", "could", "should", "would", "what", "where", "when", "which", "who", "why", "this", "that",
  "there", "here", "please", "want", "need", "way",
  "comment", "je", "j", "me", "moi", "mon", "ma", "mes", "nous", "notre", "nos", "vous", "votre", "vos", "on",
  "le", "la", "les", "l", "un", "une", "des", "de", "d", "du", "au", "aux", "et", "ou", "est", "sont", "pour",
  "dans", "sur", "par", "avec", "que", "qu", "qui", "quoi", "quel", "quelle", "quels", "quelles", "ce", "cet",
  "cette", "ces", "se", "s", "en", "y", "il", "elle", "faire", "fait", "peux", "puis", "veux", "dois",
]);

/** Folded words of a text: lower case, no accents, apostrophes and punctuation as spaces. */
function words(text) {
  return synonyms
    .fold(text)
    .replace(/[^a-z0-9]+/g, " ")
    .split(" ")
    .filter(Boolean);
}

/** The indexed terms of a text: folded, little words out, stemmed (English unless told). */
function terms(text, stem = stemEn) {
  return words(text).filter((w) => w.length >= 2 && !LITTLE.has(w)).map(stem);
}

/** Is `b` one slip from `a`: one letter changed, added, dropped, or two swapped. */
function oneSlip(a, b) {
  if (a === b) return false;
  const la = a.length;
  const lb = b.length;
  if (Math.abs(la - lb) > 1) return false;
  if (la === lb) {
    let diff = -1;
    for (let i = 0; i < la; i++) {
      if (a[i] === b[i]) continue;
      if (diff >= 0) {
        // A second difference: only a swap of the two neighbours is one slip.
        return diff === i - 1 && a[diff] === b[i] && a[i] === b[diff] && a.slice(i + 1) === b.slice(i + 1);
      }
      diff = i;
    }
    return true;
  }
  const [s, l] = la < lb ? [a, b] : [b, a];
  let i = 0;
  while (i < s.length && s[i] === l[i]) i++;
  return s.slice(i) === l.slice(i + 1);
}

/**
 * @param {{text: string, title?: boolean}[]} docs
 * @param {{stem?: (word: string) => string}} [opts]  the language's stemmer:
 *        English for the guide and the cues' subtitles, French (stemFr) for the
 *        cues' spoken lines. A query is stemmed by the stemmer of the index it
 *        is asked of, so one question searches both languages fairly.
 */
function createIndex(docs, opts = {}) {
  const stem = opts.stem || stemEn;
  const postings = new Map();
  const lens = [];
  docs.forEach((d, i) => {
    const ts = terms(d.text, stem);
    lens.push(ts.length);
    for (const t of ts) {
      let p = postings.get(t);
      if (!p) postings.set(t, (p = new Map()));
      p.set(i, (p.get(i) || 0) + 1);
    }
  });
  const total = lens.reduce((a, b) => a + b, 0);
  return {
    docs,
    stem,
    postings,
    lens,
    avg: docs.length ? total / docs.length : 0,
    vocab: [...postings.keys()].sort(),
  };
}

/** The single-word synonyms of a concept, as terms. */
function conceptTerms(key, stem = stemEn) {
  const g = synonyms.SYNONYMS.find((x) => x.key === key);
  if (!g) return [];
  const out = new Set();
  for (const w of g.words) {
    const ws = words(w);
    if (ws.length === 1 && ws[0].length >= 2) out.add(stem(ws[0]));
  }
  return [...out];
}

/**
 * The query as groups of alternatives: each word a group (itself, its synonyms,
 * its slips, and the last word's completions), and each phrase the synonym list
 * knows ("purchase order", "bon de commande") one more group.
 */
function groupsOf(index, q, prefix) {
  const raw = words(q);
  const typing = prefix && !/\s$/.test(String(q));
  const groups = [];
  const vocab = index.vocab;
  const stem = index.stem || stemEn;
  raw.forEach((w, k) => {
    const last = k === raw.length - 1;
    const little = LITTLE.has(w) || w.length < 2;
    if (little && !(last && typing && w.length >= 2)) return;
    const alt = new Map();
    const put = (t, wt) => { if ((alt.get(t) || 0) < wt) alt.set(t, wt); };
    const t = stem(w);
    if (!little) {
      put(t, 1);
      const c = synonyms.conceptOf(w);
      if (c && !INTENT.has(c)) for (const s of conceptTerms(c, stem)) put(s, SYNONYM_WEIGHT);
      if (t.length >= 4 && !index.postings.has(t)) for (const v of vocab) if (oneSlip(t, v)) put(v, SLIP_WEIGHT);
    }
    if (last && typing) {
      // Completions of a word still being typed: binary search to the first.
      let lo = 0;
      let hi = vocab.length;
      while (lo < hi) { const mid = (lo + hi) >> 1; if (vocab[mid] < w) lo = mid + 1; else hi = mid; }
      for (let i = lo; i < vocab.length && vocab[i].startsWith(w); i++) put(vocab[i], PREFIX_WEIGHT);
    }
    if (alt.size) groups.push(alt);
  });
  // Phrases of two or three words the synonym list knows.
  for (let n = 2; n <= 3; n++) {
    for (let i = 0; i + n <= raw.length; i++) {
      const c = synonyms.conceptOf(raw.slice(i, i + n).join(" "));
      if (!c || INTENT.has(c)) continue;
      const alt = new Map(conceptTerms(c, stem).map((s) => [s, SYNONYM_WEIGHT]));
      if (alt.size) groups.push(alt);
    }
  }
  return groups;
}

/**
 * @param {object} index  createIndex()
 * @param {string} q
 * @param {{prefix?: boolean, skip?: (doc) => boolean}} [opts]
 * @returns {{i: number, doc: object, score: number}[]}  best first
 */
function query(index, q, opts = {}) {
  const folded = words(q).join("");
  if (folded.length < 2 || !index.docs.length) return [];
  const groups = groupsOf(index, q, opts.prefix);
  if (!groups.length) return [];
  const N = index.docs.length;
  const idf = (df) => Math.log(1 + (N - df + 0.5) / (df + 0.5));
  const scores = new Map();
  const hit = new Map();
  groups.forEach((alt) => {
    const best = new Map();
    for (const [t, wt] of alt) {
      const p = index.postings.get(t);
      if (!p) continue;
      const w = idf(p.size) * wt;
      for (const [i, tf] of p) {
        if (opts.skip && opts.skip(index.docs[i])) continue;
        const len = index.lens[i] || 1;
        const s = (w * tf * (K1 + 1)) / (tf + K1 * (1 - B + (B * len) / (index.avg || 1)));
        if ((best.get(i) || 0) < s) best.set(i, s);
      }
    }
    for (const [i, s] of best) {
      scores.set(i, (scores.get(i) || 0) + s);
      hit.set(i, (hit.get(i) || 0) + 1);
    }
  });
  const out = [];
  for (const [i, s] of scores) {
    const doc = index.docs[i];
    // A passage that answers every word beats one that answers some.
    const cover = 0.5 + (0.5 * hit.get(i)) / groups.length;
    out.push({ i, doc, score: s * cover * (doc.title ? TITLE_BOOST : 1) });
  }
  out.sort((a, b) => b.score - a.score || a.i - b.i);
  return out;
}

exports.LITTLE = LITTLE;
exports.words = words;
exports.terms = terms;
exports.oneSlip = oneSlip;
exports.createIndex = createIndex;
exports.query = query;
