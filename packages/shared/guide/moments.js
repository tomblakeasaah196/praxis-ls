"use strict";
/**
 * Video moments (doc/HELP_CENTER.md §8.1, Help Center PR 3): the lines of every
 * shipped video's manifest, searchable in both languages, and the moments a
 * reader receives.
 *
 *   const library = buildLibrary(manifests)
 *   searchMoments(library, q, reader, { prefix, meaning, limit })
 *   momentsForRoute(library, route, reader, { lang, limit })
 *   momentWords(library, slug, at)  one moment's words in both languages
 *   momentUnits(library)            what the meaning index embeds
 *
 * WHAT IS SEARCHED. Each cue twice: its spoken French line in a French index
 * (stemFr, so "facturer" finds "facture") and its English subtitle in an English
 * one. Each chapter title and each video title once per language, standing for
 * the chapter's (or the video's) first line, worth more than a line. The words
 * of a question are asked of both indexes, so it does not matter which language
 * it was typed in.
 *
 * WHAT A READER RECEIVES. A moment of a video the reader may see
 * (`reader.canSeeVideo(slug)`: published, of this release's length, and
 * `audience: "all"` or one of its routes opens for them, §7.4), and nothing of
 * any other: no title, no line, no time. Lines in a row of one video that all
 * answer are ONE moment, at the first of them. The line shown is in the
 * language the words were found in (JBS Praxis, 07/12/2026), and the screen it
 * was spoken over only when the reader can open it.
 *
 * It ranks over every video and gates afterwards, so one index serves every
 * reader, exactly as the guide's passages do.
 */

const words = require("./search");
const { stem, stemFr } = require("./stem");
const { formatTime } = require("./inline");
const { TAB_PARAMS } = require("./manifest");

const LANGS = ["en", "fr"];

/**
 * @param {object[]} manifests  parsed, checked manifests (manifest.js)
 */
function buildLibrary(manifests) {
  const videos = new Map();
  const docs = { en: [], fr: [] };
  for (const m of manifests || []) {
    if (!m || !m.slug || videos.has(m.slug)) continue;
    videos.set(m.slug, m);
    const firstOf = new Map();
    m.cues.forEach((c, i) => {
      if (!firstOf.has(c.chapter)) firstOf.set(c.chapter, i);
    });
    for (const lang of LANGS) {
      docs[lang].push({ key: `${m.slug}@title:${lang}`, slug: m.slug, i: 0, lang, kind: "title", title: true, text: m.title[lang] });
      for (const ch of m.chapters) {
        if (!firstOf.has(ch.n)) continue;
        docs[lang].push({ key: `${m.slug}@c${ch.n}:${lang}`, slug: m.slug, i: firstOf.get(ch.n), lang, kind: "chapter", title: true, text: ch.title[lang] });
      }
      m.cues.forEach((c, i) => {
        docs[lang].push({ key: `${m.slug}@${i}:${lang}`, slug: m.slug, i, lang, kind: "cue", text: c[lang] });
      });
    }
  }
  return {
    videos,
    en: words.createIndex(docs.en, { stem }),
    fr: words.createIndex(docs.fr, { stem: stemFr }),
    byKey: new Map([...docs.en, ...docs.fr].map((d) => [d.key, d])),
  };
}

/** What the meaning index embeds for the videos: every line, chapter and title, per language. */
function momentUnits(library) {
  return [...library.byKey.values()].map((d) => ({ key: d.key, text: d.text }));
}

/**
 * Reciprocal rank fusion (§8.3): each ranking adds 1 / (K + rank). The words
 * count fully; the meaning counts by `weight` (fully from three words of
 * substance, half below). A ranking is a list of keys, best first.
 */
const RRF_K = 60;
function fuse(wordKeys, meaningKeys, weight = 1) {
  const out = new Map();
  wordKeys.forEach((k, r) => out.set(k, (out.get(k) || 0) + 1 / (RRF_K + r + 1)));
  (meaningKeys || []).forEach((k, r) => out.set(k, (out.get(k) || 0) + weight / (RRF_K + r + 1)));
  return out;
}

