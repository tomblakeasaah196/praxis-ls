/**
 * HTTP entrypoint. Lean Express app serving the platform (company dashboard) API
 * and the subdomain-resolved tenant API.
 */
"use strict";

// MUST be first: makes Express 4 route async rejections to the error handler
// instead of crashing the process. See shared/http/async-safe.js and
// doc/PHASE0_PRODUCTION_AUDIT.md.
require("./shared/http/async-safe");

const express = require("express");
const helmet = require("helmet");
const compression = require("compression");
const cors = require("cors");
const path = require("path");
const fs = require("fs");
const { config } = require("./config/env");
const { logger } = require("./config/logger");
// Before anything that loads @praxis/shared: a worktree that fell through to
// its parent checkout's copy is refused here, by name, instead of failing later
// on an export that is not there (shared/boot/shared-package-check.js).
require("./shared/boot/shared-package-check").checkSharedPackage({
  nodeEnv: config.NODE_ENV,
  logger,
  report: (...a) => require("./shared/observability/error-reporter").report(...a),
});
const { initRedis } = require("./config/redis");
const routes = require("./routes");
const { apiVersionHeaders, CURRENT: API_VERSION } = require("./middleware/api-version");
const { router: pwaRouter } = require("./routes/pwa");
const { requestIdMiddleware } = require("./middleware/request-id");
const { buildAccessLog } = require("./middleware/access-log");
const { report } = require("./shared/observability/error-reporter");
const { router: clientErrorsRouter } = require("./routes/client-errors");
const { router: metricsRouter } = require("./routes/metrics");
const mapTilesRouter = require("./routes/map-tiles");
const { initRateLimitStore, apiLimiter } = require("./shared/http/rate-limit");
const { isPublicMediaPath } = require("./shared/http/media-guard");
const { sendStoredMedia } = require("./shared/http/media-delivery");
const { visitorIp } = require("./shared/http/visitor-ip");
const {
  parseDerivativeKey,
  ensureDerivative,
  profileForKey,
} = require("./services/image-pipeline.service");
const { RAISED: RAISED_BODY_LIMITS, DEFAULT_LIMIT: DEFAULT_BODY_LIMIT } = require("./shared/http/body-limits");
const storage = require("./services/storage.service");
const registry = require("./services/tenant/registry.service");
const publicHead = require("./shared/http/public-head");
const publicWebPaths = require("./shared/http/public-web-paths");
const { resolveHostSurface } = require("./shared/http/host-surface");
const { seoRoutes, INDEXNOW_KEY_PATH, SITE_ICON_PATHS } = require("./shared/http/seo-routes");
const inlineScriptHashes = require("./shared/http/inline-script-hashes");
const { setSpaCacheHeaders, isBuildFile, sendMissingBuildFile } = require("./shared/http/spa-cache");
const { archiveBuildAssets, sendArchivedAsset, KEEP_SITE_MS } = require("./shared/http/asset-archive");

const { errorHandler, notFoundHandler } = require("./middleware/error-handler");

/**
 * CORS origin allowlist. Single-origin is the production model (Express serves
 * the SPA), so cross-origin is mostly the Vite dev host. We reflect any origin
 * on the tenant/platform base domain (*.APP_BASE_DOMAIN + the apex) plus any
 * exact origins in CORS_ORIGINS, and — only in development — localhost on any
 * port. A wildcard cors() on a credentialed multi-tenant auth API was the prior
 * state (see doc/PHASE0_PRODUCTION_AUDIT.md).
 */
/**
 * A rejected origin is a CLIENT error, and has to say so.
 *
 * These were bare `new Error("Not allowed by CORS")` with no status, so the
 * error handler fell through to its 500 branch: the caller got
 * `500 INTERNAL_ERROR`, the line logged at error, and — since OBS-E1 wired the
 * sink in — every one was persisted to platform.error_event and posted to the
 * alert channel.
 *
 * It reached 27 occurrences in a day against `POST /api/graphql`, an endpoint
 * this product does not have. That is a scanner walking the host, i.e. the
 * allowlist WORKING, filed as if the server were broken. Exactly the failure
 * API F-1 fixed for the other eighteen sites: "a brand-new alert channel whose
 * first week is full of 'ticket not found' gets muted, and then it is
 * decoration."
 *
 * 403 with `expose:false` — the handler's 4xx branch logs at warn and does not
 * report, and the origin is not echoed back to whoever probed. The access log
 * still records every one, which is where a spike in blocked origins belongs.
 */
function rejected(message) {
  const err = new Error(message);
  err.status = 403;
  err.code = "ORIGIN_NOT_ALLOWED";
  err.expose = false;
  return err;
}

function buildCorsOptions() {
  const base = config.APP_BASE_DOMAIN.toLowerCase();
  const extra = new Set(
    config.CORS_ORIGINS.split(",").map((s) => s.trim()).filter(Boolean),
  );
  const isDev = config.NODE_ENV !== "production";
  return {
    credentials: true,
    // Paged list endpoints report the true match count in X-Total-Count (see
    // shared/http/paged.js). A custom response header is NOT readable by
    // browser JS cross-origin unless it is advertised here — without this the
    // client reads null and silently falls back to "one page", which is the
    // very bug the header exists to fix.
    //
    // X-Request-Id for the same reason, one surface further out: middleware/
    // request-id.js stamps every response with it, and public-web prints it in
    // the error state so a visitor who reports "the tracking page failed" hands
    // over the one string that finds their request in the logs. A tenant on a
    // custom domain calling the API on another origin would otherwise read null
    // and show an error with nothing to quote.
    exposedHeaders: ["X-Total-Count", "X-Request-Id"],
    origin(origin, cb) {
      if (!origin) return cb(null, true);
      let host;
      try {
        host = new URL(origin).hostname.toLowerCase();
      } catch {
        return cb(rejected("Bad origin"), false);
      }
      const onBaseDomain = host === base || host.endsWith("." + base);
      const devLocalhost = isDev && (host === "localhost" || host === "127.0.0.1");
      if (onBaseDomain || devLocalhost || extra.has(origin)) return cb(null, true);
      // A tenant's own domain is DATA, not configuration.
      //
      // `platform.subdomain.surface = 'public'` is what makes a host serve the
      // marketing site, and it is set in the platform console — no deploy, no
      // restart. This allowlist was reading APP_BASE_DOMAIN and CORS_ORIGINS
      // only, so a domain registered that way resolved, served its shell, and
      // then 403'd every asset: Vite tags the module script and the stylesheet
      // `crossorigin`, so both send an Origin, and both were refused. The page
      // loaded and the app never started — the same failure mode as the
      // /public-assets prefix, one layer up.
      //
      // That is the mistake the mount comment already names: an env var copied
      // where a per-tenant fact belongs. So ask the registry the question the
      // request path asks, and let registration be the whole of registration.
      //
      // Unknown origins are attacker-controlled input reaching a lookup, which
      // is why resolveByHost caches MISSES too (HOST_MISS_TTL_MS) under an LRU
      // bounded by HOST_CACHE_MAX — see the note on that cache. The cheap checks
      // above still answer every first-party request without touching it.
      return registry
        .resolveByHost(host)
        .then((meta) =>
          meta && meta.surface === "public"
            ? cb(null, true)
            : cb(rejected("Not allowed by CORS"), false),
        )
        .catch(() => cb(rejected("Not allowed by CORS"), false));
    },
  };
}

