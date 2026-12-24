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
 * A REAL VISITOR IS NEVER ASKED ABOUT HERE. Their report is always filed.
 */

"use strict";

const http = require("http");
const { config } = require("../../config/env");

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

/**
 * True when this is a robot that skipped a file we do deliver. Never throws,
 * and false (file the fault) whenever that cannot be shown.
 *
 * @param {{ kind?: string, detail?: object, userAgent?: string, host?: string }} report
 */
async function crawlerSkippedIt({ kind, detail, userAgent, host }, { ask = delivers } = {}) {
  try {
    if (kind !== "chunk" || !isCrawler(userAgent)) return false;
    const name = fileOf(detail);
    return !!name && (await ask(name, host));
  } catch {
    // @silent:teardown — nothing can be shown, so the caller files the fault.
    return false;
  }
}

module.exports = { crawlerSkippedIt, isCrawler, fileOf, delivers };
