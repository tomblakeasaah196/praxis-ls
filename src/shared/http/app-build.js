/**
 * Which build of the staff app this server is serving (APP-01, owner
 * 10/12/2026: a new version must reach an open app in about 5 to 10 seconds).
 *
 * The build is named by the ENTRY SCRIPT that client/dist/index.html loads,
 * `/assets/index-<hash>.js`. Vite fingerprints it from its content and from the
 * names of every chunk it imports, so any change to the app gives it a new
 * name, and the running page can read the same name from its own <script> tag
 * without being told anything at build time. Comparing the two is the whole
 * test: equal, the page is current; different, it is not.
 *
 * Null when there is no built client (development, an API-only node): then
 * nothing is announced and nothing is compared.
 */
"use strict";

const fs = require("fs");
const path = require("path");

const DIST_INDEX = path.resolve(__dirname, "../../../client/dist/index.html");

/** The entry script's path in an index.html, or null. */
function entryOf(html) {
  const tags = String(html || "").match(/<script\b[^>]*>/gi) || [];
  for (const tag of tags) {
    if (!/type\s*=\s*["']module["']/i.test(tag)) continue;
    const src = /src\s*=\s*["']([^"']+)["']/i.exec(tag);
    if (src && /\/assets\/[^/]+\.js$/.test(src[1])) return src[1];
  }
  return null;
}

let cached;

/** The served build, read once per process (a deploy is a new process). */
function currentBuild(file = DIST_INDEX) {
  if (cached !== undefined && file === DIST_INDEX) return cached;
  let build = null;
  try {
    build = entryOf(fs.readFileSync(file, "utf8"));
  } catch {
    /* @silent:storage no built client on this node: nothing to announce. */
  }
  if (file === DIST_INDEX) cached = build;
  return build;
}

module.exports = { currentBuild, entryOf };
