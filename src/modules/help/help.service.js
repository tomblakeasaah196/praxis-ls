/**
 * The Help Center's guide and video moments, served to their reader
 * (doc/HELP_CENTER.md §5, §8, §9).
 *
 * The chapters are FILES, not rows: `doc/manual/<chapter>.md`, its French
 * `<chapter>.fr.md` where it has one (§5.4), and their pictures
 * under `doc/manual/img/<chapter>/`, shipped with each release (the Dockerfile
 * copies `doc/manual/`, and CI's docker-build job checks it did). So are the
 * videos' words: `doc/manual/videos/<slug>.json`, read by help-video.manifests.
 * Both are read once, before the API listens (`warm`, called by server.js), with
 * the screen registry and `areas.ts` the server twin of canOpenRoute reads
 * (help-access.js), and kept in memory with their words indexes. A release is a
 * restart, so a chapter can never be newer than the screens it describes.
 *
 * EVERYTHING IS CUT TO THE READER HERE, before it leaves the server (§5.3). The
 * reader is three questions answered from `navAccess()`, the same answer the
 * shell's ribbon is built from:
 *
 *   canOpen(route)          the twin of the client's canOpenRoute
 *   canDo(module, action)   rbac.js's answer, from the same grants
 *   canSeeVideo(slug)       published, of this release's length, and its
 *                           audience or one of its routes opens for them (§7.4)
 *
 * One reader serves the panel, `/help`, ⌘K (help.search.js) and Praxis AI
 * (help.ai.js), so a role without Finance never receives a Finance section or a
 * Finance moment from any of them.
 *
 * A chapter with a problem is not served at all (the gate, `npm run
 * check:guide`, names it); a reader never receives half a chapter.
 */
"use strict";

const fs = require("fs");
const path = require("path");
const engine = require("@praxis/shared/guide");
const folders = require("@praxis/shared/guide/folders");
const { logger } = require("../../config/logger");
const access = require("./help-access");
const manifests = require("./help-video.manifests");
const videos = require("./help-video.service");
const meaning = require("./help-meaning");

const ROOT = path.resolve(__dirname, "../../..");
const DEFAULT_DIR = path.join(ROOT, "doc", "manual");

/** `doc/manual/<slug>.md`, English: README.md is how to write one, not a chapter. */
const CHAPTER_FILE = /^([a-z0-9]+(?:-[a-z0-9]+)*)\.md$/;
/** `doc/manual/<slug>.fr.md`: the same chapter in French, the names on the screen in English. */
const FRENCH_FILE = (slug) => `${slug}.fr.md`;

/** The reader's language: French or, for anything else, English. */
const langOf = (lang) => (lang === "fr" ? "fr" : "en");

let state = null;
let dir = DEFAULT_DIR;

function readChapters(from) {
  let names = [];
  try {
    names = fs.readdirSync(from);
  } catch (err) {
    // taxonomy: degraded-optional — no manual on disk (an image built without
    // doc/manual): Help answers with an empty guide rather than failing the page.
    logger.error({ err, dir: from }, "[help] the manual is missing; the Help Center has no chapters");
    return [];
  }
  const all = new Set(names);
  return names
    .filter((n) => CHAPTER_FILE.test(n) && n !== "README.md")
    .sort()
    .map((n) => {
      const slug = n.replace(/\.md$/, "");
      const out = { slug, source: fs.readFileSync(path.join(from, n), "utf8") };
      if (all.has(FRENCH_FILE(slug))) out.fr = fs.readFileSync(path.join(from, FRENCH_FILE(slug)), "utf8");
      return out;
    });
}

/**
 * The guide in both languages, the videos' words and the route model, built
 * once. The French guide holds every chapter: in French where its French file
 * is in step with its English, in English otherwise (§5.4).
 */
