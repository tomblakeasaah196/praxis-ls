"use strict";
/**
 * How a typed port or airport is matched, in ONE place (PRT-02).
 *
 * The staff app, the website and the client portal all rank with this file: the
 * API ranks the rows the database hands it, and a browser ranks the short list
 * of busy ports it already holds, so the answer under the visitor's finger and
 * the one that arrives a moment later agree.
 *
 * ── WHAT A PERSON TYPES ────────────────────────────────────────────────────
 *
 *   a code          CMDLA · CM DLA · DLA · FKKD
 *   a name          Douala · Port of Douala · port autonome de douala
 *   another name    Anvers · Antwerpen · Roissy · Saigon
 *   words, any order   "gentil port" · "douala cameroun" · "paris roissy"
 *   half a word     rotterd
 *   a slip          duala · roterdam · lehavre
 *   a word too many "port tampa bay" · "arrecife de lanzarote"
 *
 * ── THE LADDER ─────────────────────────────────────────────────────────────
 *
 * Exact code, exact name, another exact name, starts with, every word found,
 * words inside words, close spelling, and last, only when nothing answers the
 * whole question, most of its words. Inside a step the busier place comes
 * first. A step is worth more than traffic, with one deliberate exception: a
 * very busy port's OTHER name outranks a tiny harbour that happens to carry it
 * as its first name ("Canton" is Guangzhou before it is a jetty in Ohio).
 *
 * Pure and dependency-free: no database, no React, and no country table to
 * maintain (the runtime's own Intl names the countries, in both languages).
 */

/** Letters NFD does not take apart. */
const LETTERS = {
  ø: "o",
  ł: "l",
  đ: "d",
  ð: "d",
  ı: "i",
  ß: "ss",
  æ: "ae",
  œ: "oe",
  þ: "th",
  ħ: "h",
  ŋ: "n",
  ə: "a",
};

/** Accents, case, apostrophes and punctuation away; single spaces. */
function fold(value) {
  return String(value === null || value === undefined ? "" : value)
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[øłđðıßæœþħŋə]/g, (c) => LETTERS[c])
    .replace(/['‘’`´ʻʼ]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/**
 * Words that say WHAT a place is and not WHICH one, in the languages people
 * paste them in. Dropped from the question when something else is left to go on,
 * so "port of douala" asks for Douala and "Port Harcourt" still asks for itself
 * (the whole phrase is compared first).
 */
const NOISE = new Set(
  (
    "port ports porto puerto harbour harbor seaport haven hafen liman limani terminal airport airfield aeroport aeroporto " +
    "aeropuerto flughafen international internationale internacional internazionale intl intercontinental autonome autonomous " +
    "national nationale nacional nazionale regional regionale municipal domestic fluvial cargo of the de du des d da do di del della la le les l el and et y maritime commercial sea air city ville authority autorite company"
  ).split(" "),
);

/** The short forms people write for a word that is spelled out in the name. */
const SAME_WORD = {
  st: "saint",
  ste: "sainte",
  pto: "port",
  pt: "port",
  intl: "international",
  apt: "airport",
};

const words = (folded) =>
  folded ? folded.split(" ").map((w) => SAME_WORD[w] || w) : [];
const core = (list) => {
  const kept = list.filter((w) => !NOISE.has(w));
  return kept.length ? kept : list;
};

/* ── countries ──────────────────────────────────────────────────────────── */

/** What people call a country that its official name does not say. */
const COUNTRY_ALSO = {
  AE: "uae emirates eau emirats dubai",
  CD: "drc rdc zaire",
  CG: "congo brazzaville",
  CF: "rca car",
  CI: "ivory coast",
  GB: "uk england angleterre scotland",
  US: "usa america amerique",
  TR: "turkey turquie",
  CV: "cape verde",
  KR: "korea coree",
  CN: "china chine",
  VN: "viet nam",
  NL: "holland hollande",
  SZ: "swaziland",
  MM: "birmanie burma",
  CZ: "tchequie",
};
const countryCache = new Map();
let namers = null;

/** The words a country answers to: English, French and the usual short names. */
function countryWords(code) {
  const cc = String(code || "").toUpperCase();
  if (!/^[A-Z]{2}$/.test(cc)) return [];
  if (countryCache.has(cc)) return countryCache.get(cc);
  if (namers === null) {
    namers = ["en", "fr"].map((lang) => {
      try {
        return new Intl.DisplayNames([lang], { type: "region" });
      } catch {
        // @silent:parse an old browser without Intl.DisplayNames: the country is then matched by the short names above only.
        return null;
      }
    });
  }
  const out = new Set(words(fold(COUNTRY_ALSO[cc])));
  for (const n of namers) {
    try {
      if (n) core(words(fold(n.of(cc)))).forEach((w) => out.add(w));
    } catch {
      // @silent:parse a code the runtime does not know has no name to match.
    }
  }
  const list = [...out];
  countryCache.set(cc, list);
  return list;
}

/** Every country this runtime can name, once: { code, words }. */
let everyCountry = null;
/**
 * The countries a typed word may mean: "cameroun" → CM, "congo" → CG and CD.
 * The API asks this, so the database can look for a country by its code.
 */
function countryCodes(word, { close = false } = {}) {
  const w = fold(word);
  if (w.length < 2) return [];
  if (!everyCountry) {
    const letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("");
    everyCountry = letters
      .flatMap((a) => letters.map((b) => a + b))
      .map((code) => ({ code, words: countryWords(code) }))
      // A code no country has is named after itself.
      .filter((c) => c.words.some((x) => x !== c.code.toLowerCase()));
  }
  return everyCountry
    .filter(
      (c) =>
        c.words.some((x) => x === w || (w.length > 3 && x.startsWith(w))) ||
        (close && nearest(w, c.words) !== Infinity),
    )
    .map((c) => c.code);
}

/** The other ways a word may be spelled out in a name: "saint" is also "st". */
const spellings = (word) => [
  word,
  ...Object.keys(SAME_WORD).filter((k) => SAME_WORD[k] === word),
];

/* ── close spelling ─────────────────────────────────────────────────────── */

/** Letters added, dropped, changed or swapped; stops counting past `max`. */
function distance(a, b, max) {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let before = null;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    const row = [i];
    let low = i;
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let v = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + cost);
      if (before && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1])
        v = Math.min(v, before[j - 2] + 1);
      row[j] = v;
      if (v < low) low = v;
    }
    if (low > max) return max + 1;
    before = prev;
    prev = row;
  }
  return prev[b.length];
}

