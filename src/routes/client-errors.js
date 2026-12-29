/**
 * `POST /api/client-errors` — the browser's way to report a crash.
 *
 * Audit OBS-E2 (Critical): frontend errors were completely invisible. The
 * client had an ErrorBoundary with an `onError` hook that went nowhere, and
 * nothing at all listened for `window.onerror` or unhandled promise
 * rejections. A user hitting a white screen produced no record anywhere — the
 * only signal was them telling somebody.
 *
 * DELIBERATE CHOICES
 *
 *   Unauthenticated. Most of the errors worth catching happen on the login
 *   screen, during boot, or after a session expires — exactly when there is no
 *   token. Requiring auth would blind the endpoint to the crashes that matter
 *   most. It is rate limited instead.
 *
 *   Rate limited hard. An open POST endpoint that fans out to an alert channel
 *   is an abuse vector: 30/min/IP here, and the reporter itself caps outbound
 *   notifications at 20/min globally with dedupe on top. Two independent
 *   ceilings, because either alone can be worked around.
 *
 *   Payload is clamped and never trusted. Strings are truncated, unknown keys
 *   dropped. The body reaches an alert channel a human reads, so it is treated
 *   as hostile input.
 *
 *   Always answers 204. A reporting endpoint that returns an error teaches the
 *   client to retry, and a retry storm on the path that handles crashes is the
 *   last thing anyone needs.
 */

"use strict";

const express = require("express");
const { config } = require("../config/env");
const { logger } = require("../config/logger");
const { report } = require("../shared/observability/error-reporter");
const { wasTheirConnection } = require("../services/platform/unreachable-spell.service");
const { crawlerSkippedIt, isCrawler } = require("../services/platform/crawler-asset.service");
const { makeLimiter } = require("../shared/http/rate-limit");
const { belongsToNobody } = require("../shared/http/unknown-host");

const router = express.Router();

/** Browser crash reports. Generous enough for a genuinely broken page. */
const clientErrorLimiter = makeLimiter({ name: "client-errors", max: 30, windowMs: 60_000 });

const str = (v, max) => (typeof v === "string" ? v.slice(0, max) : undefined);

/**
 * Errors thrown by the USER'S BROWSER EXTENSIONS, which are not our software.
 *
 * A page that loads a wallet extension gets its content scripts injected into
 * the same window, sharing one `window.onerror`. So this endpoint faithfully
 * received things like
 *
 *   TypeError: Cannot redefine property: ethereum
 *     at chrome-extension://bfnaelmomeimhlpmgjnjophhpkkoljpa/evmAsk.js:15
 *
 * — two crypto wallets fighting over `window.ethereum`, filed against Praxis.
 * It is unactionable by construction: the code is not ours, we cannot fix it,
 * and the user population is unbounded. Left in, the feed fills with whatever
 * its readers happen to have installed, and the signal-to-noise problem that
 * gets a monitoring tool abandoned starts on day one.
 *
 * Dropped SILENTLY and counted nowhere. A rejected report is not an error
 * either, and this endpoint answers 204 regardless — see the response above.
 *
 * Deliberately narrow: it matches the extension URL SCHEMES only. Anything that
 * merely mentions an extension in passing, or a same-origin script that an
 * extension happened to trigger, still reports — those can be real.
 */
const EXTENSION_SCHEME = /\b(chrome|moz|safari|safari-web|ms-browser)-extension:\/\//i;

function fromBrowserExtension(b) {
  return EXTENSION_SCHEME.test(String(b.stack || "")) || EXTENSION_SCHEME.test(String(b.filename || ""));
}

/**
 * Browser warnings that reach `window.onerror` but are not failures.
 *
 * "ResizeObserver loop completed with undelivered notifications" means a
 * resize callback changed the layout it was observing, so the browser deferred
 * the rest of the notifications to the next frame. Nothing is lost and nothing
 * is shown to the user; the spec raises it as an error event only so a page
 * that loops forever can be noticed. It was 26 rows from the Mail screen by
 * 3 Dec 2026, filed as faults nobody could act on.
 *
 * Matched on the WHOLE message, so a real error that happens to mention
 * ResizeObserver still reports. The browser reporters drop the same two
 * messages before sending; this catches tabs still running an older build.
 */
const BROWSER_NOISE = /^(uncaught )?(error: )?resizeobserver loop (completed with undelivered notifications|limit exceeded)\.?$/i;