function load() {
  if (state) return state;
  const model = access.routeModel();
  const files = readChapters(dir);
  const areaOrder = model.areas.map((a) => a.key);
  const guide = engine.buildGuide(files, { areaOrder });
  const fr = engine.buildGuide(files, { areaOrder, lang: "fr" });
  if (guide.problems.length) {
    const chapters = [...new Set(guide.problems.map((p) => p.chapter))];
    logger.error({ chapters, problems: guide.problems.length }, "[help] chapters with problems are not served (npm run check:guide)");
  }
  const frOnly = fr.problems.filter((p) => /\.fr$/.test(p.chapter));
  if (frOnly.length) {
    const chapters = [...new Set(frOnly.map((p) => p.chapter))];
    logger.error({ chapters, problems: frOnly.length }, "[help] French chapters with problems are served in English (npm run check:guide)");
  }
  const library = engine.buildLibrary([...manifests.all().values()]);
  let byHash = null;
  state = {
    guide,
    guides: { en: guide, fr },
    model,
    library,
    // Every piece of Help text the meaning index holds a vector for (§8.3). The
    // English: a French chapter is in step with it, so a passage's key is the
    // same in both and a meaning hit finds its French passage too.
    units: () => [...engine.meaningUnits(guide), ...engine.momentUnits(library)],
    byHash: () => byHash || (byHash = meaning.keysByHash(state.units())),
  };
  return state;
}

/**
 * The guide made ready before anyone asks for it (server.js, before it listens).
 *
 * Reading and indexing every chapter in both languages takes a second or more,
 * all of it on the one thread the API answers from. Left to the first reader
 * after a release, it kept them on an empty Help page and held up every other
 * request with it, on days with fifteen releases (JBS Praxis, 22/12/2026: "Why
 * does the help center open like this?"). It never stops the API starting: a
 * guide that cannot be read is said here, and again when Help is opened.
 */
function warm() {
  const from = Date.now();
  try {
    const { guide } = load();
    logger.info({ chapters: guide.chapters.length, ms: Date.now() - from }, "[help] the guide is ready");
  } catch (err) {
    logger.error({ err }, "[help] the guide could not be prepared: the Help Center will not open");
  }
}

/**
 * The reader as the guide asks about them.
 *
 * @param {{modules: string[], actions?: object, isCeo?: boolean}} navAccess  navAccess()
 * @param {Set<string>} [published]  the slugs readers may be offered (help-video.service);
 *        none when left out, so a caller that did not ask is never shown a video.
 */
function readerFor(navAccess, published = new Set()) {
  load();
  return {
    canOpen: (route) => access.canOpen(navAccess, route),
    canDo: (module, action) => access.canDo(navAccess, module, action),
    canSeeVideo: (slug) => {
      if (!published.has(slug)) return false;
      const m = manifests.get(slug);
      return Boolean(m && videos.visible(m, navAccess));
    },
  };
}

/** The reader, with the published videos read (briefly cached; none when the table is away). */
async function readerOf(navAccess) {
  return readerFor(navAccess, await videos.publishedSlugs());
}

/**
 * @param {{ask: boolean, meaning: boolean}} ai  what AI adds for this tenant now (help.ai-gate)
 */
function contents(reader, ai = { ask: false, meaning: false }, lang = "en") {
  return { ...engine.contentsFor(guideOf(lang), reader), videos: [], ask: Boolean(ai.ask), meaning: Boolean(ai.meaning) };
}

/** The guide a reader of this language reads. */
function guideOf(lang) {
  return load().guides[langOf(lang)];
}

/** MOMENTS_PER_CHAPTER: the right rail's video moments, at most this many over all the chapter's screens. */
const MOMENTS_PER_CHAPTER = 6;

/**
 * One chapter cut to its reader, with the video moments spoken on the screens
 * of the sections they kept (each video's gate already applied), for the
 * desktop's right rail. Null when nothing of it is theirs.
 */
function chapter(slug, reader, lang = "en") {
  const { library } = load();
  const cut = engine.chapterFor(guideOf(lang), slug, reader);
  if (!cut) return cut;
  const moments = [];
  const seen = new Set();
  for (const s of cut.sections) {
    if (!s.screen) continue;
    for (const m of engine.momentsForRoute(library, s.screen, reader, { lang, limit: 3 })) {
      const key = `${m.slug}@${m.at}`;
      if (seen.has(key)) continue;
      seen.add(key);
      moments.push(m);
    }
  }
  return { ...cut, moments: moments.slice(0, MOMENTS_PER_CHAPTER) };
}