/** How many slips a word of this length may hold. Three letters: none. */
const slips = (n) => (n < 4 ? 0 : n < 7 ? 1 : 2);

/** The fewest slips between a typed word and a word of the name, or its start. */
function nearest(typed, list) {
  const max = slips(typed.length);
  if (!max) return Infinity;
  let best = Infinity;
  for (const w of list) {
    if (w.length < 3) continue;
    // The first letter is almost never the slip, and holding to it is what
    // keeps "Doha" out of an answer for "Oha".
    if (w[0] !== typed[0] && w[1] !== typed[1]) continue;
    let d = distance(typed, w, max);
    if (d > max && w.length > typed.length)
      d = distance(typed, w.slice(0, typed.length), max) + 0.5;
    if (d <= max && d < best) best = d;
  }
  return best;
}

/* ── one place, folded once ─────────────────────────────────────────────── */

const names = (p) =>
  [p.city, ...(Array.isArray(p.other_names) ? p.other_names : [])].filter(
    Boolean,
  );
/**
 * The names a place may call its first: its own, the same without what only tells
 * it from a namesake ("Tripoli, Lebanon" is still Tripoli), and its official one.
 */
const firstNames = (p) =>
  [
    p.name,
    String(p.name || "").replace(/(, [^,]+)?( \([^)]*\))?$/, ""),
    p.official_name,
  ].filter(Boolean);