/**
 * The Content-Security-Policy directives this server serves.
 *
 * A pure function, and exported, for the same reason `buildCorsOptions` is:
 * the policy is a security decision with a history of silent failures, and a
 * decision nothing can assert is a decision nobody is checking. Booting the
 * app to read one header would need a database.
 */
function buildCspDirectives(defaults, scriptSrc, callServer = config.SFU_PUBLIC_URL) {
  // The call server for group calls, only when it has an address of its own
  // (SFU_PUBLIC_URL). Through nginx's /sfu/rtc it is 'self', which covers it.
  const calls = callServerOrigins(callServer);
  return {
    ...defaults,
    ...(calls.length ? { "connect-src": ["'self'", ...calls] } : {}),
    /*
     * ALL of these carry `blob:` for one reason: a gated file (chat
     * attachment, vault document) is membership-checked, so its bytes arrive
     * through an authenticated fetch and reach the element as a blob — a
     * plain `src` cannot carry a Bearer token. A consumer whose directive
     * omits `blob:` does not degrade, it is blocked outright, and the element
     * reports that as an ordinary media/load error. See the note above the
     * `app.use(helmet(...))` call.
     */
    "img-src": ["'self'", "data:", "blob:", "https:"],
    "media-src": ["'self'", "blob:"],
    /*
     * `frame-src` — the same defect as `media-src` above, one consumer later.
     * The vault preview dialog renders PDFs and text files in an
     * `<iframe src={objectUrl}>`: the document is membership-gated, so its
     * bytes arrive through an authenticated fetch carrying a Bearer token and
     * reach the element as a `blob:` URL. `frame-src` was never set, CSP fell
     * back to `default-src 'self'`, and every PDF/text preview was blocked
     * outright:
     *
     *     Framing 'blob:https://…' violates the following Content Security
     *     Policy directive: "default-src 'self'". Note that 'frame-src' was
     *     not explicitly set, so 'default-src' is used as a fallback.
     *
     * Images in the same dialog kept working — `img-src` says `blob:` — which
     * is exactly what hid it, again. `'self'` covers the sandboxed srcDoc
     * iframes (document preview, template preview); `blob:` covers the vault
     * viewer. No remote DOCUMENT origin: the only documents this product
     * frames are documents it fetched itself and holds in memory. The one
     * remote entry is Turnstile's check widget, see TURNSTILE_ORIGIN below.
     */
    "frame-src": ["'self'", "blob:", TURNSTILE_ORIGIN],
    "script-src": scriptSrc,
  };
}

/**
 * What the browser opens to reach a call server that has its own address: a
 * WebSocket, and the same host over https (the library asks it why, when a
 * join is refused). Nothing for an empty or unreadable address.
 */
function callServerOrigins(address) {
  try {
    const { protocol, host } = new URL(String(address || "").trim());
    if (protocol !== "wss:" && protocol !== "https:") return [];
    return [`wss://${host}`, `https://${host}`];
  } catch {
    // @silent:parse — no address of its own is the normal case.
    return [];
  }
}

/**
 * Cloudflare Turnstile, the bot check on the public website's forms (SmartLS
 * website v2, PR 2). Its widget is a script from this origin that draws an
 * iframe from the same origin, so both directives name it: the ONE remote
 * origin either directive allows, and only this exact host. It loads only on
 * a page with a protected form, and only for a tenant that has entered keys.
 */
const TURNSTILE_ORIGIN = "https://challenges.cloudflare.com";

/**
 * Cloudflare Web Analytics, on the PUBLIC WEBSITE only (owner decision, 26 Nov
 * 2026: visitor numbers with no cookie and so no consent banner).
 *
 * On a proxied domain Cloudflare injects one external script into the HTML it
 * passes through, and that script posts its beacon to a second origin. With
 * neither allowed, the browser refuses both silently and the dashboard simply
 * reads zero visitors. So the public site's documents name exactly these two
 * origins and nothing wider; the staff app and the console are not measured
 * and their policy does not change.
 */
const CF_INSIGHTS_SCRIPT = "https://static.cloudflareinsights.com";
const CF_INSIGHTS_BEACON = "https://cloudflareinsights.com";

/** The public website's policy: the app-wide one, plus Web Analytics. */
function buildPublicCspDirectives(defaults, scriptSrc) {
  const base = buildCspDirectives(defaults, scriptSrc);
  return {
    ...base,
    "script-src": [...base["script-src"], CF_INSIGHTS_SCRIPT],
    "connect-src": ["'self'", CF_INSIGHTS_BEACON],
  };
}

/**
 * `script-src`: helmet's default, the SPA shells' inline-script hashes, and
 * `'wasm-unsafe-eval'` — WebAssembly compilation only, not `eval` — for the
 * call noise filter's RNNoise module, which the default policy refuses to
 * compile, so the filter always reported "could not load" (calls audit E5).
 */
function buildScriptSrc(defaults, shellHashes) {
  return [...(defaults["script-src"] || ["'self'"]), "'wasm-unsafe-eval'", TURNSTILE_ORIGIN, ...shellHashes];
}

/**
 * Keep this version's built files for the pages that outlive it. In the
 * background: the app answers at once, and a failure costs only the copies,
 * never the boot. Logged, not reported: nothing a person did.
 */
function keepBuildFiles(options) {
  const { archiveDir } = options;
  archiveBuildAssets({ ...options, release: config.BUILD_SHA })
    .then((r) => logger.info({ archiveDir, ...r }, "earlier versions' files kept"))
    .catch((err) => logger.warn({ err, archiveDir }, "could not keep this version's files for later"));
}

