"use strict";
/**
 * English stemming for the words engine (doc/HELP_CENTER.md §8.2): the Porter
 * algorithm (M.F. Porter, 1980), so "posting", "posted" and "posts" are one word.
 * It runs on folded words (lower case, no accents).
 *
 * `stemFr` is the French one, for the French lines of a video's cues (Help
 * Center PR 3): a light stemmer in the manner of J. Savoy's, which strips the
 * plural and the common noun and verb endings and nothing cleverer, so
 * "facturer", "facture", "factures", "facturation" and "facturez" are one word.
 * Light on purpose: a cue is one spoken sentence, and an aggressive stemmer
 * joins words a person would never confuse ("client" and "cliquer").
 */

const isConsonant = (w, i) => {
  const c = w[i];
  if ("aeiou".includes(c)) return false;
  if (c === "y") return i === 0 ? true : !isConsonant(w, i - 1);
  return true;
};

/** m: the number of vowel-consonant sequences in a stem. */
function measure(w) {
  let n = 0;
  let i = 0;
  const len = w.length;
  while (i < len && isConsonant(w, i)) i++;
  while (i < len) {
    while (i < len && !isConsonant(w, i)) i++;
    if (i >= len) break;
    n++;
    while (i < len && isConsonant(w, i)) i++;
  }
  return n;
}

const hasVowel = (w) => {
  for (let i = 0; i < w.length; i++) if (!isConsonant(w, i)) return true;
  return false;
};
const endsDouble = (w) => w.length > 1 && w[w.length - 1] === w[w.length - 2] && isConsonant(w, w.length - 1);
/** consonant-vowel-consonant at the end, the last not w, x or y. */
const cvc = (w) => {
  const l = w.length;
  if (l < 3) return false;
  if (!isConsonant(w, l - 3) || isConsonant(w, l - 2) || !isConsonant(w, l - 1)) return false;
  return !"wxy".includes(w[l - 1]);
};

/** Replace the first matching suffix when the stem before it passes `cond`. */
function replace(w, rules, cond) {
  for (const [from, to] of rules) {
    if (w.endsWith(from)) {
      const stem = w.slice(0, w.length - from.length);
      return cond(stem) ? stem + to : w;
    }
  }
  return w;
}

const STEP2 = [
  ["ational", "ate"], ["tional", "tion"], ["enci", "ence"], ["anci", "ance"], ["izer", "ize"],
  ["bli", "ble"], ["alli", "al"], ["entli", "ent"], ["eli", "e"], ["ousli", "ous"],
  ["ization", "ize"], ["ation", "ate"], ["ator", "ate"], ["alism", "al"], ["iveness", "ive"],
  ["fulness", "ful"], ["ousness", "ous"], ["aliti", "al"], ["iviti", "ive"], ["biliti", "ble"], ["logi", "log"],
];
const STEP3 = [
  ["icate", "ic"], ["ative", ""], ["alize", "al"], ["iciti", "ic"], ["ical", "ic"], ["ful", ""], ["ness", ""],
];
const STEP4 = [
  "al", "ance", "ence", "er", "ic", "able", "ible", "ant", "ement", "ment", "ent",
  "ion", "ou", "ism", "ate", "iti", "ous", "ive", "ize",
];

/** @param {string} word  folded, letters only */
function stem(word) {
  let w = String(word || "");
  if (w.length < 3 || !/^[a-z]+$/.test(w)) return w;
  const yStart = w[0] === "y";
  if (yStart) w = "Y" + w.slice(1);

  // 1a
  if (w.endsWith("sses")) w = w.slice(0, -2);
  else if (w.endsWith("ies")) w = w.slice(0, -2);
  else if (w.endsWith("ss")) { /* keep */ }
  else if (w.endsWith("s")) w = w.slice(0, -1);

  // 1b
  let again = false;
  if (w.endsWith("eed")) {
    if (measure(w.slice(0, -3)) > 0) w = w.slice(0, -1);
  } else if (w.endsWith("ed") && hasVowel(w.slice(0, -2))) {
    w = w.slice(0, -2);
    again = true;
  } else if (w.endsWith("ing") && hasVowel(w.slice(0, -3))) {
    w = w.slice(0, -3);
    again = true;
  }
  if (again) {
    if (w.endsWith("at") || w.endsWith("bl") || w.endsWith("iz")) w += "e";
    else if (endsDouble(w) && !"lsz".includes(w[w.length - 1])) w = w.slice(0, -1);
    else if (measure(w) === 1 && cvc(w)) w += "e";
  }

  // 1c
  if (w.endsWith("y") && hasVowel(w.slice(0, -1))) w = w.slice(0, -1) + "i";

  // 2, 3
  w = replace(w, STEP2, (s) => measure(s) > 0);
  w = replace(w, STEP3, (s) => measure(s) > 0);

  // 4
  for (const suf of STEP4) {
    if (!w.endsWith(suf)) continue;
    const s = w.slice(0, w.length - suf.length);
    if (measure(s) > 1 && (suf !== "ion" || /[st]$/.test(s))) w = s;
    break;
  }

  // 5a
  if (w.endsWith("e")) {
    const s = w.slice(0, -1);
    const m = measure(s);
    if (m > 1 || (m === 1 && !cvc(s))) w = s;
  }
  // 5b
  if (measure(w) > 1 && endsDouble(w) && w.endsWith("l")) w = w.slice(0, -1);

  if (yStart) w = "y" + w.slice(1);
  return w;
}

/**
 * French endings, longest first, each with the shortest stem it may leave. An
 * ending is stripped once; the first that fits wins.
 */
const FR_ENDINGS = [
  ["issements", 3], ["issement", 3], ["atrices", 3], ["ateurs", 3], ["ations", 3], ["ements", 4],
  ["erions", 4], ["eraient", 4], ["atrice", 3], ["ateur", 3], ["ation", 3], ["ement", 4], ["erons", 4],
  ["eront", 4], ["erais", 4], ["erait", 4], ["eriez", 4], ["aient", 4], ["erez", 4], ["erai", 4],
  ["eras", 4], ["ions", 4], ["era", 4], ["iez", 4], ["ons", 4], ["ant", 4], ["ees", 3], ["ee", 3],
  ["er", 3], ["ez", 3], ["ir", 4], ["e", 3],
];

/** @param {string} word  folded (lower case, no accents), letters only */
function stemFr(word) {
  let w = String(word || "");
  if (w.length < 4 || !/^[a-z]+$/.test(w)) return w;
  // The plural: bureaux (bureau), journaux (journal); then a plain s.
  if (w.endsWith("eaux")) w = w.slice(0, -1);
  else if (w.endsWith("aux") && w.length > 5) w = `${w.slice(0, -3)}al`;
  else if (w.endsWith("s") && !w.endsWith("ss")) w = w.slice(0, -1);
  for (const [end, min] of FR_ENDINGS) {
    if (w.endsWith(end) && w.length - end.length >= min) {
      w = w.slice(0, -end.length);
      break;
    }
  }
  return w;
}

exports.stem = stem;
exports.stemFr = stemFr;