/** Everything the ranking reads, folded once per place and kept beside it. */
const prepared = new WeakMap();
function prepare(place) {
  const known = prepared.get(place);
  if (known) return known;
  const firsts = [...new Set(firstNames(place).map(fold))]
    .map(words)
    .filter((l) => l.length);
  const others = names(place)
    .map((n) => words(fold(n)))
    .filter((l) => l.length);
  const all = [...firsts, ...others];
  const bag = new Set();
  all.forEach((l) => l.forEach((w) => bag.add(w)));
  // The line an operator or the map provider wrote is searchable, but it is not a name.
  words(fold(place.formatted)).forEach((w) => bag.add(w));
  if (place.region) words(fold(place.region)).forEach((w) => bag.add(w));
  const built = {
    codes: [place.unlocode, place.iata, place.icao]
      .filter(Boolean)
      .map((c) => String(c).toLowerCase()),
    firsts: firsts.length,
    whole: all.map((l) => l.join(" ")),
    core: all.map((l) => core(l).join(" ")),
    tight: all.map((l) => l.join("")),
    bag: [...bag],
    telling: [...bag].filter((w) => !NOISE.has(w)),
    land: countryWords(place.country),
  };
  prepared.set(place, built);
  return built;
}

/* ── the question ───────────────────────────────────────────────────────── */

/** The typed text, read once for a whole list. */
function readQuery(text) {
  const all = words(fold(text));
  return {
    whole: all.join(" "),
    tight: all.join(""),
    words: all,
    core: core(all),
    coreText: core(all).join(" "),
  };
}

/**
 * What each step of the ladder is worth. Traffic adds at most TRAFFIC. A result
 * more than GAP behind the best one is left out: once "Douala" is found, a
 * guess at Kuala Belait is noise.
 */
const STEP = {
  code: 1000,
  name: 900,
  other: 860,
  starts: 800,
  otherStarts: 770,
  land: 720,
  all: 690,
  inside: 600,
  close: 500,
  most: 150,
};
const TRAFFIC = 60;
/** Words half the map shares: finding one of these is not finding the place. */
const VAGUE = new Set(
  "north south east west grand great new old upper lower central nord sud est ouest norte sur santa san saint zone industrial industrielle".split(
    " ",
  ),
);
const GAP = 260;
const NEARLY = 25;

/**
 * The step a place earns for a question, before traffic. 0 = not an answer.
 * `loose` also takes a slip, and a place that answers most of the words.
 */
function match(q, p, loose = true) {
  if (!q.whole) return 0;
  if (p.codes.includes(q.tight)) return STEP.code;

  let best = 0;
  p.whole.forEach((name, i) => {
    const mine = i < p.firsts;
    const c = p.core[i];
    if (name === q.whole || (q.tight.length > 4 && p.tight[i] === q.tight))
      best = Math.max(best, mine ? STEP.name : STEP.other);
    // "puerto plata" is Puerto Plata before it is La Plata, though both come down to "plata".
    else if (c === q.coreText)
      best = Math.max(best, (mine ? STEP.name : STEP.other) - NEARLY);
    else if (
      name.startsWith(q.whole) ||
      c.startsWith(q.coreText) ||
      (q.tight.length > 4 && p.tight[i].startsWith(q.tight))
    ) {
      best = Math.max(best, mine ? STEP.starts : STEP.otherStarts);
    }
  });
  if (best) return best;

  // Word by word, in any order: a name, a code, the country.
  let weakest = Infinity;
  let named = 0;
  let missed = false;
  let heard = 0;
  let clear = false;
  for (const w of q.core) {
    let s;
    if (p.codes.includes(w)) {
      s = STEP.all + 20;
      named += 1;
    } else if (p.bag.includes(w)) {
      s = STEP.all + 10;
      named += 1;
    } else if (p.land.includes(w)) s = STEP.land;
    else if (p.bag.some((x) => x.startsWith(w))) {
      s = STEP.all;
      named += 1;
    } else if (w.length > 3 && p.land.some((x) => x.startsWith(w)))
      s = STEP.land - 5;
    else if (w.length > 3 && p.bag.some((x) => x.includes(w))) {
      s = STEP.inside;
      named += 1;
    } else if (!loose) return 0;
    else {
      // "harcort" is a slip for Harcourt, not for "harbor".
      const d = nearest(w, p.telling);
      if (d === Infinity) {
        const l = nearest(w, p.land);
        if (l === Infinity) {
          missed = true;
          continue;
        }
        // Under the same slip in a name: "singapoure" is the port before it is the country.
        s = STEP.close - 40 * l - 10;
      } else {
        s = STEP.close - 40 * d;
        named += 1;
      }
    }
    weakest = Math.min(weakest, s);
    if (p.bag.includes(w)) {
      heard += w.length;
      clear = clear || (w.length > 3 && !VAGUE.has(w));
    } else if (p.land.includes(w)) heard += w.length;
    else if (w.length > 3 && p.telling.some((x) => x.startsWith(w)))
      heard += w.length / 2;
  }
  if (missed) weakest = 0;
  // Every word found, one of them the place itself: "douala cameroun".
  if (weakest && weakest !== Infinity)
    return named && q.core.length > 1 ? weakest + 15 : weakest;

  if (!loose) return 0;

  // Two words written as one, with a slip: "lehavr", "portgentill".
  if (q.tight.length > 5) {
    const max = slips(q.tight.length);
    const d = Math.min(...p.tight.map((t) => distance(q.tight, t, max)));
    if (d <= max) return STEP.close - 40 * d - 10;
  }

  // Most of the words: the place is named, beside a word its names do not hold.
  const of = q.core.join("").length;
  return clear && heard * 3 >= of
    ? STEP.most + Math.round((50 * heard) / of)
    : 0;
}