function buildApp() {
  const app = express();
  app.disable("x-powered-by");
  // SEC-H5 (2026-08-04): was `true`, i.e. "trust the entire X-Forwarded-For
  // chain". The left of that chain is written by the client, so req.ip — and
  // therefore every IP-keyed rate limiter and every audit row's `ip` — was
  // attacker-controlled. A hop count makes Express take the address the proxy we
  // actually run appended. See TRUST_PROXY_HOPS in config/env.js.
  app.set("trust proxy", config.TRUST_PROXY_HOPS > 0 ? config.TRUST_PROXY_HOPS : false);
  // The visitor behind a proxied Cloudflare record, not the edge address every
  // visitor shares. First, so the access log and every limiter key on it.
  // `CF-Connecting-IP` is believed only from Cloudflare's own ranges.
  app.use(visitorIp);
  /**
   * SEC-M8 — `unsafe-inline` is GONE. The reason for it no longer exists.
   *
   * `script-src` was relaxed to `'self' 'unsafe-inline'` and `script-src-attr`
   * to `'unsafe-inline'` APPLICATION-WIDE, to support one feature: the Control
   * Tower rendered the Lovable mock in an `<iframe srcDoc>` that inherited this
   * page's CSP, with an inline `<script>` bridge and inline `onclick=`
   * handlers. The cost was that the primary XSS mitigation was switched off for
   * every page including login — and because the refresh token lives in web
   * storage (SEC-L3), a single XSS bought thirty days of account access.
   *
   * PHASE 3 / AUDIT F1 DELETED THAT IFRAME. The Control Tower is real React
   * now; the `onclick=` handlers survive only in comments describing what the
   * mock used to do. So the relaxation had already stopped protecting anything
   * and was purely a liability nobody had gone back to remove — which is worth
   * noticing as a pattern: a documented, deliberate exception outlived its
   * reason silently, because nothing ties an exception to the thing that
   * justified it.
   *
   * VERIFIED BEFORE REMOVING, since this fails closed and loudly if wrong:
   *   - `client/index.html` and `platform-console/index.html` carry exactly one
   *     script each, `<script type="module" src="/src/main.tsx">` — external,
   *     satisfied by `'self'`.
   *   - `vite-plugin-pwa` is configured `injectRegister: false`, so the build
   *     injects no inline registration script; the built `dist/index.html` has
   *     one `<script>` tag.
   *   - The two remaining `srcDoc` iframes (document preview, template preview)
   *     use `sandbox=""` and `sandbox="allow-same-origin"`. Neither grants
   *     `allow-scripts`, so scripts cannot run in them at all and they need no
   *     script-src.
   *
   * `img-src` STAYS relaxed: tenant-authored branding (login hero, logos)
   * legitimately points at external https URLs, and `blob:`/`data:` are used by
   * generated previews. That is a real requirement, not a leftover.
   */
  /**
   * public-web ships ONE inline script — the no-flash theme block in its shell,
   * which must write `data-theme` before first paint or a dark-OS visitor gets a
   * frame of light tokens. `'self'` does not cover an inline block, so without
   * this the browser refuses it and the site renders unstyled on the tenant's
   * own domain. The allowance is a HASH OF THE BUILT FILE, not `'unsafe-inline'`
   * and not a literal pasted from a console: the mitigation stays on for every
   * other page, and editing the theme block moves the hash with it instead of
   * failing silently in production. See shared/http/inline-script-hashes.js.
   */
  /**
   * EVERY shell this server serves, not just public-web's.
   *
   * public-web was the only one listed, and `client/` ships its own inline
   * block — the no-flash theme script that sets `.dark`, the titlebar colour
   * and the manifest theme before first paint. Its hash was never in the
   * policy, so the browser refused it on every page of the tenant ERP:
   *
   *     Executing inline script violates … 'script-src 'self' 'sha256-xCIIN…''
   *
   * That hash is public-web's; the one the browser asked for is client's. The
   * cost was invisible in review and obvious in use — a dark-mode operator got
   * a frame of the light theme on every load and refresh, a white titlebar
   * strip, and a light PWA window frame around a dark app. The CSP was working
   * exactly as configured; the configuration only knew about one of the apps.
   *
   * Derived from a list so adding a fourth shell cannot repeat it, and computed
   * from the BUILT file so editing a theme block moves the allowance with it.
   * `hashesForFile` yields [] for a shell that is not built, which is why an
   * API-only deploy still boots.
   */
  const cspDefaults = helmet.contentSecurityPolicy.getDefaultDirectives();
  const SPA_SHELLS = [
    "../client/dist/index.html",
    "../public-web/dist/index.html",
    "../platform-console/dist/index.html",
  ];
  const shellHashes = [
    ...new Set(
      SPA_SHELLS.flatMap((rel) =>
        inlineScriptHashes.hashesForFile(path.resolve(__dirname, rel)),
      ),
    ),
  ];
  const scriptSrc = buildScriptSrc(cspDefaults, shellHashes);
  /**
   * ── `media-src`, AND THE MONTHS IT COST TO NOT HAVE IT ────────────────────
   *
   * A chat attachment is membership-gated, so its bytes arrive through an
   * authenticated `fetch` carrying a Bearer token and are handed to the element
   * as a `blob:` URL — a plain `src` attribute cannot carry a header. That is
   * true of every attachment kind, and `img-src` says `blob:` so IMAGES worked.
   *
   * `media-src` was never set. CSP falls back to `default-src` for a directive
   * it has no value for, `default-src` is `'self'`, and `blob:` is not `'self'`
   * — so the browser blocked EVERY <audio> and <video> in Smart Comms, on every
   * platform, with the whole stack working perfectly:
   *
   *     Loading media from 'blob:https://…' violates the following Content
   *     Security Policy directive: "default-src 'self'". Note that 'media-src'
   *     was not explicitly set, so 'default-src' is used as a fallback.
   *
   * The element reports that refusal as an ordinary media error, which is
   * indistinguishable from a codec it lacks — so "voice notes don't play" was
   * chased through the recorder, the upload, the storage driver, the response
   * headers, the blob technique, the service worker and the browser itself.
   * All of them were fine. A header three hundred lines from any of them was
   * not, and the one directive that was written down — `img-src` — is exactly
   * why images kept working and hid it.
   *
   * `blob:` only. Not `https:` and not `data:`: the only media this product
   * plays is media it fetched itself and holds in memory.
   */
  app.use(
    helmet({
      contentSecurityPolicy: { directives: buildCspDirectives(cspDefaults, scriptSrc) },
    }),
  );
  /**
   * PERF S7. `compression` has been a declared dependency all along and was
   * mounted nowhere, and no proxy-level compression is documented either.
   *
   * Measured on a representative list response: 18,020 -> 2,381 bytes, an 86.8%
   * reduction. It applies to every JSON response AND to the 1,318 KB of static
   * SPA assets served by express.static below.
   *
   * Mounted BEFORE the routes and the static handlers so it sees every
   * response, and before the access log records a status — compression does not
   * change the status, so the ordering is only about coverage.
   *
   * `filter` honours the standard `x-no-compression` opt-out and otherwise
   * defers to the library's own content-type judgement, which already declines
   * to waste CPU on already-compressed bytes (images, PDFs, zips).
   *
   * A note for whoever adds Server-Sent Events later: buffering breaks event
   * streams, and the opt-out header is how such a route excludes itself.
   */
  app.use(
    compression({
      filter: (req, res) => {
        if (req.headers["x-no-compression"]) return false;
        return compression.filter(req, res);
      },
    }),
  );

  app.use(cors(buildCorsOptions()));
  app.use(requestIdMiddleware);
  // A stopping process answers new requests 503 RESTARTING before any of our
  // code runs, so nginx can hand them to the standby (src/shared/http/drain.js).
  app.use(require("./shared/http/drain").drainGate);
  // OBS-L1/L3/T2: the HTTP access log. pino-http was a declared dependency
  // mounted nowhere, so there was no record of who called what, with what
  // status, or how long it took — and no log line anywhere carried a tenant.
  // Mounted after requestIdMiddleware so every line shares that correlation id.
  app.use(buildAccessLog());
  // The platform's own hosts (apex, www, api.*) no longer serve the staff app,
  // which could only fail there with WRONG_HOST (audit 08/12, Q8). /api/* is
  // untouched on every host. See shared/http/platform-host.js.
  app.use(
    require("./shared/http/platform-host").platformHostGate({
      baseDomain: config.APP_BASE_DOMAIN,
      consoleHost: config.PLATFORM_CONSOLE_HOST,
    }),
  );
  /**
   * The `verify` callback stashes the UNTOUCHED bytes before body-parser
   * parses them. Some routes need the raw text rather than the object:
   * provider webhooks verify a signature over the delivered bytes, and a
   * parser that normalises key order or encodings first would change what
   * the signature covers — so the raw form must be captured HERE, where the
   * global parser runs, because a route-level `express.text` behind it never
   * runs: body-parser sets `req._body` once it has parsed, and every
   * downstream body parser bails on that flag. (An audit of a provider webhook
   * found exactly this: every genuine delivery was rejected 401 because the
   * route only ever saw a parsed object.) `req.rawBody` is null for non-JSON
   * bodies.
   */
  /**
   * The routes allowed a bigger body than the global limit below, and why each
   * one needs it, are in `shared/http/body-limits` — it is one list because the
   * same base64-inflation bug remains in three separate features (a CV, a staff
   * file and website pictures). Mail attachments moved to multipart instead;
   * the next JSON route should be a line in that file, not prose here.
   *
   * Mounted BEFORE the global parser, which is not a style choice: body-parser
   * sets `req._body` once it has parsed, and every downstream body parser bails
   * on that flag, so a larger parser registered afterwards never runs at all.
   */
  for (const group of RAISED_BODY_LIMITS) {
    app.use(
      group.path,
      express.json({ limit: group.limit, verify: (req, _res, buf) => { req.rawBody = buf.toString("utf8"); } }),
    );
  }

  app.use(express.json({ limit: DEFAULT_BODY_LIMIT, verify: (req, _res, buf) => { req.rawBody = buf.toString("utf8"); } }));
  app.use(express.urlencoded({ extended: true }));

  // OBS-E2: browser crash reports. Mounted before the tenant router so it needs
  // no Host resolution and no token — the crashes worth catching happen at
  // login, during boot, or after a session expires.
  app.use("/api", clientErrorsRouter);

  // OBS-M1: Prometheus scrape target. Mounted alongside health — no tenant
  // resolution, no token, same reasoning as the probes.
  app.use("/api", metricsRouter);

  // Attendance map tiles: a signed URL instead of a token (an <img> cannot
  // carry one), and before the API limiter, since one map view is dozens of
  // tiles. See routes/map-tiles.js.
  app.use("/api", mapTilesRouter);

  /**
   * API F-18. `/api/v1/...` and `/api/...` serve the SAME router: unversioned
   * is an alias for the current version, not a second contract. See
   * middleware/api-version.js for why there is deliberately one implementation.
   *
   * The version middleware runs on both so every response carries
   * X-API-Version, and the unversioned path additionally carries the
   * deprecation notice and increments a counter — which is what will make
   * retiring it a decision based on traffic rather than on nerve.
   */
  app.use("/api", apiVersionHeaders);

  /**
   * PERF S18 — one global ceiling across the whole API.
   *
   * Mounted HERE, after the health, metrics and client-error routes above and
   * before the tenant router, which is the only placement that works: the
   * probes must never be rate-limited (a limiter that 429s
   * `/api/health/ready` turns a busy minute into a failed deploy and a
   * restarting container), and everything below this line shares the one
   * Postgres, the one Redis and the one host.
   *
   * Keyed per tenant — see the note in shared/http/rate-limit.js for why IP
   * alone is wrong in both directions on a multi-tenant deployment.
   */
  app.use("/api", apiLimiter);

  app.use(`/api/${API_VERSION}`, routes);
  app.use("/api", routes);

  // Per-tenant PWA: dynamic /manifest.webmanifest + /icons/app-icon-*.png, both
  // Host-resolved from branding. Mounted before the SPA catch-all so these exact
  // paths aren't swallowed by index.html fallback. See src/routes/pwa.js.
  app.use(pwaRouter);

  // Stored files are served at /media/<key>, under either storage driver.
  //
  // ALLOW-LISTED (2026-08-01). This used to be a flat static mount over the whole
  // storage root — but that root also holds `tenant_<slug>/vault/…`, so the
  // gated download route (GET /documents/:id/download, requirePermission) could
  // be bypassed by anyone who knew a vault key. Only the public prefixes are
  // served here now; everything else 404s and must go through its module.
  // Public assets stay unauthenticated on purpose: the logo and login background
  // have to render before the user has a token.
  //
  // S3 (2026-08-02): mounted under BOTH drivers now. The allow-list is the same;
  // only the delivery differs — a permitted key's bytes are read from the
  // bucket and sent by the app rather than off disk (a 302 to a presigned URL
  // until 7 Dec 2026, see shared/http/media-delivery.js). So the bucket needs no
  // public-read: the app is the only way in, under either driver, and the rule
  // lives in code instead of a bucket policy that has to be re-applied per
  // environment. Private artefacts continue to go through their module's gated
  // route (`GET /documents/:id/download` streams via storage.get, which was
  // already correct for s3 — the hole was in URL minting, see storage.service).
  {
    const mediaStatic =
      config.STORAGE_DRIVER === "local"
        ? express.static(path.resolve(config.STORAGE_LOCAL_PATH), {
            maxAge: "1h",
            index: false,
            dotfiles: "deny",
            // Don't fall through to the SPA catch-all on a miss — a missing image
            // should be a 404, not an HTML page with a 200.
            fallthrough: false,
          })
        : null;

    /**
     * AVIF/WebP derivatives are served here too, and generated on first request
     * when they are missing.
     *
     * WHY GENERATE HERE rather than relying on upload-time generation alone.
     * <picture> does not fall back: a <source srcset> that 404s renders a
     * broken image instead of dropping to the <img>. So the frontend may only
     * reference a derivative that is CERTAIN to exist — and every image stored
     * before the pipeline shipped has none. Generating on miss makes the
     * guarantee unconditional and removes the backfill from the critical path.
     *
     * The variant/format allow-list lives in parseDerivativeKey, and it is a
     * security control: without it this route would let an anonymous caller
     * name arbitrary encode dimensions and bill us the CPU for them.
     */
    const serveStoredMedia = sendStoredMedia(storage, logger);

    const serveDerivative = async (req, res, next) => {
      const key = decodeURIComponent(req.path).replace(/^\/+/, "");
      if (!parseDerivativeKey(key)) return next();

      let buffer = null;
      try {
        buffer = await storage.get(key);
      } catch {
        /* @silent:storage — a miss is the trigger for generating it below. */
      }

      if (!buffer || !buffer.length) {
        const made = await ensureDerivative(key, { profile: profileForKey(key) });
        if (!made) {
          return res
            .status(404)
            .json({ error: { code: "NOT_FOUND", message: "Not found" } });
        }
        buffer = made.buffer;
      }

      // A derivative key is derived from a master key that already carries the
      // upload's entropy suffix, so the bytes behind this URL can never change:
      // a re-upload mints a new master key and therefore new derivative keys.
      // That makes `immutable` accurate rather than optimistic, and it is what
      // keeps repeat traffic off Node entirely.
      res.set("Cache-Control", "public, max-age=31536000, immutable");
      res.type(key.endsWith(".avif") ? "image/avif" : "image/webp");
      return res.send(buffer);
    };

    app.use("/media", (req, res, next) => {
      if (!isPublicMediaPath(req.path)) {
        // Deliberately 404, not 403: a probe shouldn't be able to tell a
        // protected key from a nonexistent one.
        return res.status(404).json({ error: { code: "NOT_FOUND", message: "Not found" } });
      }
      if (parseDerivativeKey(decodeURIComponent(req.path).replace(/^\/+/, ""))) {
        return serveDerivative(req, res, next).catch(next);
      }
      if (mediaStatic) return mediaStatic(req, res, next);

      // s3: the app sends the ALLOW-LISTED key's bytes itself. It used to
      // answer with a 302 to a presigned bucket URL, which the service worker
      // is not allowed to follow, so every image it had not cached before the
      // R2 switch drew broken (a changed avatar first). See media-delivery.js.
      return serveStoredMedia(req, res).catch(next);
    });
  }

  // Praxis-side Platform Console — a standalone React/Vite app that only ever
  // calls /api/platform (NOT tenant-scoped). Served at the ROOT of the dedicated
  // admin host (config.PLATFORM_CONSOLE_HOST, e.g. admin.praxisls.com) and NEVER
  // on a tenant host — so `tenant.example.com/console` can't reach it. Requires
  // nginx to pass the Host header through (it already does; see DEPLOYMENT.md).
  const consoleHost = (config.PLATFORM_CONSOLE_HOST || "").toLowerCase();
  const consoleDir = path.resolve(__dirname, "../platform-console/dist");
  const hasConsole = consoleHost && fs.existsSync(path.join(consoleDir, "index.html"));
  const onConsoleHost = (req) => consoleHost && String(req.hostname || "").toLowerCase() === consoleHost;
  if (hasConsole) {
    // The console is an installable app (0120). Its service worker, the shell
    // and the manifest must be revalidated on every load, or a deploy reaches
    // an installed console up to an hour late and its update prompt never
    // shows. Hashed assets keep the hour.
    const consoleStatic = express.static(consoleDir, {
      index: false,
      maxAge: "1h",
      setHeaders: (res, file) => {
        if (/(?:^|[\\/])(?:sw\.js|index\.html|manifest\.webmanifest|push-handler\.js)$/.test(file)) {
          res.setHeader("Cache-Control", "no-cache");
        }
      },
    });
    app.use((req, res, next) => {
      if (!onConsoleHost(req)) return next();                 // tenant host → not here
      if (req.path.startsWith("/api") || req.path.startsWith("/media")) return next();
      consoleStatic(req, res, () =>
        isBuildFile(req.path) ? sendMissingBuildFile(res) : res.sendFile(path.join(consoleDir, "index.html")),
      );
    });
    logger.info({ consoleHost }, "serving platform console at admin host root");
  }

  // The public web app — marketing site (/public/*) and external portal
  // (/portal/*). Same tenant origin as the ERP, and deliberately so: a client who
  // is emailed a tracking link must not be sent to a second domain whose cookies,
  // CSP and tenant Host resolution the ERP knows nothing about.
  //
  // It is mounted BEFORE the client block below, which is the part that matters:
  // `client/dist` answers `app.get("*")`, so anything registered after it is
  // unreachable for page requests. Three rules follow from that, and all three are
  // enforced in tests/unit/public-web-mount.test.js:
  //
  //   · Only this app's own prefixes and the legacy paths it replaces are claimed
  //     — everything else, including /login and /reset-password, still goes to the
  //     ERP. The portal's sign-in lives at /portal/login; the staff sign-in stays
  //     where every bookmark in the company points.
  //   · /api and /media are never handled here, so a mistyped deep link under
  //     /public returns the API's 404 JSON rather than an HTML body an SDK will
  //     try to parse.
  //   · /public-assets is claimed too, because it is where this app's build puts
  //     its JS, CSS and fonts (public-web/vite.config.ts sets `build.assetsDir`
  //     to exactly that name). Unclaimed, those requests fall through to
  //     client/dist and then to the ERP's catch-all, which answers index.html
  //     with 200 text/html — so the shell loads and the app never starts. The
  //     name is deliberately NOT /assets: that one belongs to the ERP's build,
  //     and claiming it here would break the ERP instead.
  //   · the MARKETING prefix is a per-host setting now
  //     (`platform.subdomain.public_base`, edited in the platform console), so the
  //     matcher is built per request from the resolved value rather than being a
  //     constant. `/portal` never moves — invitation emails point at it with a
  //     seven-day expiry. shared/http/public-web-paths.js is the single
  //     definition; this mount and its test both read it, so they cannot drift.
  //
  // `index: false` on the static handler keeps /public resolving to the SPA
  // route rather than to a dist/index.html the browser would otherwise fetch
  // directly, and the fallback sendFile is what makes a forwarded
  // /public/q/<token> load at all — a 404 on a deep link is a broken
  // sales document, not a missing page.
  const publicWebDir = path.resolve(__dirname, "../public-web/dist");
  //
  // TWO MOUNTS, and which one answers is a fact about the HOST, read from the
  // tenant registry rather than from configuration:
  //
  //   · a host whose `platform.subdomain.surface` is 'public' — the tenant's own
  //     domain — serves this app at its ROOT, and the ERP not at all. A freight
  //     forwarder does not print `smartls.praxisls.com/public` on an invoice,
  //     and the staff sign-in has no business answering on a domain their
  //     clients visit.
  //   · every other host is a workspace host, and SERVE_PUBLIC_WEB decides
  //     whether it also answers the /public and /portal prefixes. That is what
  //     every tenant gets on day one, at no infrastructure cost: the host
  //     already resolves and the wildcard certificate already covers it.
  //
  // The first version of this was an env var, PUBLIC_WEB_HOST, copied from
  // PLATFORM_CONSOLE_HOST. The copy was the bug. There is one console for the
  // whole platform, so one value fits it; there is one public site PER TENANT,
  // so one value names exactly one tenant's domain and every other tenant's
  // falls through to the staff app. See migrations/platform/0103.
  const hasPublicWeb = fs.existsSync(path.join(publicWebDir, "index.html"));

  if (hasPublicWeb) {
    const publicWebStatic = express.static(publicWebDir, { index: false, maxAge: "1h" });
    const siteArchive = path.resolve(config.PUBLIC_ASSET_ARCHIVE_PATH);
    // A navigation gets a head that describes the page — title, description,
    // canonical and Open Graph — so a forwarded link renders as a card rather
    // than a blank grey rectangle, and a crawler that does not run JavaScript
    // reads something. See shared/http/public-head.js; it falls back to this
    // file, unmodified, on any failure.
    const sendHtml = publicHead.makeHtmlSender(publicWebDir);
    const sendShell = (req, res) => res.sendFile(path.join(publicWebDir, "index.html"));
    // The public website's documents carry its own policy, which adds
    // Cloudflare Web Analytics (see buildPublicCspDirectives). It REPLACES the
    // header the app-wide helmet set, on these responses only.
    const publicCsp = helmet.contentSecurityPolicy({
      directives: buildPublicCspDirectives(cspDefaults, scriptSrc),
    });
    const serveApp = (req, res) =>
      publicCsp(req, res, () =>
        publicWebStatic(req, res, () =>
          // An earlier version's file, for a page read before a deploy (a robot's
          // copy, a tab left open): from the archive, a 404 if it is not there.
          isBuildFile(req.path)
            ? sendArchivedAsset(siteArchive, req, res, () => sendMissingBuildFile(res))
            : sendHtml(req, res, () => sendShell(req, res)),
        ));
    keepBuildFiles({ distAssets: path.join(publicWebDir, "public-assets"), archiveDir: siteArchive, keepMs: KEEP_SITE_MS });
    const isPublicSurface = (req) => req.hostSurface === "public";

    // robots.txt and sitemap.xml, per host. Ahead of the mounts, so they
    // resolve the host's surface themselves: see shared/http/seo-routes.js.
    const seo = seoRoutes({ servePublicWeb: config.SERVE_PUBLIC_WEB });
    app.get("/robots.txt", seo.robotsTxt);
    app.get("/sitemap.xml", seo.sitemapXml);
    app.get("/llms.txt", seo.llmsTxt);
    app.get("/llms-full.txt", seo.llmsFullTxt);
    // The IndexNow key file, per public host (shared/http/indexnow.js).
    app.get(INDEXNOW_KEY_PATH, seo.indexNowKey);
    // The tenant's own icon at /favicon.ico and friends, for the search result
    // beside its name (shared/http/public-icons.js). Falls through when the
    // tenant has none, so no host is ever handed the Praxis mark.
    app.get(SITE_ICON_PATHS, seo.siteIcon);

    /**
     * Resolve the host's surface once, before either mount reads it. Which
     * host string, the cache, and why a failed lookup serves the workspace:
     * shared/http/host-surface.js.
     */
    app.use(async (req, res, next) => {
      if (onConsoleHost(req)) return next();
      if (req.path.startsWith("/api") || req.path.startsWith("/media")) return next();
      await resolveHostSurface(req);
      return next();
    });

    // (a) the tenant's own domain, at its root.
    app.use((req, res, next) => {
      if (!isPublicSurface(req)) return next();
      if (req.path.startsWith("/api") || req.path.startsWith("/media")) return next();
      return serveApp(req, res);
    });

    /**
     * (a2) THE VERIFICATION PORTAL, ON A WORKSPACE HOST.
     *
     * `/v/{code}` is printed inside a QR on paper that cannot be re-issued, and
     * every document rendered before the portal moved carries the WORKSPACE
     * host. So this host keeps answering it forever. The only question is
     * whether it answers itself or hands over to the tenant's public site.
     *
     * When the tenant has a public-surface host, redirect there: that is where
     * the portal lives now, it is the host the QR will carry on everything
     * rendered from here on (services/signatures/verify-link.js), and it is the
     * one wearing the tenant's own site chrome rather than the staff app's.
     *
     * When they do NOT, fall through — the ERP's own copy of the page answers,
     * outside RequireAuth and outside AppShell, exactly as it does today. A
     * tenant who has not bought a domain still gets a working portal, which is
     * the whole reason that copy is kept rather than deleted.
     *
     * ── WHY THIS IS SERVER-SIDE AND NOT A <Route> ────────────────────────────
     * The visitor is a stranger with no account, often on a phone at a border
     * post. A client-side redirect would make them download the ERP bundle,
     * boot it, and only then be told to go somewhere else — and it would route
     * them through the staff app's service worker to do it. A 302 costs one
     * round trip and runs before any JavaScript exists.
     *
     * ── 302, NOT 301 ─────────────────────────────────────────────────────────
     * A 301 is cached by the browser indefinitely and survives the tenant
     * dropping or changing their domain, which would strand the one path that
     * must never break. This mapping is a fact about today's registry row.
     *
     * The query string is carried across verbatim: `?e=sandbox` is what pins a
     * test-environment document to the right schema, `?lang=` is the reader's
     * language, and `?via=` separates a scan from a typed code. Dropping them
     * turns a working QR into a 404 on the other side.
     */
    const toPublicSite = (pathOf) => async (req, res, next) => {
      if (isPublicSurface(req)) return next(); // (a) already served the page
      const host = String(req.headers.host || "").toLowerCase().split(":")[0];
      try {
        const meta = await registry.resolveByHost(host);
        const target = meta && meta.tenant_id
          ? await registry.publicSurfaceOrigin(meta.tenant_id)
          : null;
        if (!target) return next(); // no public domain — the ERP's copy answers
        const qs = req.originalUrl.indexOf("?");
        const search = qs === -1 ? "" : req.originalUrl.slice(qs);
        // Built from the MATCHED ROUTE's param, never pasted from
        // req.originalUrl — `verifyPortalPath` records why that distinction is
        // an open redirect and not a style preference.
        return res.redirect(302, `${target}${pathOf(req.params)}${search}`);
      } catch (err) {
        // A registry failure must not take the portal down: fall through to the
        // ERP's own copy, which is a working page on this very host.
        logger.warn({ err, host }, "public site redirect lookup failed — serving this host's own copy");
        return next();
      }
    };
    app.get(publicWebPaths.VERIFY_PATHS, toPublicSite((p) => publicWebPaths.verifyPortalPath(p.code)));
    // A signing link already sent with the staff address opens on the website
    // too (SIG-04). With no website, (b) below answers it on this host.
    app.get(publicWebPaths.SIGN_PATHS, toPublicSite((p) => publicWebPaths.signPagePath(p.token)));

    // (b) the path prefix, on workspace hosts.
    if (config.SERVE_PUBLIC_WEB) {
      app.use((req, res, next) => {
        if (isPublicSurface(req)) return next(); // (a) already answered it
        if (!publicWebPaths.matcherFor(req.publicBase).test(req.path)) return next();
        if (req.path.startsWith("/api") || req.path.startsWith("/media")) return next();
        return serveApp(req, res);
      });
      logger.info({ publicWebDir }, "serving public web at /public and /portal on workspace hosts");
    }
    logger.info("public web built; hosts with surface='public' serve it at their root");
  }

  // Single-origin: when client/dist exists, serve the built PWA alongside /api.
  // Skipped on the admin console host so the tenant app never renders there.
  const clientDist = path.resolve(__dirname, "../client/dist");
  if (fs.existsSync(path.join(clientDist, "index.html"))) {
    // `setHeaders` runs after express.static has written its own max-age, so
    // the service worker, its imported push handler and the shell override it
    // with no-cache — see shared/http/spa-cache.js for why those three.
    const clientStatic = express.static(clientDist, {
      index: false,
      maxAge: "1h",
      setHeaders: setSpaCacheHeaders,
    });
    // The surface check alongside the console check, and this is the whole point
    // of recording a surface: without it every host that is not the admin console
    // — a tenant's own domain included — is answered here with the staff PWA, and
    // `theirdomain.com/login` becomes a working staff sign-in against whatever
    // tenant that domain resolves to.
    const notThisApp = (req) => onConsoleHost(req) || req.hostSurface === "public";
    app.use((req, res, next) => (notThisApp(req) ? next() : clientStatic(req, res, next)));
    const archiveDir = path.resolve(config.CLIENT_ASSET_ARCHIVE_PATH);
    app.get("*", (req, res, next) => {
      if (notThisApp(req)) return next();
      if (req.path.startsWith("/api") || req.path.startsWith("/media")) return next();
      // An earlier version's screen file, for a tab opened before a deploy:
      // from the archive if we still keep it, a 404 if not (asset-archive.js).
      if (isBuildFile(req.path)) return sendArchivedAsset(archiveDir, req, res, () => sendMissingBuildFile(res));
      res.sendFile(path.join(clientDist, "index.html"));
    });
    keepBuildFiles({ distAssets: path.join(clientDist, "assets"), archiveDir });
    logger.info({ clientDist }, "serving built SPA (single-origin)");
  }

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}