/** One moment as a reader receives it. */
function momentOf(m, i, lang, reader, score) {
  const cue = m.cues[i];
  const chapter = m.chapters[cue.chapter - 1];
  const canOpen = reader.canOpen || (() => false);
  return {
    slug: m.slug,
    title: m.title[lang],
    at: cue.start,
    time: formatTime(cue.start),
    chapter: { n: chapter.n, title: chapter.title[lang] },
    line: cue[lang],
    lang,
    route: cue.route && canOpen(cue.route) ? cue.route : null,
    score: Math.round(score * 1000) / 1000,
  };
}

/**
 * The words of the moment at `at` in both languages, `{ en, fr }` of
 * `{ title, chapter, line }`, or null. For a list that is drawn in the reader's
 * language without knowing it (⌘K), whichever language the words were found in.
 */
function momentWords(library, slug, at) {
  const m = library && library.videos.get(slug);
  const cue = m && m.cues.find((c) => c.start === at);
  if (!cue) return null;
  const chapter = m.chapters[cue.chapter - 1];
  const say = (lang) => ({ title: m.title[lang], chapter: chapter.title[lang], line: cue[lang] });
  return { en: say("en"), fr: say("fr") };
}

/**
 * The moments that answer the words, best first, at most `limit`.
 *
 * @param {{prefix?: boolean, meaning?: {keys: string[], weight: number}|null, limit?: number}} [opts]
 */
function searchMoments(library, q, reader, opts = {}) {
  if (!library || !library.videos.size) return [];
  const limit = Math.max(0, opts.limit === undefined ? 3 : Number(opts.limit) || 0);
  if (!limit) return [];
  const see = reader.canSeeVideo || (() => false);
  const hits = [
    ...words.query(library.en, q, { prefix: Boolean(opts.prefix) }),
    ...words.query(library.fr, q, { prefix: Boolean(opts.prefix) }),
  ].sort((a, b) => b.score - a.score);
  const meaning = opts.meaning && opts.meaning.keys ? opts.meaning.keys.filter((k) => library.byKey.has(k)) : null;
  let ranked;
  if (meaning && meaning.length) {
    const fused = fuse(hits.map((h) => h.doc.key), meaning, opts.meaning.weight);
    ranked = [...fused].map(([key, score]) => ({ doc: library.byKey.get(key), score })).sort((a, b) => b.score - a.score);
  } else {
    ranked = hits.map((h) => ({ doc: h.doc, score: h.score }));
  }

  // The lines that answer, per video, each with its best score and the language it was found in.
  const lines = new Map();
  for (const { doc, score } of ranked) {
    if (!see(doc.slug)) continue;
    let per = lines.get(doc.slug);
    if (!per) lines.set(doc.slug, (per = new Map()));
    const was = per.get(doc.i);
    if (!was || was.score < score) per.set(doc.i, { score, lang: doc.lang });
  }

  // Lines in a row are one moment, at the first; it scores as its best line, in that line's language.
  const moments = [];
  for (const [slug, per] of lines) {
    const m = library.videos.get(slug);
    const order = [...per.keys()].sort((a, b) => a - b);
    let run = null;
    const close = () => {
      if (run) moments.push(momentOf(m, run.first, run.lang, reader, run.score));
    };
    for (const i of order) {
      const hit = per.get(i);
      if (run && i === run.last + 1) {
        run.last = i;
        if (hit.score > run.score) Object.assign(run, { score: hit.score, lang: hit.lang });
      } else {
        close();
        run = { first: i, last: i, score: hit.score, lang: hit.lang };
      }
    }
    close();
  }
  moments.sort((a, b) => b.score - a.score || a.slug.localeCompare(b.slug) || a.at - b.at);
  return moments.slice(0, limit);
}

