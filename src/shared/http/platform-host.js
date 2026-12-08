/**
 * What the PLATFORM's own hosts serve (audit of 08/12/2026, Q8; lead's
 * decision of the same day).
 *
 * The apex (praxisls.com), www and api.* used to fall through to the staff app.
 * It then asked for its branding, maintenance banner and device with no tenant
 * in the host, and got 400 WRONG_HOST: 53 + 53 + 32 + 14 + 14 a fortnight,
 * every one a stranger or a probe opening a screen that could never work.
 *
 * Now:
 *   apex      a small static page: the platform's name and one sentence, in
 *             English and French, telling a person to sign in at their
 *             company's own Praxis address. No app, no API call, no contact
 *             details. Every other page path comes back to it.
 *   www.*     301 to the apex, path kept.
 *   api.*     /api only; anything else is a plain 404.
 *
 * Unchanged on every host: /api/* (health checks, the probes, the standby's
 * role URL, the mail OAuth callback and passkeys all live there), /media,
 * /.well-known and the SEO files. Unchanged entirely: the admin console host,
 * main-server.*, every tenant subdomain and every tenant's own domain.
 */

"use strict";

/** Paths every host keeps answering exactly as before. */
const PASS = /^\/(api|media)(\/|$)|^\/\.well-known\/|^\/(robots\.txt|sitemap\.xml|favicon\.ico)$/;

const hostOf = (req) => String((req.headers && req.headers.host) || "").toLowerCase().split(":")[0];

const PAGE = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>Praxis LS</title>
<style>
  :root { color-scheme: light dark; }
  body { margin: 0; min-height: 100vh; display: grid; place-items: center; font: 16px/1.5 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; background: #f6f7f9; color: #1c2430; }
  main { max-width: 32rem; padding: 2rem 1.5rem; text-align: center; }
  h1 { font-size: 1.5rem; margin: 0 0 1rem; letter-spacing: 0.01em; }
  p { margin: 0.5rem 0; }
  p[lang="fr"] { color: #4a5565; }
  @media (prefers-color-scheme: dark) { body { background: #12161c; color: #e6e9ee; } p[lang="fr"] { color: #a7b0bd; } }
</style>
</head>
<body>
<main>
<h1>Praxis LS</h1>
<p>Sign in at your company's own Praxis address.</p>
<p lang="fr">Connectez-vous à l'adresse Praxis de votre entreprise.</p>
</main>
</body>
</html>
`;

/** The page's own policy: it runs nothing and loads nothing. */
const PAGE_CSP = "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

/**
 * @param {{ baseDomain: string, consoleHost?: string }} opts
 * @returns {import("express").RequestHandler}
 */
function platformHostGate({ baseDomain, consoleHost = "" }) {
  const apex = String(baseDomain || "").toLowerCase();
  const www = `www.${apex}`;
  const api = `api.${apex}`;
  const console_ = String(consoleHost || "").toLowerCase();

  return function platformHost(req, res, next) {
    if (!apex || apex === "localhost") return next();
    const host = hostOf(req);
    if (host !== apex && host !== www && host !== api) return next();
    if (console_ && host === console_) return next();
    if (PASS.test(req.path)) return next();

    if (host === www) {
      return res.redirect(301, `https://${apex}${req.originalUrl || "/"}`);
    }
    if (host === api) {
      return res.status(404).json({ error: { code: "NOT_FOUND", message: "This address serves the API only." } });
    }
    // The apex.
    if (req.method !== "GET" && req.method !== "HEAD") {
      return res.status(404).json({ error: { code: "NOT_FOUND", message: "Not found." } });
    }
    if (req.path !== "/") return res.redirect(302, "/");
    res.set({
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "public, max-age=300",
      "Content-Security-Policy": PAGE_CSP,
    });
    return res.status(200).send(PAGE);
  };
}

module.exports = { platformHostGate, PAGE };