function isBrowserNoise(b) {
  return BROWSER_NOISE.test(String(b.message || "").trim());
}

const hostOnly = (v) => String(v || "").toLowerCase().split(":")[0].trim();

/**
 * How loud a browser report may be.
 *
 * Until 08/12/2026 every browser report was `error` (or `fatal` for a render
 * crash). The browsers now report what they CAUGHT as well (owner's decision
 * 2): a 5xx the server already recorded, an unreachable spell, a stale chunk.
 * Those say which screen and how long, and must not each become an Open Fault
 * or an alert, so the browser names a level and this route clamps it:
 *
 *   notice    recorded and counted, never emailed, not an Open Fault
 *   warning   recorded, in the summary
 *   error     an Open Fault (the default, as before)
 *   fatal     ONLY a render crash (`fatal: true`), as before. A browser can
 *             never name `fatal` here: the endpoint needs no sign-in, and the
 *             urgent alerts already leave browser faults out for that reason
 *             (monitoring-faults.service.js newFatal).
 */
const BROWSER_SEVERITIES = new Set(["notice", "warning", "error"]);

function severityFor(b) {
  if (b.fatal === true) return "fatal";
  return BROWSER_SEVERITIES.has(b.severity) ? b.severity : "error";
}

/**
 * Small flat facts the browser attaches (status, code, how long, which call).
 * Hostile input: at most 16 keys, keys of a safe shape, primitive values only,
 * strings clamped. Anything else is dropped, never echoed.
 */
function clampDetail(d) {
  if (!d || typeof d !== "object" || Array.isArray(d)) return undefined;
  const out = {};
  let n = 0;
  for (const [k, v] of Object.entries(d)) {
    if (n >= 16) break;
    if (!/^[a-z][a-z0-9_]{0,39}$/i.test(k)) continue;
    if (typeof v === "string") out[k] = v.slice(0, 300);
    else if (typeof v === "number" && Number.isFinite(v)) out[k] = v;
    else if (typeof v === "boolean" || v === null) out[k] = v;
    else continue;
    n += 1;
  }
  return n ? out : undefined;
}

/**
 * Which tenant does this crash belong to?
 *
 * This endpoint is mounted at server.js:175, BEFORE the tenant routes, so
 * `req.tenant` is never populated — which meant every browser error from every
 * tenant was stored with `tenant_id = NULL` and rendered as **Platform-wide**.
 * Spec §4.1's scope filter was therefore useless for the entire browser half of
 * the feed: `/master/suppliers`, plainly a tenant screen, filed under the
 * platform.
 *
 * SYNCHRONOUS, AND NO DATABASE. This first used `registry.resolveByHost`, which
 * is the "proper" lookup — it consults `platform.subdomain` and so handles
 * custom domains. It was the wrong call, and the test suite said so before
 * production could: reports started arriving a test LATE, because every crash
 * report was now waiting on a platform-DB round trip.
 *
 * That is a bad dependency to add HERE of all places. This is the error path.
 * It has to keep working when the platform database is slow, saturated or
 * unreachable — which is exactly the incident during which browser errors
 * matter most. Making capture wait on a query means the one thing that could
 * tell you the database is in trouble is itself blocked on the database.
 *
 * The subdomain label IS the slug for every standard host
 * (`smartls.praxisls.com` → `smartls`), so deriving it is a string operation.
 * A custom domain derives the wrong label — and that is safe, because the
 * store's UPSERT resolves the slug with
 * `(SELECT tenant_id FROM platform.tenant WHERE slug = $1)`, so an unknown slug
 * yields NULL and the error lands platform-wide. The failure mode is "loses
 * attribution", never "loses the error" or "attributes to the wrong tenant".
 *
 * THE SPOOFING TRADE, STATED RATHER THAN GLOSSED.
 *
 *   The endpoint is unauthenticated BY DESIGN — a page that has just crashed
 *   has no token to present — so Host is attacker-controlled. Someone could
 *   POST with a forged Host and file noise into another tenant's error scope.
 *   The blast radius is mislabelled ROWS: no data is read, no capability
 *   changes, and the limiter already caps it at 30/min.
 *
 *   The `Origin` cross-check closes it for anything that is actually a browser.
 *   Browsers always send Origin on a cross-site POST, and Chromium sends it on
 *   same-site POST too, so a real page reporting a real crash passes. When
 *   Origin is present and disagrees with Host, we DECLINE to attribute rather
 *   than trust the header — the error is still captured, just platform-wide,
 *   which is where an unattributable error belongs.
 *
 * Never throws: attribution is a nicety and losing it must not lose the error.
 */
