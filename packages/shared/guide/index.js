"use strict";
/**
 * The guide engine (doc/HELP_CENTER.md §4): one parser, one filter, one words
 * engine, used by the API (src/modules/help), the gate (scripts/check-guide.js)
 * and the tests. It reads no files: the caller hands it each chapter's source,
 * so the same code runs at boot, in the gate and in a unit test.
 *
 *   const guide = buildGuide([{ slug, source, fr? }], { areaOrder, lang? })
 *                                       lang "fr": each chapter in its French
 *                                       file where it has one (translate.js)
 *   contentsFor(guide, reader)          the chapters and sections a reader may read
 *   chapterFor(guide, slug, reader)     one chapter cut to them, or null (a 404)
 *   forScreen(guide, route, reader)     the Help panel's For This Screen
 *   searchFor(guide, q, reader, opts)   ranked sections and tasks, a page at a time,
 *                                       and the video moments that answer (PR 3)
 *   pictureAllowed(guide, slug, file, reader)
 *   meaningUnits(guide)                 what the meaning index embeds (PR 3)
 *
 * The videos are a second corpus beside the guide (moments.js): `buildLibrary`
 * over the shipped manifests, handed to searchFor and forScreen as
 * `opts.library`. The meaning ranking, when there is one, is handed in as
 * `opts.meaning` ({ keys, weight }): the server embeds the question and looks
 * the nearest units up in the platform database; this file only fuses ranks.
 *
 * A reader is { canOpen(route), canDo(module, action), canSeeVideo(slug) }
 * (filter.js); the server builds one from navAccess() and the route twin.
 */

const { parseChapter, walk } = require("./parse");
const filter = require("./filter");
const { passagesOf } = require("./passages");
const words = require("./search");
const { plain, formatTime, parseTime } = require("./inline");
const { parseNeeds, holds } = require("./needs");
const access = require("./access");
const moments = require("./moments");
const { translateChapter } = require("./translate");
const { opensWhole } = require("./length");
const { stemFr } = require("./stem");

/**
 * @param {{slug: string, source: string, fr?: string}[]} files  `fr`: the chapter's
 *        French file, when it has one (`<slug>.fr.md`)
 * @param {{areaOrder?: string[], lang?: "en"|"fr"}} [opts]  areas.ts keys in rail
 *        order; the language of the guide. A French guide serves each chapter in
 *        its French file, and in English where it has none or its French has a
 *        problem: a reader is never left without the chapter (doc/HELP_CENTER.md §5.4).
 */
function buildGuide(files, opts = {}) {
  const lang = opts.lang === "fr" ? "fr" : "en";
  const chapters = [];
  const problems = [];
  for (const f of files) {
    const r = parseChapter(f.source, { slug: f.slug });
    for (const p of r.problems) problems.push({ chapter: f.slug, ...p });
    // A chapter with a problem is not served: the gate names it, and a reader
    // never receives half a chapter.
    if (r.problems.length) continue;
    // Counted on the English, so a chapter opens the same way in both languages.
    const whole = opensWhole(r.chapter);
    if (lang === "fr" && typeof f.fr === "string") {
      const t = translateChapter(r.chapter, f.fr);
      for (const p of t.problems) problems.push({ chapter: `${f.slug}.fr`, ...p });
      if (!t.problems.length) { chapters.push({ ...t.chapter, whole }); continue; }
    }
    chapters.push({ ...r.chapter, lang: "en", whole });
  }
  const areaRank = new Map((opts.areaOrder || []).map((k, i) => [k, i]));
  // Getting Started, then each module's chapters in the ribbon's order, then the topics.
  const rank = (c) => {
    if (c.order !== null) return [0, c.order];
    if (c.areas.length) return [2, 0];
    return [1, areaRank.has(c.area) ? areaRank.get(c.area) : 999];
  };
  chapters.sort((a, b) => {
    const [x1, x2] = rank(a);
    const [y1, y2] = rank(b);
    return x1 - y1 || x2 - y2 || a.title.localeCompare(b.title);
  });
  const bySlug = new Map(chapters.map((c) => [c.slug, c]));
  const byId = new Map();
  for (const c of chapters) {
    for (const s of c.sections) {
      byId.set(s.id, { chapter: c, section: s, task: null });
      for (const b of s.blocks) if (b.kind === "task") byId.set(b.id, { chapter: c, section: s, task: b });
    }
  }
  const passages = chapters.flatMap(passagesOf);
  const index = words.createIndex(passages.filter((p) => !p.whole), lang === "fr" ? { stem: stemFr } : {});
  const byKey = new Map(passages.map((p) => [p.key, p]));
  return { lang, chapters, bySlug, byId, passages, byKey, index, problems };
}

