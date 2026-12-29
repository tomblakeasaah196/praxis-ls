/**
 * Per-tenant PWA surface. Subdomain-per-tenant means every workspace is its own
 * origin, so the web-app manifest and its icons can be resolved from the Host
 * and built live from that tenant's own configuration:
 *   GET /manifest.webmanifest        identity, display mode, colours
 *   GET /icons/app-icon-<size>.png   the tenant's app icon, transformed
 *   GET /icons/app-icon-maskable-512.png  maskable variant (safe-zone padded)
 *
 * WHERE THE VALUES COME FROM. `setting` section='pwa' (the App & PWA editor),
 * falling back to section='appearance' (the brand) for anything unset — one
 * resolver, `brandingService.effectivePwa`, shared with the client so the PNG a
 * device masks and the preview the tenant approved cannot disagree.
 *
 * TENANT ISOLATION. Nothing here takes a tenant id from the request body or
 * query: `hostTenantResolver` derives it from the Host header alone, and the
 * read runs inside `withTenantConnection` (that tenant's schema). Icon bytes are
 * loaded by a storage key that the tenant's own `tenant_<slug>/` namespace
 * produced, and the in-process icon cache is keyed by slug, so one tenant's
 * icon can be neither read nor served under another's origin.
 *
 * READS `live`, ALWAYS. A device fetching a manifest sends no environment
 * header, and an installed app's identity is not a thing anyone should be able
 * to change from a sandbox experiment.
 *
 * All three routes are PUBLIC. An unknown/platform host, an unconfigured
 * tenant, or an unreadable icon fall back to generic Praxis defaults so "Add to
 * home screen" always works. Icons are cached in-process (rendered PNG, keyed
 * by the full transform) and via Cache-Control.
 *
 * A TENANT WHOSE SETTINGS CANNOT BE READ NEVER GETS THE GENERIC IDENTITY
 * (incident 2026-12-07). When SmartLS's database connections were all held,
 * the manifest fell back to the slug ("smartls") and an orange "S" monogram.
 * Chrome compares an installed app's manifest on every launch, saw a new name
 * and icon, and asked the CEO to "Review logo and name updates", offering to
 * replace the SMART LS icon with the fallback. A transient failure now serves
 * the LAST GOOD identity this process read for that tenant, and with none (the
 * first request after a restart) answers 503, which a browser treats as "no
 * update" and keeps the installed name and icon.
 */
"use strict";

const express = require("express");
const crypto = require("crypto");
const sharp = require("sharp");
const { config } = require("../config/env");
const { hostTenantResolver } = require("../middleware/host-tenent-resolver");
const { asyncHandler } = require("../utils/errors");
const registry = require("../services/tenant/registry.service");
const storage = require("../services/storage.service");
const brandingService = require("../modules/branding/branding.service");
const { readOrganisationLanguage } = require("../shared/notifications/mail/language");
const { SYSTEM } = require("../shared/db/viewer");

const DEFAULTS = { name: "Praxis LS", primary: "#F5821F" };

/**
 * The last settings read for each tenant, so a failed read serves what the
 * tenant really looks like rather than a stranger's defaults. Raw settings, not
 * the resolved config, so the theme a page asks for still applies. Bounded and
 * keyed by slug: one tenant's identity is never served under another's origin.
 */
const LAST_GOOD = new Map();
const LAST_GOOD_MAX = 256;
function rememberGood(slug, value) {
  LAST_GOOD.delete(slug);
  if (LAST_GOOD.size >= LAST_GOOD_MAX) LAST_GOOD.delete(LAST_GOOD.keys().next().value);
  LAST_GOOD.set(slug, value);
}

/** A tenant's settings could not be read and nothing good is remembered. */
class BrandingUnavailable extends Error {
  constructor(cause) {
    super("This workspace's app settings could not be read just now");
    this.name = "BrandingUnavailable";
    this.cause = cause;
  }
}

/**
 * Answer 503 so the browser keeps the installed app's identity. no-store, so
 * neither the service worker nor a CDN holds on to the failure.
 */
