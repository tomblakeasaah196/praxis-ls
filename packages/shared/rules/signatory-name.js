/**
 * Is the name a client typed one of the people who may sign (SIG-23)?
 *
 * Accents, capitals, punctuation and the order of the words do not count, and
 * one small slip is forgiven: a letter wrong, missing, added or swapped with its
 * neighbour, or a space. A word of three letters or fewer has no slip to
 * forgive, because "Sow" and "Sou" are two families. A name left out is not a
 * slip either: "Jean Tamfu" is not "Jean Paul Tamfu".
 *
 * PURE: no database. Shared, so that a Send window says somebody may not sign by
 * the same rule as the server refuses them.
 */
"use strict";

const SHORT = 4;

/** The words of a name, plain and in one order. */
function wordsOf(name) {
  return String(name || "")
    .normalize("NFD").replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/œ/g, "oe").replace(/æ/g, "ae").replace(/ß/g, "ss")
    .replace(/['’`]/g, "")
    .split(/[^\p{L}]+/u)
    .filter(Boolean);
}
const keyOf = (name) => [...wordsOf(name)].sort().join(" ");

/** One letter wrong, missing, added, or two neighbours swapped. */
function oneSlip(a, b) {
  if (Math.abs(a.length - b.length) > 1 || Math.max(a.length, b.length) < SHORT) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i += 1;
  const [x, y] = [a.slice(i), b.slice(i)];
  if (a.length === b.length) {
    return x.slice(1) === y.slice(1) || (x[0] === y[1] && x[1] === y[0] && x.slice(2) === y.slice(2));
  }
  return a.length > b.length ? x.slice(1) === y : x === y.slice(1);
}

/** What is left of each name once the words they share are taken out. */
function leftovers(a, b) {
  const rest = [...b];
  const only = a.filter((w) => {
    const at = rest.indexOf(w);
    if (at < 0) return true;
    rest.splice(at, 1);
    return false;
  });
  return [only, rest];
}

const sameName = (a, b) => Boolean(keyOf(a)) && keyOf(a) === keyOf(b);

/** The same name but for one slip. */
function nearlySame(a, b) {
  const [x, y] = leftovers(wordsOf(a), wordsOf(b));
  if (!x.length || !y.length) return false;
  if (x.join("") === y.join("")) return true;
  return x.length === 1 && y.length === 1 && oneSlip(x[0], y[0]);
}

/**
 * The person on the list, or null. A name that is one slip away from two
 * different people is nobody's.
 */
function findByName(list, typed) {
  if (!keyOf(typed)) return null;
  const exact = list.find((p) => sameName(p.full_name, typed));
  if (exact) return exact;
  const near = list.filter((p) => nearlySame(p.full_name, typed));
  return near.length && new Set(near.map((p) => keyOf(p.full_name))).size === 1 ? near[0] : null;
}

module.exports = { findByName, sameName, keyOf };