/**
 * Everything of the guide the meaning index embeds: every passage, including
 * the `whole` ones that stand for a section or a task and are never searched by
 * words. Keyed as the passages are, so a meaning hit maps back to its passage.
 */
function meaningUnits(guide) {
  return guide.passages.map((p) => ({ key: p.key, text: p.text }));
}

/** May the reader receive this passage: its screen, its needs, its video. */
function passageOpen(p, reader) {
  if (p.screen && !(reader.canOpen || (() => false))(filter.pathOf(p.screen))) return false;
  const canDo = reader.canDo || (() => false);
  if (!p.needs.every((need) => holds(need, canDo))) return false;
  if (p.video && !(reader.canSeeVideo || (() => false))(p.video)) return false;
  return true;
}

function contentsFor(guide, reader) {
  const chapters = [];
  for (const c of guide.chapters) {
    const o = filter.outline(c, reader);
    if (o) chapters.push(o);
  }
  return { chapters };
}

function chapterFor(guide, slug, reader) {
  const c = guide.bySlug.get(slug);
  if (!c) return null;
  const ids = filter.readableIds(guide.chapters, reader);
  const cut = filter.cutChapter(c, reader, { ids });
  if (!cut) return null;
  const { shots, ...out } = cut;
  return out;
}

/** May the reader fetch `<shot>.<device>.webp` of a chapter: a part they keep shows it. */
function pictureAllowed(guide, slug, file, reader) {
  const m = String(file || "").match(/^([a-z0-9]+(?:-[a-z0-9]+)*)\.(desktop|phone)\.webp$/);
  if (!m) return false;
  const c = guide.bySlug.get(slug);
  if (!c) return false;
  const cut = filter.cutChapter(c, reader, { ids: new Map() });
  return Boolean(cut && cut.shots.includes(`${m[1]}.${m[2]}`));
}

/**
 * The sections whose screen is the route in view, or failing that the longest
 * screen the path sits under, so a record's own page finds its list's section.
 *
 * THE TAB COUNTS, by the video moments' rule (HLP-06): the sections of the tab
 * in view, its sub-tab's first; the page's general sections where the tab has
 * none; never another tab's. A record's page has no tab of its list's.
 */
function forScreen(guide, route, reader, opts = {}) {
  const found = sectionsForScreen(guide, route, reader);
  // The video moments spoken on this route, at most three (§3), in the reader's language.
  return { ...found, moments: moments.momentsForRoute(opts.library, route, reader, { lang: opts.lang, limit: 3 }) };
}

function sectionsForScreen(guide, route, reader) {
  const lowerHere = moments.cleanPath(route).toLowerCase();
  const tabs = [...moments.tabsOf(route)];
  const ids = filter.readableIds(guide.chapters, reader);
  const candidates = [];
  for (const c of guide.chapters) {
    for (const s of c.sections) {
      if (!s.screen) continue;
      const lowerThere = moments.cleanPath(s.screen).toLowerCase();
      const its = [...moments.tabsOf(s.screen)];
      let depth = -1;
      if (lowerHere === lowerThere) depth = its.length ? (its.every((t) => tabs.includes(t)) ? 3 : -1) : 2;
      else if (!its.length && lowerHere.startsWith(`${lowerThere}/`)) depth = 1;
      if (depth < 0) continue;
      // An address names its tab, then its sub-tab: the later its last name, the closer the section.
      candidates.push({ c, s, depth, len: lowerThere.length, near: Math.max(-1, ...its.map((t) => tabs.indexOf(t))) });
    }
  }
  if (!candidates.length) return { sections: [] };
  const best = Math.max(...candidates.map((x) => x.depth * 10000 + x.len));
  candidates.sort((a, b) => b.near - a.near);
  const sections = [];
  for (const { c, s, depth, len } of candidates) {
    if (depth * 10000 + len !== best) continue;
    const cut = filter.cutChapter({ ...c, sections: [s] }, reader, { ids });
    if (!cut) continue;
    const sec = cut.sections[0];
    const lead = sec.blocks.find((b) => b.kind === "para");
    const tasks = sec.blocks.filter((b) => b.kind === "task");
    // The first steps the reader would follow: the section's own, or its first task's.
    let steps = null;
    const own = sec.blocks.find((b) => b.kind === "steps");
    const holder = own ? { task: null, list: own } : tasks.map((t) => ({ task: t, list: t.blocks.find((b) => b.kind === "steps") })).find((x) => x.list);
    if (holder) {
      steps = {
        task: holder.task ? holder.task.id : null,
        items: holder.list.items.slice(0, 3).map((it) => ({ n: it.n, inlines: it.inlines })),
        more: holder.list.items.length > 3,
      };
    }
    sections.push({
      chapter: c.slug,
      chapterTitle: c.title,
      id: sec.id,
      title: sec.title,
      lead: lead ? lead.inlines : null,
      tasks: tasks.map((t) => ({ id: t.id, title: t.title })),
      steps,
    });
  }
  return { sections };
}

