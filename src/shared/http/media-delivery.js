/**
 * How `/media/<key>` delivers a PUBLIC file when storage is a bucket (s3 driver).
 *
 * ── THE BUG THIS CLOSES (7 Dec 2026) ───────────────────────────────────────
 *
 * Production moved its documents to the Cloudflare R2 bucket (doc/STANDBY.md)
 * and `/media` began answering every permitted key with a 302 to a presigned
 * bucket URL. An <img> follows that redirect happily: the page's `img-src`
 * allows `https:`. But the staff app's service worker answers every image this
 * origin serves (client/config/sw-routes.ts, `isOwnImage`), and the worker's
 * own `fetch()` is checked against the policy `sw.js` was served with, which
 * has no `connect-src`, so `default-src 'self'`. The redirect hop to the bucket
 * was refused inside the browser and the <img> drew a broken frame.
 *
 * Nothing announced it. Every image the worker had cached BEFORE the switch
 * (the tenant logo, the login hero, the old profile picture) kept rendering
 * from that cache, so the first visible casualty was the first NEW picture: an
 * owner who changed their avatar and then saw a broken circle on the sign-in
 * and lock screens of every device. A fresh device would have lost the logo too.
 *
 * ── THE RULE ──────────────────────────────────────────────────────────────
 *
 * The app sends the bytes itself, from its own origin, under both drivers. The
 * keys that reach this are only the allow-listed public ones (media-guard.js):
 * logos, login and site artwork, avatars, signature cards. They are small, they
 * are cached by the browser and the service worker, and avatars are capped at
 * 1 MB on upload. Keeping image bytes off Node was the reason for the redirect,
 * and it is not worth a broken picture on the one screen a tenant always sees.
 * The derivatives (`.thumb.avif` and friends) were already sent this way.
 *
 * The bucket stays fully private: nothing here needs public-read, and the
 * allow-list is still the only way in.
 */
"use strict";

const path = require("path");

/** Content types for what the public segments hold. Anything else is bytes. */
const MEDIA_TYPES = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
};

/**
 * Browser and service-worker cache lifetime, the same hour the local driver's
 * `express.static` mount gives. Not `immutable`: a tenant can re-upload a logo
 * to the same key, and the service worker's StaleWhileRevalidate needs a
 * response it is allowed to refresh.
 */
const MEDIA_MAX_AGE_SECONDS = 3600;

/** Storage key for a `/media`-relative request path, or null if malformed. */
function keyFromMediaPath(urlPath) {
  try {
    return decodeURIComponent(String(urlPath || "")).replace(/^\/+/, "");
  } catch {
    /* @silent:validation — malformed percent-encoding is a 404, as in media-guard. */
    return null;
  }
}

/**
 * Express handler that reads a public key from storage and sends it.
 *
 * Call only AFTER `isPublicMediaPath` has passed: this does not re-check the
 * allow-list, it is the delivery half of the route, not the gate.
 *
 * @param {{ get: (key: string) => Promise<Buffer> }} storage
 * @param {{ warn: Function }} [logger]
 */
function sendStoredMedia(storage, logger) {
  return async function serveStoredMedia(req, res) {
    const key = keyFromMediaPath(req.path);
    const notFound = () =>
      res.status(404).json({ error: { code: "NOT_FOUND", message: "Not found" } });
    if (!key) return notFound();

    let buffer = null;
    try {
      buffer = await storage.get(key);
    } catch (err) {
      // A missing object is the common case (a stale link): a quiet 404.
      const missing =
        err && (err.name === "NoSuchKey" || err.Code === "NoSuchKey" || err.code === "ENOENT" ||
          (err.$metadata && err.$metadata.httpStatusCode === 404));
      if (missing) return notFound();
      // Anything else is the bucket failing, which was served as that same 404
      // and so never seen (audit 08/12). Counted toward pausing storage (one
      // fault, one alert to the owner) and answered with the calm
      // SERVICE_PAUSED. A bucket fault is the same for every key, so this tells
      // a probe nothing about which keys exist.
      if (logger) logger.warn({ err, key }, "media read failed");
      const health = require("../../services/platform/service-health.service");
      health.failure("storage", err, { what: "media-read" });
      res.set("Retry-After", String(health.RETRY_AFTER_S));
      return res.status(424).json({
        error: {
          code: "SERVICE_PAUSED",
          message: health.PAUSED_MESSAGE,
          details: { service: "storage", retryable: true, retry_after_s: health.RETRY_AFTER_S },
        },
      });
    }
    if (!buffer || !buffer.length) return notFound();

    res.set("Cache-Control", `public, max-age=${MEDIA_MAX_AGE_SECONDS}`);
    res.set("X-Content-Type-Options", "nosniff");
    res.type(MEDIA_TYPES[path.extname(key).toLowerCase()] || "application/octet-stream");
    // res.send on a Buffer sets an ETag and answers a matching
    // If-None-Match with 304, so a revalidation costs headers only.
    return res.send(buffer);
  };
}

module.exports = { sendStoredMedia, keyFromMediaPath, MEDIA_TYPES, MEDIA_MAX_AGE_SECONDS };