function tenantSlugFor(req) {
  try {
    const host = hostOnly(req.headers.host);
    if (!host) return null;

    const origin = req.headers.origin;
    if (origin && hostOnly(new URL(origin).hostname) !== host) return null;

    const base = String(config.APP_BASE_DOMAIN || "").toLowerCase();
    if (!base || host === base || !host.endsWith("." + base)) return null;

    const label = host.slice(0, -(base.length + 1));
    // Only a single leftmost label is a tenant host. `a.b.praxisls.com` is not
    // one, and guessing at it would attribute to a slug nobody owns.
    if (!label || label.includes(".")) return null;
    return label;
  } catch {
    return null;
  }
}

// text/plain too: the platform console served from the ops server reports
// across origins, and a plain-text body is the only kind sendBeacon can send
// there without a CORS preflight (doc/OPS_ADMIN_CONSOLE.md).
router.post("/client-errors", clientErrorLimiter, express.json({ limit: "64kb", type: ["application/json", "text/plain"] }), (req, res) => {
  // Answer first. Reporting is best-effort and must not hold the browser open
  // while a webhook round-trips.
  res.status(204).end();

  const b = req.body || {};
  if (fromBrowserExtension(b) || isBrowserNoise(b)) return;

  const message = str(b.message, 500) || "unknown client error";
  const err = new Error(message);
  err.name = str(b.name, 100) || "ClientError";
  err.stack = str(b.stack, 4000) || undefined;

  const detail = clampDetail(b.detail);
  const send = () => report(err, {
    origin: "browser",
    severity: severityFor(b),
    route: str(b.route, 300),
    tenant: tenantSlugFor(req),
    request_id: req.request_id,
    extra: {
      // render | window | unhandledrejection | boot | api | handled | shape |
      // unreachable | chunk | worker | push | socket | call | upload | diagnostic
      kind: str(b.kind, 40),
      // `surface` (tenant-app | platform-console | public-web | service-worker), set by each frontend's
      // reporting client so a console-only bug is filterable apart from a
      // tenant-app bug, per doc/ERROR_HANDLING.md §7. Deliberately clamped
      // to 40 chars: a hostile client could otherwise write a novel here.
      surface: str(b.surface, 40),
      component_stack: str(b.componentStack, 2000),
      user_agent: str(req.headers["user-agent"], 300),
      url: str(b.url, 500),
      app_release: str(b.release, 100),
      detail,
    },
  });

  // A robot that skipped a file of ours, or reads a page older than the files we
  // keep, is not a fault; any other missing file is, whoever noticed
  // (crawler-asset.service.js). Real visitors go straight on.
  const userAgent = req.headers["user-agent"];
  if (b.kind === "chunk" && isCrawler(userAgent)) {
    void crawlerSkippedIt({ kind: b.kind, detail, userAgent, host: req.headers.host, release: b.release }).then((skipped) => {
      if (!skipped) return send();
      logger.info({ route: str(b.route, 300), detail, user_agent: str(userAgent, 300) }, "a robot skipped a file this server delivers, or read a page older than the files we keep: not a fault");
      return undefined;
    });
    return;
  }

  // The app never starts on an address that is no organisation's and not ours:
  // its scripts are refused there on purpose (unknown-host.js). Only the page
  // that did not start is asked about; a missing script on a real host is filed.
  if (b.kind === "boot") {
    void belongsToNobody(b.url).then((nobody) => {
      if (!nobody) return send();
      logger.info({ url: str(b.url, 300), user_agent: str(userAgent, 300) }, "the app was opened on an address that belongs to no organisation, where it does not run: not a fault");
      return undefined;
    });
    return;
  }

  // "No answer" from a browser is a guess about our server, and our own record
  // can settle it (unreachable-spell.service.js). Everything else is filed as
  // it arrives, with no query in the way (see tenantSlugFor above).
  if (b.kind !== "unreachable") return void send();
  void wasTheirConnection({ detail, ip: req.ip }).then((theirs) => {
    if (!theirs) return send();
    logger.info(
      { tenant: tenantSlugFor(req), route: str(b.route, 300), detail },
      "a browser lost the server while others were being answered: that person's own connection, not a fault",
    );
    return undefined;
  });
});

module.exports = { router, isBrowserNoise, severityFor, clampDetail };