const SNIPPET = 180;
const snippet = (s) => (s.length > SNIPPET ? `${s.slice(0, SNIPPET - 1).replace(/\s+\S*$/, "")}…` : s);

/**
 * Sections and tasks that answer the words, best first, each once, with the
 * step that answers; and, on the first page, the video moments that answer
 * (at most `opts.moments`, three by default). Only what the reader may receive
 * is counted or returned.
 *
 * With a meaning ranking (`opts.meaning`), the words and the meaning are fused
 * by reciprocal rank (§8.3); without one, the words answer alone, exactly as
 * they did before the meaning index existed.
 *
 * @param {{offset?: number, limit?: number, prefix?: boolean, moments?: number,
 *          library?: object, meaning?: {keys: string[], weight: number}|null}} [opts]
 * @returns {{results: object[], total: number, offset: number, limit: number, moments: object[], meaning: boolean}}
 */
function searchFor(guide, q, reader, opts = {}) {
  const offset = Math.max(0, Number(opts.offset) || 0);
  const limit = Math.min(50, Math.max(1, Number(opts.limit) || 10));
  const wordHits = words.query(guide.index, q, { prefix: Boolean(opts.prefix) });
  const meaningKeys = opts.meaning && Array.isArray(opts.meaning.keys) ? opts.meaning.keys.filter((k) => guide.byKey.has(k)) : [];
  const fused = Boolean(opts.meaning) && meaningKeys.length > 0;
  const hits = fused
    ? [...moments.fuse(wordHits.map((h) => h.doc.key), meaningKeys, opts.meaning.weight)]
        .map(([key, score]) => ({ doc: guide.byKey.get(key), score }))
        .sort((a, b) => b.score - a.score)
    : wordHits;
  const seen = new Set();
  const all = [];
  for (const h of hits) {
    const p = h.doc;
    if (!passageOpen(p, reader)) continue;
    const id = p.task || p.section;
    if (seen.has(id)) continue;
    seen.add(id);
    const c = guide.bySlug.get(p.chapter);
    all.push({
      kind: p.task ? "task" : "section",
      id,
      title: p.task ? p.taskTitle : p.sectionTitle,
      chapter: p.chapter,
      chapterTitle: c ? c.title : p.chapter,
      section: { id: p.section, title: p.sectionTitle },
      screen: p.screen,
      step: p.step ? filter.stepNumber(p.step.before, reader) : null,
      text: p.title || p.whole ? null : snippet(p.text),
      score: Math.round(h.score * 1000) / 1000,
    });
  }
  const momentLimit = opts.moments === undefined ? 3 : Math.max(0, Number(opts.moments) || 0);
  const found = offset === 0 && momentLimit
    ? moments.searchMoments(opts.library, q, reader, { prefix: opts.prefix, meaning: opts.meaning || null, limit: momentLimit })
    : [];
  return { results: all.slice(offset, offset + limit), total: all.length, offset, limit, moments: found, meaning: fused };
}

module.exports = {
  buildGuide,
  contentsFor,
  chapterFor,
  forScreen,
  searchFor,
  pictureAllowed,
  passageOpen,
  meaningUnits,
  buildLibrary: moments.buildLibrary,
  searchMoments: moments.searchMoments,
  momentsForRoute: moments.momentsForRoute,
  momentWords: moments.momentWords,
  momentUnits: moments.momentUnits,
  fuse: moments.fuse,
  // The pieces, for the gate and the tests.
  parseChapter,
  walk,
  cutChapter: filter.cutChapter,
  outline: filter.outline,
  opensWhole,
  readableIds: filter.readableIds,
  stepNumber: filter.stepNumber,
  passagesOf,
  translateChapter,
  createIndex: words.createIndex,
  query: words.query,
  terms: words.terms,
  words: words.words,
  plain,
  formatTime,
  parseTime,
  parseNeeds,
  holds,
  routeAccess: access,
};