const cleanPath = (route) => String(route || "").split(/[?#]/)[0].replace(/\/+$/, "") || "/";

/**
 * The tabs an address names, lower case: `?tab=leave&view=requests` is leave and
 * requests. Both parameters are read as one set, because a sub-tab is written
 * both ways: the guide and an old link say `?tab=requests`, and the app rewrites
 * it to `?tab=leave&view=requests`.
 */
function tabsOf(route) {
  const params = new URLSearchParams(String(route || "").split("#")[0].split("?")[1] || "");
  return new Set(TAB_PARAMS.map((p) => (params.get(p) || "").toLowerCase()).filter(Boolean));
}

/**
 * The Help panel's moments for the screen in view (§3): lines spoken over this
 * route (or, failing that, over the longest route it sits under), the video
 * that spends most of itself on it first (the film about My HR before the one
 * that only passes there), lines in a row as one moment. The line is in the
 * reader's own language, since nothing was searched.
 *
 * THE TAB COUNTS (HLP-06, 26/12/2026). On My HR, Leave, the lines are the ones
 * spoken over Leave: those naming a tab the address names, the ones sharing most
 * tabs first (a sub-tab before the rest of its tab). Where none does, and on the
 * page's first tab, whose address names none, the lines that name no tab. A line
 * of another tab is never offered, and a tab without lines never falls back to
 * another page.
 *
 * A LINE CAN ASK FOR ANOTHER PAGE. A cue's `offer` lists pages it is also worth
 * showing on, though it was filmed elsewhere (a line of a note becoming a task,
 * on My Tasks). It comes second, after the first moment of the page's own film;
 * on a tab that has lines of its own, those keep the place.
 *
 * @param {{lang?: "en"|"fr", limit?: number}} [opts]
 */
function momentsForRoute(library, route, reader, opts = {}) {
  if (!library || !library.videos.size) return [];
  const lang = opts.lang === "fr" ? "fr" : "en";
  const limit = opts.limit === undefined ? 3 : opts.limit;
  const here = cleanPath(route).toLowerCase();
  const see = reader.canSeeVideo || (() => false);
  const videos = [...library.videos.values()].filter((m) => see(m.slug));
  // The best depth: the route itself, else the longest cue route it sits under.
  let best = null;
  for (const m of videos) {
    for (const page of m.cues.flatMap((c) => [c.route, ...(c.offer || [])])) {
      if (!page) continue;
      const there = cleanPath(page).toLowerCase();
      const len = here === there ? Infinity : there !== "/" && here.startsWith(`${there}/`) ? there.length : -1;
      if (len >= 0 && (best === null || len > best)) best = len;
    }
  }
  if (best === null) return [];
  const inView = (page) => {
    if (!page) return false;
    const there = cleanPath(page).toLowerCase();
    return best === Infinity ? there === here : there.length === best && here.startsWith(`${there}/`);
  };
  const matches = (c) => inView(c.route);
  // How many of the address's tabs a line shares; a line of another tab only is out (-1).
  const tabs = tabsOf(route);
  const sharing = (c) => {
    const its = tabsOf(c.route);
    if (!its.size) return 0;
    const same = [...its].filter((t) => tabs.has(t)).length;
    return same || -1;
  };
  const onTab = videos.some((m) => m.cues.some((c) => matches(c) && sharing(c) > 0));
  const out = [];
  for (const m of videos) {
    const about = m.cues.filter(matches).length / m.cues.length;
    let prev = { i: -2, route: null };
    m.cues.forEach((c, i) => {
      if (!matches(c)) return;
      const shared = sharing(c);
      if (onTab ? shared < 1 : shared !== 0) return;
      // Another sub-tab is another moment, even on the next line.
      if (i !== prev.i + 1 || c.route !== prev.route) out.push({ moment: momentOf(m, i, lang, reader, 0), shared, about });
      prev = { i, route: c.route };
    });
  }
  const found = out.sort((a, b) => b.shared - a.shared || b.about - a.about).map((x) => x.moment);
  if (!onTab) {
    const asked = videos.flatMap((m) => m.cues.flatMap((c, i) => ((c.offer || []).some(inView) ? [momentOf(m, i, lang, reader, 0)] : [])));
    found.splice(1, 0, ...asked);
  }
  return found.slice(0, limit);
}

module.exports = { cleanPath, tabsOf, buildLibrary, searchMoments, momentsForRoute, momentWords, momentUnits, fuse, RRF_K };