function installProcessGuards() {
  // Defense-in-depth: the async-safe shim routes handler rejections to Express,
  // but a stray rejection outside the request lifecycle must not silently kill
  // the process without a log line. A process manager still restarts on a real
  // fatal.
  process.on("unhandledRejection", (reason) => {
    logger.error({ err: reason }, "unhandledRejection (kept alive)");
    report(reason, { origin: "server", severity: "error", route: "unhandledRejection" });
  });

  // OBS-E4. This used to swallow uncaughtException and keep going, which is
  // the one case where staying up is worse than falling over: after an
  // uncaught throw the process's state is undefined — a half-finished
  // transaction, a released-twice pool client, a module mid-initialisation —
  // and it will keep accepting traffic and serving wrong answers rather than
  // failing where someone can see it.
  //
  // Exit non-zero and let the supervisor restart a clean process. That needs
  // `restart: unless-stopped` on the compose services (OBS-A4, see
  // doc/MONITORING_SETUP.md §3); without it this trades a poisoned process for
  // a dead one, which is still the better trade — a dead process fails the
  // readiness probe and pages someone, whereas a poisoned one does not.
  //
  // The flush delay exists because pino's transport is asynchronous: exiting
  // immediately loses the very log line explaining why.
  process.on("uncaughtException", (err) => {
    logger.error({ err }, "uncaughtException — exiting so the supervisor restarts a clean process");
    // Report BEFORE exiting, and give the send a moment. A crash is the single
    // most important thing to hear about, and it is the one case where the
    // process will not be around to retry.
    report(err, { origin: "server", severity: "fatal", route: "uncaughtException" });
    // Write the crash (and anything else buffered) before exiting; the timer is
    // the backstop if the database does not answer.
    require("./shared/observability/shutdown-flush")
      .flushTelemetry(1500)
      .finally(() => process.exit(1));
    setTimeout(() => process.exit(1), 2500).unref();
  });
}

