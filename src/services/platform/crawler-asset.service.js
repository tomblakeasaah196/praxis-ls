/**
 * A robot reports that a page's file would not load: whose doing was it?
 *
 * Faults 696e400d and 67e8c4d4 (24/12/2026) were both OpenAI's search robot
 * reading a tenant's website. It ran our page, skipped some of its files, and
 * our page reported, truthfully, that they had not arrived. Six earlier faults
 * (19 to 22/12) were other robots doing the same. The files were there.
 *
 * The owner's decision (24/12/2026): a robot counts only when the problem is
 * ours. So before one is filed, this server is asked for that very file, the
 * way a visitor would ask. Delivered: the robot chose not to take it, which
 * goes to the app log. Not delivered: a fault, as ever.
 *
 * IT CAME BACK (67e8c4d4, 24/12/2026, 22:43), and the file really was missing.
 * Bing opened a careers page from a copy it had read before a deploy, and the
 * deploy had thrown that version's files away. They are kept for a month now
 * (asset-archive.js). A robot whose copy is older than that is holding a page
 * we stopped answering for: its copy, not our fault. "Older" is never guessed.
 * It is a version the archive does not hold, while the archive does hold the
 * one running; a version it holds with a file missing is a fault.
 *
 * A REAL VISITOR IS NEVER ASKED ABOUT HERE. Their report is always filed.
 */

"use strict";

const http = require("http");
const path = require("path");
const { config } = require("../../config/env");
const { keepsVersion } = require("../../shared/http/asset-archive");

/** Robots that say so. CUBOT is a make of phone, held by real people. */
const CRAWLER = /(?<!cu)bot\b|crawler|spider|externalagent|externalfetcher|facebookexternalhit|chatgpt-user|google-inspectiontool/i;
const isCrawler = (userAgent) => CRAWLER.test(String(userAgent || ""));

/** Our own build's files only, by plain name: nothing else is ever asked for. */
const BUILD_FILE = /\/public-assets\/([A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)*\.(?:js|css))(?![A-Za-z0-9_.-])/;
const TYPE = { js: /javascript/i, css: /text\/css/i };
const ASK_MS = 3_000;

/** The file a report is about: `file` for styles, inside the browser's own words for code. */
function fileOf(detail) {
  const m = BUILD_FILE.exec(String((detail && (detail.file || detail.error)) || ""));
  return m ? m[1] : null;
}

/** Ask this very server for the file, on the visitor's host. */
function delivers(name, host, port = config.PORT) {
  return new Promise((resolve) => {
    const req = http.request(
      { host: "127.0.0.1", port, method: "HEAD", path: `/public-assets/${name}`, headers: { host }, timeout: ASK_MS },
      (res) => {
        res.resume();
        resolve(res.statusCode === 200 && TYPE[name.split(".").pop()].test(res.headers["content-type"] || ""));
      },
    );
    req.on("timeout", () => req.destroy());
    req.on("error", () => resolve(false));
    req.end();
  });
}

/** Is the page from a version older than the files we keep? Only a working archive can say so. */
function olderThanWeKeep(release) {
  const archive = path.resolve(config.PUBLIC_ASSET_ARCHIVE_PATH);
  return /^[0-9a-f]{40}$/.test(String(release || "")) && keepsVersion(archive, config.BUILD_SHA) && !keepsVersion(archive, release);
}

/**
 * True when this is a robot that skipped a file we do deliver, or one reading a
 * page older than the files we keep. Never throws, and false (file the fault)
 * whenever neither can be shown.
 *
 * @param {{ kind?: string, detail?: object, userAgent?: string, host?: string, release?: string }} report
 *        `release`: the version the page says it is
 */
async function crawlerSkippedIt({ kind, detail, userAgent, host, release }, { ask = delivers } = {}) {
  try {
    if (kind !== "chunk" || !isCrawler(userAgent)) return false;
    const name = fileOf(detail);
    return !!name && ((await ask(name, host)) || olderThanWeKeep(release));
  } catch {
    // @silent:teardown — nothing can be shown, so the caller files the fault.
    return false;
  }
}

module.exports = { crawlerSkippedIt, isCrawler, fileOf, delivers };
