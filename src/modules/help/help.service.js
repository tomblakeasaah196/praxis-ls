/**
 * The Help Center's guide and video moments, served to their reader
 * (doc/HELP_CENTER.md §5, §8, §9).
 *
 * The chapters are FILES, not rows: `doc/manual/<chapter>.md` and their pictures
 * under `doc/manual/img/<chapter>/`, shipped with each release (the Dockerfile
 * copies `doc/manual/`, and CI's docker-build job checks it did). So are the
 * videos' words: `doc/manual/videos/<slug>.json`, read by help-video.manifests.
 * Both are read once, at first use, with the screen registry and `areas.ts` the
 * server twin of canOpenRoute reads (help-access.js), and kept in memory with
 * their words indexes. A release is a restart, so a chapter can never be newer
 * than the screens it describes.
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
const { logger } = require("../../config/logger");
const access = require("./help-access");
const manifests = require("./help-video.manifests");
const videos = require("./help-video.service");
const meaning = require("./help-meaning");

const ROOT = path.resolve(__dirname, "../../..");
const DEFAULT_DIR = path.join(ROOT, "doc", "manual");

/** `doc/manual/<slug>.md`, English: README.md is how to write one, not a chapter. */
const CHAPTER_FILE = /^([a-z0-9]+(?:-[a-z0-9]+)*)\.md$/;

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
  return names
    .filter((n) => CHAPTER_FILE.test(n) && n !== "README.md")
    .sort()
    .map((n) => ({ slug: n.replace(/\.md$/, ""), source: fs.readFileSync(path.join(from, n), "utf8") }));
}

/** The guide, the videos' words and the route model, built once. */
function load() {
  if (state) return state;
  const model = access.routeModel();
  const guide = engine.buildGuide(readChapters(dir), { areaOrder: model.areas.map((a) => a.key) });
  if (guide.problems.length) {
    const chapters = [...new Set(guide.problems.map((p) => p.chapter))];
    logger.error({ chapters, problems: guide.problems.length }, "[help] chapters with problems are not served (npm run check:guide)");
  }
  const library = engine.buildLibrary([...manifests.all().values()]);
  let byHash = null;
  state = {
    guide,
    model,
    library,
    // Every piece of Help text the meaning index holds a vector for (§8.3).
    units: () => [...engine.meaningUnits(guide), ...engine.momentUnits(library)],
    byHash: () => byHash || (byHash = meaning.keysByHash(state.units())),
  };
  return state;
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
function contents(reader, ai = { ask: false, meaning: false }) {
  return { ...engine.contentsFor(load().guide, reader), videos: [], ask: Boolean(ai.ask), meaning: Boolean(ai.meaning) };
}

/** MOMENTS_PER_CHAPTER: the right rail's video moments, at most this many over all the chapter's screens. */
const MOMENTS_PER_CHAPTER = 6;

/**
 * One chapter cut to its reader, with the video moments spoken on the screens
 * of the sections they kept (each video's gate already applied), for the
 * desktop's right rail. Null when nothing of it is theirs.
 */
function chapter(slug, reader, lang = "en") {
  const { guide, library } = load();
  const cut = engine.chapterFor(guide, slug, reader);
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
  const { guide, library } = load();
  return { route, ...engine.forScreen(guide, route, reader, { library, lang }) };
}

/**
 * Sections, tasks and moments that answer the words. With `opts.meaning` on
 * (AI on for the tenant), a question of three words or more is also embedded
 * and the two rankings fused; whatever goes wrong there, the words answer.
 *
 * @param {{q: string, offset?: number, limit?: number, prefix?: boolean}} body
 * @param {{meaning?: boolean, moments?: number}} [opts]
 */
async function search({ q, offset, limit, prefix }, reader, opts = {}) {
  const st = load();
  const ranked = opts.meaning ? await meaning.rank(q, st, { on: true }) : null;
  return engine.searchFor(st.guide, q, reader, { offset, limit, prefix, library: st.library, meaning: ranked, moments: opts.moments });
}

/** The words engine alone, for callers that must not wait on a vendor (⌘K). */
function searchWords({ q, offset, limit, prefix }, reader, opts = {}) {
  const { guide, library } = load();
  return engine.searchFor(guide, q, reader, { offset, limit, prefix, library, moments: opts.moments });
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
  readerFor,
  readerOf,
  contents,
  chapter,
  forScreen,
  search,
  searchWords,
  picture,
  units,
  reset,
  DEFAULT_DIR,
};