/**
 * OBS-A1. There is no alerting in this system. The repo side is wired (see
 * doc/MONITORING_SETUP.md), but it needs a webhook or an address, and neither
 * can be committed. Say so loudly at boot rather than looking healthy: an
 * unconfigured alert channel and a working one are indistinguishable right up
 * until the night they aren't.
 */
async function warnIfUnmonitored() {
  // Env alone is no longer the answer: WS-ER1 moved the destination into the
  // platform settings vault, written from Platform Console → Integrations →
  // Alerts, with env as the fallback. Warning on the env vars alone would cry
  // wolf at every boot of a correctly-configured deployment — and a boot warning
  // people learn to ignore is worse than none, because it is the warning that
  // has to still work on the night it matters.
  // `destinationsFor` rather than `destinationFor`: an email destination is a
  // real destination now, and this check should count exactly what can deliver.
  //
  // INCIDENT 2026-08-12 — it used to count `config.ALERT_EMAIL` while nothing
  // anywhere sent email. Filling that variable in SILENCED this warning and
  // delivered nothing, which is the worst possible behaviour for the one check
  // whose job is to say "nobody will be told". The variable now works, so
  // counting it is honest; the fix was to make it true rather than to stop
  // asking.
  let vaultConfigured = false;
  try {
    const alerts = require("./services/platform/alert-routing.service");
    vaultConfigured = (await alerts.destinationsFor("page")).length > 0;
  } catch (err) {
    // The platform DB may not be reachable this early. Fall through to the env
    // check rather than failing boot over a warning.
    logger.debug({ err }, "could not read alert destination from the vault at boot");
  }

  if (!vaultConfigured && !config.ALERT_WEBHOOK_URL && !config.ALERT_EMAIL) {
    logger.warn(
      {},
      "NO ALERT DESTINATION CONFIGURED — set one in Platform Console → Integrations → Alerts " +
        "(or ALERT_WEBHOOK_URL / ALERT_EMAIL as a fallback). Nothing will notify anyone when " +
        "this process fails, a backup fails, or a restore drill fails. See doc/MONITORING_SETUP.md",
    );
  }
}

