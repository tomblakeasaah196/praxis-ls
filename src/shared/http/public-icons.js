"use strict";

/**
 * The tenant's icon, at the addresses a search engine looks for it.
 *
 * Google and Bing print a site's icon beside every result, and they find it in
 * the HOME PAGE'S HTML: a `<link rel="icon">` in the head, or failing that
 * `/favicon.ico`. smartlsgroup.com had neither on 2 Dec 2026. The icon was set
 * only by script (`public-web/src/app/branding.tsx`), which the favicon fetchers
 * do not wait for, and `/favicon.ico` answered the not-found page, so the result
 * carried a grey globe while the competitor beside it carried a logo.
 *
 * Google's rule is also stricter than a browser's: a square whose side is a
 * multiple of 48 px (or an SVG), at a stable address. The tenant's configured
 * favicon is a 500 x 500 PNG at a hashed `/media` address, which is neither. So
 * this derives the icons from it, at fixed addresses, and `public-head.js` links
 * them from every page's head.
 *
 * ── WHERE THE PICTURE COMES FROM ───────────────────────────────────────────
 *
 * The branding favicon (`favicon_url`); a tenant who never set one gets its
 * logo. The bytes are read through the share card's lookup
 * (`public-card.imageBytes`), which is fail-closed: only this tenant's own
 * public media, so a favicon pointed at another tenant's file, or at another
 * site, draws nothing.
 *
 * ── WHITE LABEL: NOTHING HERE HAS A DEFAULT ────────────────────────────────
 *
 * A host with no tenant, a tenant with neither picture, or a picture that will
 * not decode answers NOTHING: the request falls through to whatever answered
 * it before (the not-found page on a tenant's domain, the workspace shell on
 * the platform's own hosts). The Praxis monogram `routes/pwa.js` draws for an
 * unconfigured install is never a fallback here: a tenant's domain showing the
 * vendor's mark in a search result is worse than a globe.
 *
 * ── CACHING ────────────────────────────────────────────────────────────────
 *
 * Two layers. Which picture a host uses is remembered in `public-head`'s memo
 * (five minutes, the heads' own lifetime, dropped by `invalidateHost`), so the
 * head and the icon change together. The drawn icons are remembered by the
 * picture's address, which carries the upload's random suffix: a new upload is
 * a new address and is drawn afresh, an unchanged one is never drawn twice.
 */

const crypto = require("crypto");
const sharp = require("sharp");
const registry = require("../../services/tenant/registry.service");
const pipeline = require("../../services/icon-pipeline.service");
const { logger } = require("../../config/logger");

const PNG = "image/png";

/**
 * Each address, and what is drawn there. The PNG sides are multiples of 48,
 * which is Google's rule; 180 is Apple's, for the home screen, not a search
 * result. `-precomposed` is the name older iOS asks for before the plain one.
 */
const FILES = {
  "/favicon.ico": { type: "image/x-icon" },
  "/favicon-48x48.png": { type: PNG, size: 48 },
  "/favicon-96x96.png": { type: PNG, size: 96 },
  "/favicon-192x192.png": { type: PNG, size: 192 },
  "/apple-touch-icon.png": { type: PNG, size: 180, touch: true },
  "/apple-touch-icon-precomposed.png": { type: PNG, size: 180, touch: true },
};
const PATHS = Object.keys(FILES);

/** Inside the ICO: what a browser tab, a taskbar and Bing ask for. */
const ICO_SIZES = [16, 32, 48];

/**
 * The tags `public-head.js` prints. Root-relative: on a workspace host the
 * site lives under `/public` but these addresses are the host's own, which is
 * where a crawler looks for `/favicon.ico` whatever the page links.
 */
const LINKS = [
  '<link rel="icon" href="/favicon.ico" sizes="48x48" />',
  '<link rel="icon" type="image/png" sizes="192x192" href="/favicon-192x192.png" />',
  '<link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png" />',
];

/**
 * The home screen fills a transparent pixel with black, so the touch icon is
 * padded and laid on white, the ground every tenant's site ships with. (The
 * icon pipeline's own touch icon sits on the Praxis dark, which is ours.)
 */
const TOUCH_GROUND = "#ffffff";
const TOUCH_PADDING = 0.12;

const MAX_DRAWN = 64;
const drawn = new Map();