function forScreen(route, reader, lang = "en") {
  const { library } = load();
  return { route, ...engine.forScreen(guideOf(lang), route, reader, { library, lang }) };
}

/**
 * Sections, tasks and moments that answer the words. With `opts.meaning` on
 * (AI on for the tenant), a question of three words or more is also embedded
 * and the two rankings fused; whatever goes wrong there, the words answer.
 *
 * The guide searched is the reader's language's (`lang`): a French reader's
 * words are stemmed as French and the sections come back with French titles.
 *
 * @param {{q: string, offset?: number, limit?: number, prefix?: boolean, lang?: "en"|"fr"}} body
 * @param {{meaning?: boolean, moments?: number}} [opts]
 */
async function search({ q, offset, limit, prefix, lang }, reader, opts = {}) {
  const st = load();
  const ranked = opts.meaning ? await meaning.rank(q, st, { on: true }) : null;
  return engine.searchFor(guideOf(lang), q, reader, { offset, limit, prefix, library: st.library, meaning: ranked, moments: opts.moments });
}

/** The words engine alone, for callers that must not wait on a vendor (⌘K). */
function searchWords({ q, offset, limit, prefix, lang }, reader, opts = {}) {
  const { library } = load();
  return engine.searchFor(guideOf(lang), q, reader, { offset, limit, prefix, library, moments: opts.moments });
}

/**
 * A section's or task's title by its id, in a language: in French only when its
 * chapter is served in French (null otherwise), so a caller can fall back.
 */
function titleOf(id, lang = "en") {
  const hit = guideOf(lang).byId.get(id);
  if (!hit || (langOf(lang) === "fr" && hit.chapter.lang !== "fr")) return null;
  return hit.task ? hit.task.title : hit.section.title;
}

/** The title of the chapter a section or a task is in, or null where that chapter is not in French. */
function chapterTitleOf(id, lang = "en") {
  const hit = guideOf(lang).byId.get(id);
  return hit && (langOf(lang) !== "fr" || hit.chapter.lang === "fr") ? hit.chapter.title : null;
}

/** A video moment's title, chapter and line in both languages, `{ en, fr }` (⌘K draws the reader's own). */
function momentWords(slug, at) {
  return engine.momentWords(load().library, slug, at);
}

/** The file of a picture the reader may see, or null (missing and refused look alike). */
function picture(chapterSlug, file, reader) {
  if (!engine.pictureAllowed(load().guide, chapterSlug, file, reader)) return null;
  const full = path.join(dir, "img", chapterSlug, file);
  // The names are validated (help.validator) and allowed by the guide; this is
  // the belt to those braces.
  if (!full.startsWith(path.join(dir, "img") + path.sep)) return null;
  return fs.existsSync(full) ? full : null;
}

/**
 * slug → its folders' modules (areas.ts keys, or `start`), from the chapters that link it (§7.5).
 * Worked out again only when the manifests are read again (a test's; a release is a restart).
 */
let filed = { from: null, modules: null };
function videoModules() {
  const { guide, model } = load();
  const shipped = manifests.all();
  if (filed.from !== shipped) {
    filed = { from: shipped, modules: folders.videoModules({ chapters: guide.chapters, manifests: [...shipped.values()], model }) };
  }
  return filed.modules;
}

/** Every piece of Help text, for the worker's meaning index (help-index). */
function units() {
  return load().units();
}

/** Test seam: read the manual from another folder, or again (and the manifests with it). */
function reset(opts = {}) {
  state = null;
  dir = opts.dir || DEFAULT_DIR;
  manifests.reset();
  videos.forgetPublished();
}

module.exports = {
  load,
  warm,
  readerFor,
  readerOf,
  contents,
  chapter,
  forScreen,
  search,
  searchWords,
  momentWords,
  titleOf,
  chapterTitleOf,
  picture,
  units,
  videoModules,
  reset,
  DEFAULT_DIR,
};