/**
 * INCIDENT 2026-08-12 — add up the connection pools and compare them against
 * what Postgres will actually accept.
 *
 * Every individual setting was defensible on the day tenant logins started
 * timing out; nobody had ever summed them. See src/config/connection-budget.js
 * for the arithmetic and why this warns rather than refuses by default.
 *
 * Deliberately awaited, unlike `warnIfUnmonitored`: under
 * DB_BUDGET_CHECK=enforce this is allowed to stop the boot, and a check that can
 * stop the boot must finish before the listener opens.
 */
async function checkConnectionBudget() {
  const budget = require("./config/connection-budget");
  const platformDb = require("./services/platform/db");
  await budget.check(platformDb);
}

/**
 * Audit B2 — the AI's declared PRIMARY and FALLBACK chat vendors must BOTH
 * resolve to a usable, OpenAI-/chat/completions-compatible provider, or a
 * primary outage degrades to "AI has no provider configured" with nobody told.
 *
 * Resolution-only (no external call), best-effort, and NEVER fatal — AI is a
 * gated feature, so a misconfig must not stop the whole API booting; it must be
 * impossible to miss in the log instead. Severity is calibrated the way
 * warnIfUnmonitored is: a PARTIAL config (a primary that resolves but a fallback
 * that does not — the exact B2 bug) is a real operational error and logs at
 * ERROR; a deployment with no AI vendors at all is expected on a non-AI install
 * and logs at WARN, so the check never cries wolf on every boot of a deployment
 * that never turns AI on. An unreadable platform DB leaves it inconclusive.
 */
