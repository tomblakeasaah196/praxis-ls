/**
 * Cache headers for the built staff PWA (client/dist), served single-origin.
 *
 * THE RULE. Everything in dist/ is served with `max-age=1h` EXCEPT the five
 * files that decide which build a device is running. Those are `no-cache` —
 * "store it, but ask the server before using it" — so a deploy is visible the
 * moment it is live, on every device, through whatever sits in between.
 *
 *   sw.js            the service worker. The browser revalidates it on every
 *                    update check regardless of this header, but a CDN or
 *                    reverse proxy in front of us does not: one that honours
 *                    `max-age=3600` answers every device's update check with
 *                    the PREVIOUS build for up to an hour, and the "New version
 *                    available" toast cannot appear for a build the device has
 *                    never been shown.
 *   push-handler.js  pulled into sw.js by `importScripts`. Imported scripts DO
 *                    go through the HTTP cache (updateViaCache: "imports"), so a
 *                    change to push handling alone could sit unnoticed for an
 *                    hour — the byte-comparison that detects an update would
 *                    compare against the cached copy.
 *   index.html       the shell that names the hashed bundles. The SPA fallback
 *                    already sends it with max-age=0; this covers a direct
 *                    `/index.html` request going through express.static.
 *   sw-warm.js       imported by sw.js, like push-handler.js: fetches the rest
 *                    of a new build in the background once the app is idle.
 *   asset-list.json  the list of that build's other files sw-warm.js reads. A
 *                    stale one would warm the previous build's files.
 *
 * The hashed files under assets/ keep their hour — their names change with
 * their bytes, so a stale copy is never asked for.
 */
"use strict";

const path = require("path");

const REVALIDATE_ALWAYS = new Set([
  "sw.js",
  "push-handler.js",
  "sw-warm.js",
  "asset-list.json",
  "index.html",
]);

/*
 * THE CDN IN FRONT (APP-01, measured 10/12/2026). Cloudflare answered /sw.js
 * with `Cache-Control: max-age=14400` and kept a copy at the edge, whatever
 * this server said, so a device asking "is there a new build?" could be shown
 * the old service worker for four hours. Two headers addressed to the CDN, not
 * the browser, say never to keep these files: `CDN-Cache-Control` (the
 * standard one, RFC 9213) and `Cloudflare-CDN-Cache-Control` (Cloudflare's own,
 * which wins over the first there). The zone's Browser Cache TTL can still
 * rewrite what the BROWSER is told, which is why the lead also adds a cache
 * rule (bypass for these paths); a browser checking a service worker for an
 * update goes past its HTTP cache anyway (`updateViaCache: "imports"`).
 */
const CDN_NO_STORE = "no-store";

/** `setHeaders` for express.static over client/dist. */
function setSpaCacheHeaders(res, filePath) {
  if (REVALIDATE_ALWAYS.has(path.basename(filePath))) {
    res.setHeader("Cache-Control", "no-cache");
    res.setHeader("CDN-Cache-Control", CDN_NO_STORE);
    res.setHeader("Cloudflare-CDN-Cache-Control", CDN_NO_STORE);
  }
}

/*
 * A BUILD FILE THAT IS NOT THERE IS A 404, NEVER THE SHELL (16/12/2026).
 *
 * A deploy replaces every hashed file under assets/. A tab opened before it
 * still asks for the old names, and the SPA fallback answered those with
 * index.html, `200 text/html`, under a `.js` name, for an hour at the CDN.
 * The browser then reports a script that "failed to fetch", and the app's own
 * recovery could not tell a stale tab from a broken build: "A screen's code
 * would not load, even after a reload" was raised 22 times in a week. A plain
 * 404 that nothing keeps is the honest answer. A page route never looks like
 * this: it is not under /assets/ (the website's build: /public-assets/) and has
 * no script or style extension.
 */
const BUILD_FILE = /^\/(?:public-)?assets\/|\.(?:m?js|css|map)$/i;

function isBuildFile(reqPath) {
  return BUILD_FILE.test(String(reqPath || ""));
}

function sendMissingBuildFile(res) {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("CDN-Cache-Control", CDN_NO_STORE);
  res.setHeader("Cloudflare-CDN-Cache-Control", CDN_NO_STORE);
  res.status(404).type("text/plain").send("Not found: this file belongs to an earlier version of the app.");
}

module.exports = { setSpaCacheHeaders, REVALIDATE_ALWAYS, isBuildFile, sendMissingBuildFile };