function sendUnavailable(res) {
  res.set("Cache-Control", "no-store");
  res.set("Retry-After", "30");
  res.status(503).type("text/plain").send("Temporarily unavailable");
}

// Small bounded in-process cache for rendered icons (keyed by tenant + variant +
// the whole transform, so a slider move invalidates it).
const ICON_CACHE = new Map();
const ICON_CACHE_MAX = 64;
function iconCacheGet(key) {
  return ICON_CACHE.get(key) || null;
}
function iconCacheSet(key, buf) {
  if (ICON_CACHE.size >= ICON_CACHE_MAX) ICON_CACHE.delete(ICON_CACHE.keys().next().value);
  ICON_CACHE.set(key, buf);
}
/** Exported for tests — the cache is process-global and would otherwise leak
 *  one case's render into the next. */
function clearIconCache() {
  ICON_CACHE.clear();
  LAST_GOOD.clear();
}

/**
 * Resolve the tenant's effective PWA config, never throwing. Both settings
 * sections are read on ONE connection: the manifest is on the critical path of
 * every install and every cold start.
 */
/**
 * A `?theme=` hint from the page, or null.
 *
 * WHY A QUERY PARAMETER AND NOT THE TENANT'S SETTING. `brand_theme` is one
 * value for the whole workspace, while light/dark is a PER-USER choice the
 * client keeps in localStorage — so resolving the manifest against the brand
 * theme hands a light `theme_color` to every dark-mode user in a light-default
 * workspace. That colour is what the browser paints the installed window's
 * frame with (the rounded corners, and the band behind the caption buttons) on
 * every load, before the page's own `<meta name="theme-color">` gets a say, so
 * the wrong value there is a white frame around a dark app. index.html puts
 * the live theme in the manifest URL; anything other than the two known values
 * is ignored and the tenant's default stands.
 */
function themeHint(req) {
  const t = req.query && req.query.theme;
  return t === "dark" || t === "light" ? t : null;
}

async function resolvePwaConfig(req, themeOverride) {
  const slug = (req.tenant && req.tenant.slug) || "platform";
  // The hint wins over the tenant default, and feeds BOTH the title bar and the
  // launch `background_color` (effectivePwa derives that from `theme` too) —
  // they are the two colours a window shows before the app has painted.
  const themeOf = (brandTheme) => themeOverride || (brandTheme === "dark" ? "dark" : "light");
  const fallback = () => {
    const theme = themeOf(null);
    return {
      slug,
      brandTheme: theme,
      ...brandingService.effectivePwa(null, {
        name: req.tenant ? slug : DEFAULTS.name,
        primary: DEFAULTS.primary,
        theme,
      }),
    };
  };
  if (!req.tenant) return fallback();
  let settings;
  try {
    settings = await registry.withTenantConnection(req.tenant, "live", async (c) => ({
      brand: await brandingService.getBranding(c),
      pwa: await brandingService.getPwa(c),
      language: await readOrganisationLanguage(c),
    }), { viewer: SYSTEM });
    rememberGood(slug, settings);
  } catch (err) {
    // Never the generic identity for a real tenant: the last good one, or a
    // refusal the browser reads as "nothing changed" (see the header).
    settings = LAST_GOOD.get(slug);
    if (!settings) throw new BrandingUnavailable(err);
  }
  const { brand, pwa, language } = settings;
  // `brandTheme` rides along so the manifest can resolve the title bar for
  // the theme the page asked for — or the tenant's default when it did not.
  const theme = themeOf(brand.theme);
  return {
    slug,
    brandTheme: theme,
    ...brandingService.effectivePwa(pwa, { ...brand, name: brand.name || slug, theme, language }),
  };
}

/** resolvePwaConfig for a route: null (and a 503 sent) when it is unavailable. */
async function configOr503(req, res, themeOverride) {
  try {
    return await resolvePwaConfig(req, themeOverride);
  } catch (err) {
    if (err instanceof BrandingUnavailable) {
      sendUnavailable(res);
      return null;
    }
    throw err;
  }
}