/** The addresses to try, in order: the favicon, then the logo. */
function sourcesOf(branding) {
  const out = [];
  for (const v of [branding && branding.faviconUrl, branding && branding.logoUrl]) {
    const url = typeof v === "string" ? v.trim() : "";
    if (url && !out.includes(url)) out.push(url);
  }
  return out;
}

/**
 * An SVG is rasterised at a density that gives a 512 px master first: read at
 * the default 72 dpi, a `viewBox="0 0 24 24"` mark becomes 24 px and every
 * icon above that is an enlargement.
 */
async function masterOf(bytes) {
  const meta = await sharp(bytes).metadata();
  if (meta.format !== "svg") return bytes;
  const longest = Math.max(meta.width || 0, meta.height || 0) || 512;
  const density = Math.min(2400, Math.max(72, Math.ceil((72 * 512) / longest)));
  return sharp(bytes, { density }).png().toBuffer();
}

const etagOf = (body) => '"icon-' + crypto.createHash("sha1").update(body).digest("hex").slice(0, 16) + '"';

/** Every file in FILES, drawn from one picture, or null when it will not decode. */
async function draw(bytes) {
  const master = await masterOf(bytes);
  const square = (size, pad = 0) => pipeline.squareTransparent(master, size, pad).toBuffer();
  const sides = new Set(ICO_SIZES);
  for (const p of PATHS) if (FILES[p].size && !FILES[p].touch) sides.add(FILES[p].size);
  const pngs = new Map(await Promise.all([...sides].map(async (s) => [s, await square(s)])));
  const touch = await sharp(await square(180, TOUCH_PADDING))
    .flatten({ background: TOUCH_GROUND })
    .png()
    .toBuffer();
  const ico = pipeline.encodeIco(ICO_SIZES.map((size) => ({ size, data: pngs.get(size) })));

  const set = {};
  for (const p of PATHS) {
    const f = FILES[p];
    const body = p === "/favicon.ico" ? ico : f.touch ? touch : pngs.get(f.size);
    set[p] = { body, type: f.type, etag: etagOf(body) };
  }
  return set;
}

function remember(key, set) {
  if (drawn.size >= MAX_DRAWN) drawn.delete(drawn.keys().next().value);
  drawn.set(key, set);
}

/**
 * The icon set for a host, uncached: which picture, its bytes, the drawing.
 * Null whenever there is nothing of the tenant's own to draw.
 */
async function locate(host) {
  const meta = await registry.resolveByHost(host);
  if (!meta || meta.status !== "LIVE" || !meta.slug) return null;
  const slug = meta.slug;
  const head = require("./public-head");
  const card = require("./public-card");

  const branding = await head.withTenant(host, (client) =>
    require("../../modules/branding/branding.service").getBranding(client));
  for (const url of sourcesOf(branding)) {
    const key = slug + " " + url;
    if (drawn.has(key)) return drawn.get(key);
    const bytes = await head.withTenant(host, (client) => card.imageBytes(client, url, slug)).catch((err) => {
      logger.warn({ err, host, url }, "site icon source unreadable - trying the next");
      return null;
    });
    if (!bytes || !bytes.length) continue;
    try {
      const set = await draw(bytes);
      remember(key, set);
      return set;
    } catch (err) {
      logger.warn({ err, host, url }, "site icon source will not decode - trying the next");
    }
  }
  return null;
}

/**
 * The host's icon set, or null. Memoised with the heads, under a key that
 * `invalidateHost` drops with them. A failure is remembered as null for the
 * same five minutes, so a broken picture costs one attempt, not one per hit.
 */
function forHost(host) {
  const h = String(host || "").toLowerCase().split(":")[0];
  if (!h) return Promise.resolve(null);
  return require("./public-head").memo(h + " icons", () =>
    locate(h).catch((err) => {
      logger.warn({ err, host: h }, "site icon lookup failed - none this time");
      return null;
    }));
}

/** One file of the host's set: `{ body, type, etag }`, or null. */
async function fileFor(host, urlPath) {
  if (!Object.prototype.hasOwnProperty.call(FILES, urlPath)) return null;
  const set = await forHost(host);
  return set ? set[urlPath] : null;
}

/** Exported for the tests: the drawings are process-global. */
function clearDrawn() {
  drawn.clear();
}

module.exports = { PATHS, LINKS, ICO_SIZES, forHost, fileFor, sourcesOf, draw, clearDrawn };
