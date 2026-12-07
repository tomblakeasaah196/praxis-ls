"use strict";
/**
 * The help videos this release ships: every manifest in `doc/manual/videos/` (doc/HELP_CENTER.md §7.2),
 * read once and kept in memory. A video's words come from here, never from the database: the database
 * holds only which files were uploaded for a slug, so a reader is always told what THIS release says
 * the video contains, and a length that moved marks the slug Needs New File (§7.1).
 *
 * A manifest that fails the shared checks is left out and logged, never served half-right: the guide
 * gate refuses it in CI, so in a running release this is a file that was edited by hand on a server.
 */
const fs = require("node:fs");
const path = require("node:path");
const { parseManifest } = require("@praxis/shared/guide/manifest");
const { logger } = require("../../config/logger");

const DEFAULT_DIR = path.resolve(__dirname, "../../../doc/manual/videos");

let cache = null;

function dir() {
  return process.env.HELP_VIDEOS_DIR || DEFAULT_DIR;
}

/** slug → manifest, in the order of their series and part, then slug. */
function all() {
  if (cache) return cache;
  const out = new Map();
  let files = [];
  try {
    files = fs.readdirSync(dir()).filter((f) => f.endsWith(".json")).sort();
  } catch (err) {
    if (err && err.code !== "ENOENT") logger.warn({ err, dir: dir() }, "[help-video] manifests unreadable");
  }
  const found = [];
  for (const f of files) {
    const { manifest, problems } = parseManifest(fs.readFileSync(path.join(dir(), f), "utf8"));
    if (problems.length || `${manifest.slug}.json` !== f) {
      logger.error({ file: f, problems: problems.length ? problems : ["file name is not its slug"] }, "[help-video] manifest left out");
      continue;
    }
    found.push(manifest);
  }
  found.sort((a, b) => String(a.series || "~").localeCompare(String(b.series || "~")) || (a.part || 0) - (b.part || 0) || a.slug.localeCompare(b.slug));
  for (const m of found) out.set(m.slug, m);
  cache = out;
  return cache;
}

function get(slug) {
  return all().get(slug) || null;
}

/** Tests point HELP_VIDEOS_DIR elsewhere and read again. */
function reset() {
  cache = null;
}

module.exports = { all, get, reset };