/** Load the icon bytes from storage, or null (any failure → monogram). */
async function loadIcon(iconUrl) {
  if (!iconUrl || typeof iconUrl !== "string") return null;
  const key = iconUrl.replace(/^https?:\/\/[^/]+/, "").replace(/^\/media\//, "").replace(/^\//, "");
  if (!key) return null;
  try {
    return await storage.get(key);
  } catch {
    return null;
  }
}

function monogramLetter(cfg) {
  const src = String(cfg.shortName || cfg.name || "P").trim();
  const ch = src.charAt(0).toUpperCase();
  return /[A-Z0-9]/.test(ch) ? ch : "P";
}

const isTransparent = (c) => !c || String(c).toLowerCase() === "transparent";

/**
 * Clip a scaled icon to the part of it that actually lands on the canvas.
 *
 * Zoom goes to 200% and the offsets to ±50%, so the artwork routinely extends
 * past the edge — which is a legitimate design (a mark bled to the corners),
 * but sharp refuses to composite an input larger than its canvas or positioned
 * outside it. Cropping to the intersection makes the overflow render the way the
 * editor previews it (clipped) instead of failing the request.
 *
 * @returns a sharp composite entry, or null when nothing is left on canvas.
 */
async function clipToCanvas(buf, scaled, left, top, px) {
  const cropLeft = Math.max(0, -left);
  const cropTop = Math.max(0, -top);
  const width = Math.min(scaled - cropLeft, px - Math.max(0, left));
  const height = Math.min(scaled - cropTop, px - Math.max(0, top));
  if (width <= 0 || height <= 0) return null; // pushed entirely off the canvas

  let input = buf;
  if (cropLeft || cropTop || width !== scaled || height !== scaled) {
    input = await sharp(buf).extract({ left: cropLeft, top: cropTop, width, height }).png().toBuffer();
  }
  return { input, left: Math.max(0, left), top: Math.max(0, top) };
}

/**
 * Render a size×size PNG app icon from the tenant's source image, applying the
 * editor's transform — or a brand-coloured monogram when there is no image.
 *
 * `maskable` switches to the variant the OS is allowed to crop: the tenant's
 * safe-zone padding (default 20%), an opaque background edge to edge, and no
 * corner rounding — the launcher supplies the shape.
 */
async function renderIcon({ size, maskable, cfg, logoBuf }) {
  const px = Math.min(1024, Math.max(48, Number(size) || 192));
  const bg = maskable ? cfg.maskableBackground : cfg.iconBackground;
  const padPct = maskable ? cfg.maskablePadding : cfg.iconPadding;
  const radiusPct = maskable ? 0 : cfg.iconRadius;

  // Background plate. Transparent is only honoured for the plain icon; a
  // transparent maskable would show the launcher wallpaper through the crop.
  const transparent = isTransparent(bg) && !maskable;
  const plate = transparent
    ? sharp({ create: { width: px, height: px, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
    : sharp(
        Buffer.from(
          `<svg xmlns="http://www.w3.org/2000/svg" width="${px}" height="${px}">` +
            `<rect width="${px}" height="${px}" rx="${Math.round((px * radiusPct) / 100)}" ` +
            `ry="${Math.round((px * radiusPct) / 100)}" fill="${bg}"/></svg>`,
        ),
      );

  if (logoBuf) {
    const pad = Math.round((px * padPct) / 100);
    const box = Math.max(1, px - pad * 2);
    const scaled = Math.max(1, Math.round((box * cfg.iconZoom) / 100));
    const resized = await sharp(logoBuf)
      .resize(scaled, scaled, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } })
      .png()
      .toBuffer();

    const left = Math.round((px - scaled) / 2 + (px * cfg.iconOffsetX) / 100);
    const top = Math.round((px - scaled) / 2 + (px * cfg.iconOffsetY) / 100);
    const entry = await clipToCanvas(resized, scaled, left, top, px);
    return plate
      .composite(entry ? [entry] : [])
      .png()
      .toBuffer();
  }

  // No icon and no logo — a monogram on the brand colour. Still the tenant's
  // identity, and still installable, which a missing icon would not be.
  const letter = monogramLetter(cfg);
  const svg = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${px}" height="${px}" viewBox="0 0 ${px} ${px}">` +
      `<rect width="${px}" height="${px}" rx="${Math.round((px * radiusPct) / 100)}" ` +
      `ry="${Math.round((px * radiusPct) / 100)}" fill="${cfg.themeColor}"/>` +
      // Library face over a generic keyword — "Arial" was named here and is not
      // one of ours. This is rasterised by sharp/librsvg against the fonts
      // installed in the container, so a single monogram letter is all it is
      // asked to do and the generic fallback is an acceptable outcome.
      `<text x="50%" y="50%" font-family="Montserrat, sans-serif" font-size="${Math.round(px * 0.5)}" ` +
      `font-weight="700" fill="#ffffff" text-anchor="middle" dominant-baseline="central">${letter}</text>` +
      `</svg>`,
  );
  return sharp(svg).png().toBuffer();
}

/**
 * A short fingerprint of everything that changes the rendered bytes.
 *
 * THIS IS WHAT MAKES A NEW ICON REACH A DEVICE. The icon paths are fixed
 * (`/icons/app-icon-192.png`), so without a version in the URL a changed icon is
 * invisible to every cache between here and the launcher: the bytes at that URL
 * changed, but nothing had any reason to ask again. The manifest carries this as
 * `?v=`, so saving a new icon changes the manifest (short TTL), which yields URLs
 * nothing has ever seen, which are fetched immediately — and lets the icons
 * themselves be cached hard, because now they really are immutable.
 *
 * It does NOT fix an already-installed desktop app: Chrome and Edge write the
 * icon into the OS shortcut at install time and do not revisit it, so an
 * existing desktop installation needs reinstalling once. Android regenerates its
 * icon from the manifest, so it picks this up on its own.
 */
function iconVersion(cfg) {
  const transform = [
    cfg.iconUrl,
    cfg.iconBackground,
    cfg.iconPadding,
    cfg.iconZoom,
    cfg.iconOffsetX,
    cfg.iconOffsetY,
    cfg.iconRadius,
    cfg.maskableBackground,
    cfg.maskablePadding,
    cfg.themeColor,
    cfg.shortName,
  ].join("|");
  return crypto.createHash("sha1").update(transform).digest("hex").slice(0, 12);
}

function iconCacheKey(cfg, size, maskable) {
  return `${cfg.slug}:${size}:${maskable ? "m" : "a"}:${iconVersion(cfg)}`;
}

async function iconHandler(req, res, size, maskable) {
  const cfg = await configOr503(req, res);
  if (!cfg) return;
  const key = iconCacheKey(cfg, size, maskable);
  let png = iconCacheGet(key);
  if (!png) {
    const logoBuf = await loadIcon(cfg.iconUrl);
    png = await renderIcon({ size, maskable, cfg, logoBuf });
    iconCacheSet(key, png);
  }
  res.type("image/png");
  // Cached hard, because the manifest addresses these with a `?v=` fingerprint
  // (iconVersion) — a design change produces a URL nothing has seen rather than
  // a stale hit on this one. A request WITHOUT a version is someone (or some
  // cache) holding an old link, so it gets a short TTL instead.
  res.set("Cache-Control", req.query.v ? "public, max-age=31536000, immutable" : "public, max-age=300");
  res.send(png);
}

const router = express.Router();

/**
 * NOT ON THE ADMIN HOST. The platform console (admin.praxisls.com) is its own
 * installable app with its own static manifest and the Praxis LS icons
 * (platform-console/vite.config.ts). This router is mounted before the console
 * in server.js, so without this guard it answered the console's
 * /manifest.webmanifest with the generic platform fallback: name "Praxis LS"
 * and an orange "P" monogram, which is what the owner's installed admin app
 * showed on 3 Dec 2026. `next("router")` leaves the whole router, so the
 * console's own files answer instead.
 */
router.use((req, _res, next) => {
  const consoleHost = String(config.PLATFORM_CONSOLE_HOST || "").toLowerCase();
  if (consoleHost && String(req.hostname || "").toLowerCase() === consoleHost) return next("router");
  return next();
});

router.get(
  "/manifest.webmanifest",
  hostTenantResolver,
  asyncHandler(async (req, res) => {
    const cfg = await configOr503(req, res, themeHint(req));
    if (!cfg) return;
    const v = iconVersion(cfg);
    const titlebar = brandingService.resolveTitlebar(cfg, cfg.brandTheme);
    const manifest = {
      // `id` is what the browser uses to decide whether this is the SAME app it
      // already installed. It must stay "/" through every design change —
      // versioning it would make every save look like a brand-new app and
      // orphan the installed one.
      id: "/",
      name: cfg.name,
      short_name: cfg.shortName,
      description: cfg.description,
      start_url: "/",
      scope: "/",
      /**
       * LINKS FROM OUTSIDE OPEN IN THE BROWSER, NOT HERE. Scope "/" covers the
       * whole workspace host, which also serves pages for people who are not
       * staff: the client portal (/portal — set-password and reset emails), the
       * public site, e-signature (/sign) and verification (/v). With link
       * capturing, a click in a mail client lands those in the staff app's
       * window. A scope is a path prefix and cannot exclude them, so this asks
       * the browser not to capture at all: "not-preferred" makes Chromium's
       * desktop link capturing default OFF for this app (a user can still turn
       * it on per app). Browsers that do not know the member ignore it.
       *
       * It does not reach Android, whose WebAPK intent filter is generated from
       * the scope alone. That case is handled by the portal email preferring
       * the tenant's public host (a different origin — registry.
       * publicSurfaceOrigin) and by the "Open in your browser" bar outsider
       * pages show when they find themselves inside an installed window.
       */
      handle_links: "not-preferred",
      display: cfg.display,
      /**
       * WINDOW CONTROLS OVERLAY. Asks the OS to stop drawing a title bar and
       * hand that strip to the page, which is what lets the app carry its own
       * brand row, search and environment toggle up there instead of wasting a
       * band of chrome on a duplicate of the window title.
       *
       * `display_override` is a PREFERENCE LIST, and `display` below stays as
       * the floor: a browser that does not implement WCO (every mobile one, and
       * desktop Safari) falls straight through to standalone and loses nothing.
       * That is also why the CSS uses `env(titlebar-area-*)` with fallbacks
       * rather than assuming the strip exists.
       *
       * Only meaningful for a windowed display mode — a fullscreen or in-browser
       * app has no window controls to overlay, so we do not claim otherwise.
       */
      display_override:
        cfg.display === "standalone" || cfg.display === "minimal-ui"
          ? ["window-controls-overlay", cfg.display]
          : [cfg.display],
      orientation: cfg.orientation,
      /**
       * With WCO on, this paints ONLY the strip behind the minimise/maximise/
       * close buttons — the one part of the bar the page may not draw in. So it
       * has to be the title bar's own base colour, not the brand accent: set it
       * to the accent (as it was) and an installed window gets a loud coloured
       * band with the app's real bar butted against it, which is precisely the
       * bolted-on seam this is meant to remove.
       *
       * Resolved against the theme in `?theme=` — the live, per-user one, which
       * index.html puts in the manifest URL before first paint (see themeHint).
       * Without the hint it falls back to the tenant's default, which is the
       * best guess available and is what an unhinted install or a crawler gets.
       *
       * This value MATTERS BEYOND THE FIRST FRAME: the browser paints the
       * window frame from it on every load and only lets the page's meta tag
       * override it on a change made after the document has loaded. Ship the
       * wrong one and a dark-mode user sees a white frame until something
       * post-load corrects it (lib/pwa-config.ts, pokeWindowFrame).
       */
      theme_color: titlebar.base,
      background_color: cfg.backgroundColor,
      icons: [
        { src: `/icons/app-icon-192.png?v=${v}`, sizes: "192x192", type: "image/png", purpose: "any" },
        { src: `/icons/app-icon-512.png?v=${v}`, sizes: "512x512", type: "image/png", purpose: "any" },
        { src: `/icons/app-icon-maskable-512.png?v=${v}`, sizes: "512x512", type: "image/png", purpose: "maskable" },
      ],
    };
    res.type("application/manifest+json");
    res.set("Cache-Control", "public, max-age=300");
    res.send(JSON.stringify(manifest));
  }),
);

/**
 * The CLIENT PORTAL's manifest (client portal redesign PR 2).
 *
 * A second app on the same origin, and deliberately a separate one: its own
 * `id` and a scope of `/portal/`, so a client who installs the portal gets an
 * app that opens on their shipments — never the staff workspace — and staff
 * who installed the workspace are not offered it again. Browsers keep apps
 * apart by `id`, and a nested scope is allowed beside the workspace's `/`.
 *
 * `/portal/` with the slash, in all three places: a scope is a string prefix,
 * so `/portal` without it would not contain its own pages, and the service
 * worker (public-web/public/portal/sw.js) is registered at the same scope.
 *
 * The tenant's name and icon — the same Host-resolved icons as the workspace,
 * because it is the same brand — and the portal's own light ground: the portal
 * is light unless the client chose dark, whatever the workspace default is.
 * `?theme=` and `?lang=` are hints the portal puts in the URL; anything else is
 * ignored.
 */
router.get(
  "/portal/manifest.webmanifest",
  hostTenantResolver,
  asyncHandler(async (req, res) => {
    const theme = themeHint(req) || "light";
    const cfg = await configOr503(req, res, theme);
    if (!cfg) return;
    const v = iconVersion(cfg);
    const fr = req.query && req.query.lang === "fr";
    const dark = theme === "dark";
    const manifest = {
      id: "/portal/",
      name: cfg.name,
      short_name: cfg.shortName,
      description: fr
        ? `Vos expéditions, documents et factures avec ${cfg.name}.`
        : `Your shipments, documents and invoices with ${cfg.name}.`,
      lang: fr ? "fr" : "en",
      start_url: "/portal/",
      scope: "/portal/",
      display: "standalone",
      // An open portal window is reused when a notification or a link opens it.
      launch_handler: { client_mode: "navigate-existing" },
      theme_color: dark ? "#0b0d11" : "#ffffff",
      background_color: dark ? "#0b0d11" : "#f6f7f9",
      icons: [
        { src: `/icons/app-icon-192.png?v=${v}`, sizes: "192x192", type: "image/png", purpose: "any" },
        { src: `/icons/app-icon-512.png?v=${v}`, sizes: "512x512", type: "image/png", purpose: "any" },
        { src: `/icons/app-icon-maskable-512.png?v=${v}`, sizes: "512x512", type: "image/png", purpose: "maskable" },
      ],
    };
    res.type("application/manifest+json");
    res.set("Cache-Control", "public, max-age=300");
    res.send(JSON.stringify(manifest));
  }),
);

router.get(
  "/icons/app-icon-maskable-:size(\\d+).png",
  hostTenantResolver,
  asyncHandler((req, res) => iconHandler(req, res, Number(req.params.size), true)),
);
router.get(
  "/icons/app-icon-:size(\\d+).png",
  hostTenantResolver,
  asyncHandler((req, res) => iconHandler(req, res, Number(req.params.size), false)),
);

/**
 * "Share the app" (tenant review of 29 Sep 2026, item 1.9): a QR of THIS
 * workspace's own address, for a colleague standing beside you to scan and
 * install from. It encodes nothing but the host the request came in on — the
 * same address anyone already typed to reach this endpoint — so it is public
 * like the manifest and the icons. Server-side because the staff app ships no
 * QR library, and the one the signature seal uses is here.
 */
router.get(
  "/install-qr.svg",
  hostTenantResolver,
  asyncHandler(async (req, res) => {
    const QRCode = require("qrcode");
    const target = `${req.protocol}://${req.get("host")}/`;
    const svg = await QRCode.toString(target, { type: "svg", errorCorrectionLevel: "M", margin: 4, width: 256 });
    res.type("image/svg+xml");
    res.set("Cache-Control", "public, max-age=3600");
    // Nothing in it may run: an SVG is a document, and this one is only a picture.
    res.set("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'");
    res.set("X-Content-Type-Options", "nosniff");
    res.send(svg);
  }),
);

module.exports = { router, resolvePwaConfig, renderIcon, clearIconCache, iconVersion, BrandingUnavailable };