async function checkAiVendorHealth() {
  const llm = require("./services/ai/llm.service");
  const health = await llm.checkVendorHealth();
  if (health.ok) {
    // `source` says WHY the primary is what it is — "platform" is a choice made
    // in the console (Integrations → AI providers), "default" is the code's
    // constant. Without it a primary that differs from the documented default
    // reads as a bug in the log rather than a decision.
    logger.info(
      { primary: health.primary.name, fallback: health.fallback.name, source: health.source },
      `AI chat vendor health OK — primary "${health.primary.name}" (${health.source === "platform" ? "chosen in the platform console" : "code default"}) and fallback "${health.fallback.name}" both resolve to a usable provider`,
    );
    return;
  }
  if (health.inconclusive) {
    logger.debug({ health }, "AI chat vendor health could not be determined (platform DB unavailable at boot)");
    return;
  }
  const line =
    "AI CHAT VENDOR MISCONFIGURED — " + health.issues.join(" ") +
    " Fix in the platform console (AI Control > Vendors / platform.ai_vendor_credential). See audit B2.";
  if (health.primary.resolved || health.fallback.resolved) {
    // At least one vendor is set, so AI is in use and this is a real error.
    logger.error({ health }, line);
  } else {
    // Nothing configured — expected on a deployment that does not use AI.
    logger.warn({ health }, "AI chat is not configured — " + health.issues.join(" "));
  }
}

/**
 * Audit E4 — embeddings are a silent hard dependency for grounding. With no
 * embeddings vendor configured, retrieval returns no vectors, so the assistant
 * answers from live tool reads alone with NO knowledge-base recall — and nothing
 * said so. Surface it once at boot (and via the health function for AI Control).
 * WARN, not ERROR: it degrades the assistant, it does not break it, and a non-AI
 * deployment legitimately has no embeddings vendor. Resolution-only, best-effort.
 */
