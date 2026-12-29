/**
 * What a law writes in full and people ask in four letters: SARL, TVA, IRPP. A
 * question that says either finds both, in French and in English.
 *
 *   takeOut(question)   { rest, groups }: the question without them, and for each
 *                       one it holds the forms that would say it on a page
 *
 * A FORM is one term, or several joined by `&` when only all of them say it: a
 * page that has "société" alone does not speak of a SARL. `says` reads them.
 */
"use strict";
const { words, LITTLE } = require("@praxis/shared/guide/search");
const { stem, stemFr } = require("@praxis/shared/guide/stem");

/** Words of their own too ("it is", "sa durée"): asked for only in capitals, and never looked for on a page. */
const WORDS_TOO = new Set(["SA", "SAS", "IS", "PIT"]);
const KNOWN = [
  { short: ["SARL"], fr: ["société à responsabilité limitée"], en: ["private limited company", "limited liability company"] },
  { short: ["SA"], fr: ["société anonyme"], en: ["public limited company"] },
  { short: ["SAS"], fr: ["société par actions simplifiée"], en: ["simplified joint stock company"] },
  { short: ["SNC"], fr: ["société en nom collectif"], en: ["general partnership"] },
  { short: ["GIE", "EIG"], fr: ["groupement d'intérêt économique"], en: ["economic interest group"] },
  { short: ["TVA", "VAT"], fr: ["taxe sur la valeur ajoutée"], en: ["value added tax"] },
  { short: ["IS", "CIT"], fr: ["impôt sur les sociétés"], en: ["company tax", "corporate income tax", "corporation tax"] },
  { short: ["IRPP", "PIT"], fr: ["impôt sur le revenu des personnes physiques"], en: ["personal income tax"] },
  { short: ["CNPS", "NSIF"], fr: ["caisse nationale de prévoyance sociale"], en: ["national social insurance fund"] },
];

const said = (text) => words(text).filter((w) => !LITTLE.has(w) && w.length > 1);
const all = (text, cut) => [...new Set(said(text).map(cut))].join("&");
const alone = (words, flags) => new RegExp(`(?<![\\p{L}\\p{N}])(?:${words})(?![\\p{L}\\p{N}])`, flags);
/** A name as people type it: with its accents or without, one or several, "value-added tax". */
const typed = (name) => alone(name.split(/[\s'-]+/).map((w) => `${w.replace(/[aàâ]/g, "[aàâ]").replace(/[eéè]/g, "[eéè]").replace(/[oô]/g, "[oô]")}s?`).join("[\\s'’-]+"), "giu");

const GROUPS = KNOWN.map(({ short, fr, en }) => ({
  short: short.map((s) => alone(s, WORDS_TOO.has(s) ? "gu" : "giu")),
  names: [...fr, ...en].map(typed),
  forms: [...new Set([...short.filter((s) => !WORDS_TOO.has(s)).flatMap((s) => [stem(s.toLowerCase()), stemFr(s.toLowerCase())]), ...fr.map((n) => all(n, stemFr)), ...en.map((n) => all(n, stem))])],
}));

function takeOut(question) {
  let rest = String(question || "").replace(/(?<![\p{L}\p{N}.])(?:\p{L}\.){2,}/gu, (m) => m.replace(/\./g, "")); // S.A.R.L.
  // Typed all in capitals, a small word is one too.
  const shouted = !/\p{Ll}/u.test(rest);
  const groups = [];
  for (const g of GROUPS) {
    const looked = [...g.names, ...g.short.filter((re) => re.ignoreCase || !shouted)];
    const without = looked.reduce((t, re) => t.replace(re, " "), rest);
    if (without === rest) continue;
    rest = without;
    groups.push(g.forms);
  }
  return { rest, groups };
}

/** Whether what `has` knows says one of these forms. */
const says = (forms, has) => forms.some((f) => f.split("&").every(has));

module.exports = { takeOut, says };