/** A place's score for a question already read by `readQuery`. 0 = no match. */
function score(q, place, loose = true) {
  const step = match(q, prepare(place), loose);
  if (!step) return 0;
  const busy = Math.max(0, Math.min(100, Number(place.traffic_rank) || 0));
  return step + (busy / 100) * TRAFFIC;
}

/** Ports before airports before the rest, when nothing else separates them. */
const KIND_FIRST = {
  SEAPORT: 0,
  AIRPORT: 1,
  TERMINAL: 2,
  RAIL_TERMINAL: 3,
  INLAND: 4,
  BORDER_POST: 5,
  WAREHOUSE: 6,
  CITY: 7,
  ADDRESS: 8,
};
const kindOrder = (k) => (KIND_FIRST[k] === undefined ? 9 : KIND_FIRST[k]);

/**
 * The places that answer `text`, best first. Slips are looked for only when
 * nothing answers the text as typed, as the API does: it is what keeps a few
 * thousand places rankable at every key on a slow phone. Ties end on the name and then the
 * id, so the same question always gives the same list.
 *
 * @param {string} text
 * @param {object[]} places  name, official_name, city, other_names, codes,
 *                           country, kind and traffic_rank are read
 * @param {{limit?: number}} [options]
 */
function rank(text, places, { limit = 8, loose = true } = {}) {
  const q = readQuery(text);
  if (!q.whole) return [];
  const ask = (forgiving) =>
    (places || [])
      .map((place) => ({ place, points: score(q, place, forgiving) }))
      .filter((r) => r.points > 0);
  const typed = ask(false);
  const found = typed.length || !loose ? typed : ask(true);
  const best = found.reduce((m, r) => Math.max(m, r.points), 0);
  // One place that answers the whole question silences those that answer most of it.
  const least =
    best > STEP.close - GAP ? Math.max(best - GAP, STEP.close - GAP) : 0;
  return found
    .filter((r) => r.points > least)
    .sort(
      (a, b) =>
        b.points - a.points ||
        Number(Boolean(b.place.verified_at)) -
          Number(Boolean(a.place.verified_at)) ||
        Number(Boolean(a.place.is_reference_point)) -
          Number(Boolean(b.place.is_reference_point)) ||
        kindOrder(a.place.kind) - kindOrder(b.place.kind) ||
        String(a.place.name).localeCompare(String(b.place.name)) ||
        String(a.place.geo_place_id).localeCompare(
          String(b.place.geo_place_id),
        ),
    )
    .slice(0, limit)
    .map((r) => r.place);
}

/** Does this text name exactly this place: its code, its name or another name? */
function isExact(text, place) {
  return match(readQuery(text), prepare(place), false) >= STEP.other - NEARLY;
}

/** The code people know the place by: IATA at an airport, UN/LOCODE elsewhere. */
function codeOf(place) {
  if (!place) return null;
  return (
    (place.kind === "AIRPORT"
      ? place.iata || place.unlocode
      : place.unlocode || place.iata) || null
  );
}

module.exports = {
  fold,
  readQuery,
  score,
  rank,
  isExact,
  codeOf,
  countryWords,
  countryCodes,
  spellings,
  distance,
  nearest,
  NOISE,
  VAGUE,
  STEP,
};