async function checkAiEmbeddingsHealth() {
  const embeddings = require("./services/ai/embeddings.service");
  const health = await embeddings.checkEmbeddingsHealth();
  if (health.groundingEnabled) {
    logger.info({ model: health.model }, "AI embeddings health OK — knowledge-base grounding is enabled");
  } else {
    logger.warn(
      { health },
      "AI GROUNDING LIMITED — no embeddings vendor resolves, so the assistant answers from live tool reads " +
        "only, with no knowledge-base recall. Configure the 'embeddings' vendor (AI Control > Vendors) or " +
        "OPENAI_API_KEY/OPENAI_BASE_URL. See audit E4.",
    );
  }
}

function start() {
  installProcessGuards();
  // Not awaited: it reads the platform DB, and boot must not block on a warning.
  // A rejection here would be an unhandled rejection over a log line, so it is
  // caught and dropped — the check is best-effort by design.
  warnIfUnmonitored().catch(() => {});
  // Same posture: best-effort, never blocks or fails boot (audit B2 + E4).
  checkAiVendorHealth().catch((err) => logger.debug({ err }, "AI vendor health check could not run at boot"));
  checkAiEmbeddingsHealth().catch((err) => logger.debug({ err }, "AI embeddings health check could not run at boot"));
  // Calls audit N3: a retired Gemini model id fails every Gemini request.
  require("./services/ai/gemini-model-check.service").logGeminiModelAtBoot()
    .catch((err) => logger.debug({ err }, "Gemini model check could not run at boot"));
  // Meeting 6, F7: the stronger model the dictionary posting suggestion chose.
  require("./services/ai/dictionary-posting/model.service").logPostingModelAtBoot()
    .catch((err) => logger.debug({ err }, "Dictionary posting model could not be chosen at boot"));
  // E2E-04: without the signing secret no client can accept a quotation online.
  // Said at boot, as an error a person reads, and never fatal: the rest of the
  // app serves, and Monitor's Online Signing check keeps saying it until it is set.
  if (config.NODE_ENV === "production" && !require("./services/signatures/tokens").signingReady()) {
    logger.error("SIGNATURE_TOKEN_PEPPER is not set (or is under 32 characters): clients cannot sign or accept quotations online. See .env.example.");
  }
  checkConnectionBudget().catch((err) => {
    if (err && err.code === "DB_BUDGET_EXCEEDED") {
      // Enforce mode. Exit rather than serve on a budget that cannot be met —
      // the alternative is the 12 August failure, where the process looked
      // healthy and only tenant requests failed.
      logger.fatal({ err }, "refusing to start: connection budget exceeded");
      process.exit(1);
    }
    logger.debug({ err }, "connection budget check could not run");
  });
  const app = buildApp();
  initRedis()
    // SEC-C3/H5: the auth limiters are Redis-backed so a limit of N means N
    // across the api + api-standby pair, not N per container. Wired after the
    // connection is up; falls back to an in-process store with a loud warning
    // if Redis is down (see shared/http/rate-limit.js).
    .then(() => initRateLimitStore())
    .catch((err) => {
      // OBS-A3 (Critical). This was ONE warn line. With Redis down the API
      // starts and reports healthy while sessions/refresh, remote session kill,
      // rate limiting, the identity/permission cache, socket.io pub-sub AND ALL
      // JOB ENQUEUEING are broken. Users see login failures and background work
      // that silently never happens.
      //
      // It stays non-fatal on purpose — refusing to boot would turn a degraded
      // cache into a total outage — but it is now an ERROR, it reports, and
      // /api/health/ready marks the process `degraded` so a monitor sees it.
      logger.error(
        { err },
        "REDIS UNAVAILABLE AT BOOT — sessions, rate limiting, the identity cache and ALL job enqueueing are degraded",
      );
      report(err, {
        origin: "server",
        severity: "fatal",
        route: "boot/redis",
        extra: {
          degraded: ["sessions", "rate_limiting", "identity_cache", "socketio_pubsub", "job_enqueueing"],
        },
      });
      initRateLimitStore();
    });
  // OBS-M2. The business-metric collector. Started after the app is built so a
  // collection can never race the module loader, and on a timer rather than per
  // scrape — a 15-second Prometheus poll across the fleet would be its own load
  // problem, and PERF S1 is about a connection budget.
  //
  // These are the metrics that catch a failure the process-level ones cannot:
  // up, returning 200, and silently doing nothing. The depreciation bug had
  // 100% uptime and a zero error rate; the only symptom was a number that
  // should have been rising and was flat.
  // Not on the live copy (STANDBY_MODE): its connections are read-only, and
  // these write. They start when it takes over, with STANDBY_MODE=false.
  if (!config.STANDBY_MODE) require("./shared/observability/business-metrics").start();

  // If workers are enabled in-process (e.g. ENABLE_WORKERS=true in dev or single-container mode), start the worker runtime.
  if (config.ENABLE_WORKERS && !config.STANDBY_MODE) {
    const workers = require("./jobs/workers");
    workers.main().catch((err) => {
      logger.error({ err }, "in-process worker failed to start");
      // Audit 08/12: a log line only, so no job ran and nobody was told.
      report(err, { origin: "worker", severity: "fatal", route: "boot/worker" });
    });
  }

  // The Help Center's guide is read and indexed now, not during the first
  // request for it, which would hold up every other one (help.service.js `warm`).
  require("./modules/help/help.service").warm();
  const server = app.listen(config.PORT, () =>
    logger.info({ port: config.PORT, env: config.NODE_ENV }, "praxis-ls api listening"),
  );
  // Monitoring: this process says it is alive once a minute (process_beat).
  if (!config.STANDBY_MODE) require("./shared/observability/process-beat").start("api");
  // Real-time layer (Smart Comms) attaches to the same HTTP server.
  const io = require("./realtime").initSocket(server);
  // Faults the previous process could not write before it ended (audit 08/12).
  if (!config.STANDBY_MODE) require("./shared/observability/error-store").replaySpill();
  // Graceful stop (audit 08/12, Infra 1): finish what is running, answer new
  // requests 503 so nginx sends them to the standby, then close and write the
  // buffered faults and request stats. Order and deadlines: shared/http/drain.js.
  let stopping = false;
  const shutdown = (sig) => {
    if (stopping) return;
    stopping = true;
    logger.info({ sig }, "shutting down: draining");
    const { flushTelemetry } = require("./shared/observability/shutdown-flush");
    require("./shared/http/drain")
      .drainAndClose({ server, io, flush: flushTelemetry })
      .finally(() => process.exit(0));
    // Backstop under docker's stop_grace_period (20 s in docker-compose.yml).
    setTimeout(() => process.exit(0), 17_000).unref();
  };
  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT", () => shutdown("SIGINT"));
  return server;
}

// Dormant while the standby server is in charge (role-guard.js): the API then
// opens no database connection and answers 503, until this server is active.
if (require.main === module) {
  require("./services/platform/standby/role-guard")
    .gate("api")
    .then(() => start());
}

module.exports = { buildApp, start, buildCorsOptions, buildCspDirectives, buildPublicCspDirectives, buildScriptSrc };
