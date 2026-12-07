/**
 * The Help Center's guide, served to its reader (doc/HELP_CENTER.md §5, §9).
 *
 * The chapters are FILES, not rows: `doc/manual/<chapter>.md` and their pictures
 * under `doc/manual/img/<chapter>/`, shipped with each release (the Dockerfile
 * copies `doc/manual/`, and CI's docker-build job checks it did). They are read
 * once, at first use, with the screen registry and `areas.ts` the server twin
 * of canOpenRoute reads, and kept in memory with their words index. A release
 * is a restart, so a chapter can never be newer than the screens it describes.
 *
 * EVERYTHING IS CUT TO THE READER HERE, before it leaves the server (§5.3). The
 * reader is three questions answered from `navAccess()`, the same answer the
 * shell's ribbon is built from:
 *
 *   canOpen(route)          the twin of the client's canOpenRoute
 *   canDo(module, action)   rbac.js's answer, from the same grants
 *   canSeeVideo(slug)       PR 2's video gate (§7.4); until then, no video
 *
 * A chapter with a problem is not served at all (the gate, `npm run
 * check:guide`, names it); a reader never receives half a chapter.
 */
"use strict";

const fs = require("fs");
const path = require("path");
const engine = require("@praxis/shared/guide");
const { routeAccess } = require("@praxis/shared");
const { logger } = require("../../config/logger");

const ROOT = path.resolve(__dirname, "../../..");
const DEFAULT_DIR = path.join(ROOT, "doc", "manual");
const REGISTRY = path.join(ROOT, "client", "src", "app", "screen-registry.json");
const AREAS = path.join(ROOT, "client", "src", "app", "layout", "areas.ts");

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

/** The guide and the route model, built once. */
function load() {
  if (state) return state;
  const model = routeAccess.buildRouteModel({
    registry: JSON.parse(fs.readFileSync(REGISTRY, "utf8")),
    areas: fs.readFileSync(AREAS, "utf8"),
  });
  const guide = engine.buildGuide(readChapters(dir), { areaOrder: model.areas.map((a) => a.key) });
  if (guide.problems.length) {
    const chapters = [...new Set(guide.problems.map((p) => p.chapter))];
    logger.error({ chapters, problems: guide.problems.length }, "[help] chapters with problems are not served (npm run check:guide)");
  }
  state = { guide, model };
  return state;
}

/**
 * The reader as the guide asks about them.
 * @param {{modules: string[], actions?: object, isCeo?: boolean}} access  navAccess()
 */
function readerFor(access) {
  const { model } = load();
  return {
    canOpen: (route) => routeAccess.canOpenRoute(access, route, model),
    canDo: (module, action) => routeAccess.canDo(access, module, action),
    // The video library arrives with PR 2; until it does, no moment is sent.
    canSeeVideo: () => false,
  };
}

function contents(reader) {
  return { ...engine.contentsFor(load().guide, reader), videos: [], ask: false, meaning: false };
}

function chapter(slug, reader) {
  return engine.chapterFor(load().guide, slug, reader);
}

function forScreen(route, reader) {
  return { route, ...engine.forScreen(load().guide, route, reader), moments: [] };
}

function search({ q, offset, limit, prefix }, reader) {
  return engine.searchFor(load().guide, q, reader, { offset, limit, prefix });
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

/** Test seam: read the manual from another folder, or again. */
function reset(opts = {}) {
  state = null;
  dir = opts.dir || DEFAULT_DIR;
}

module.exports = { load, readerFor, contents, chapter, forScreen, search, picture, reset, DEFAULT_DIR };
