"use strict";
/* global window */
/**
 * Where a training video finds its browser (doc/TRAINING_VIDEOS.md §1).
 *
 * Playwright is not a dependency of the backend, so it is looked for where a session has it: on
 * the module path (a cloud session installs it globally), then in the client's own toolchain
 * (`client/node_modules`, where the layout gate's copy lives). Chromium is the image's own, never
 * Playwright's download: `PRAXIS_CHROMIUM`, else the first of the usual cloud paths that exists.
 */
const fs = require("node:fs");
const path = require("node:path");

function playwright() {
  for (const from of ["playwright", path.resolve(__dirname, "../../client/node_modules/playwright")]) {
    try {
      return require(from);
    } catch {
      /* try the next place */
    }
  }
  throw new Error("Playwright is not installed: run `npm ci` in client/ (doc/TRAINING_VIDEOS.md §1).");
}

function chromiumPath() {
  const wanted = [process.env.PRAXIS_CHROMIUM, process.env.CHROME_BIN, process.env.PUPPETEER_EXECUTABLE_PATH, "/opt/pw-browsers/chromium"];
  return wanted.find((p) => p && fs.existsSync(p)) || undefined;
}

/** A Chromium, headless, with `args` and any other launch options. */
function launch(options = {}) {
  return playwright().chromium.launch({ executablePath: chromiumPath(), ...options });
}

/**
 * The flags that point a filming browser at THIS machine while every address reads as the tenant's own
 * (`origin`, e.g. http://smartls.praxisls.com), for the videos and the Help Center's pictures alike.
 *
 * EVERY PORT of the tenant's host, not only the page's. The origin is treated as secure (passkeys, the
 * clipboard and Web Locks need a secure context), so Chromium upgrades the app's live socket from ws:// to
 * wss://, port 443. Mapping only port 80 sent that socket out through the network to the DEPLOYED tenant,
 * which refused this copy's token (INVALID_TOKEN); the app then refreshed its session on every retry, and a
 * refresh cut short by the shot's first page load presented a rotated token and ended the session
 * (doc/TRAINING_VIDEOS.md §7, 15/12/2026). Mapped here, the socket stays on this machine and simply fails.
 */
function localArgs(origin, port, env = process.env) {
  const host = new URL(origin);
  // Without a port the first rule is not one, and Chromium then finds the name on the network: the deployed site.
  if (!Number(port)) throw new Error("localArgs needs the port the app listens on, on this machine");
  // A machine whose outbound traffic goes through a proxy (a cloud session's HTTPS_PROXY) sends wss:// to
  // the proxy, which resolves the name itself, past the rule above: the tenant's host bypasses it.
  const proxy = env.HTTPS_PROXY || env.https_proxy;
  return [
    `--host-resolver-rules=MAP ${host.hostname} 127.0.0.1:${port}`,
    `--unsafely-treat-insecure-origin-as-secure=${host.origin}`,
    ...(proxy ? [`--proxy-server=${proxy}`, `--proxy-bypass-list=${host.hostname}`] : []),
  ];
}

/**
 * The videos and the Help pictures show Praxis in English. Since 24/12/2026 the sign-in page opens in the
 * company's Default Language, and so does Praxis for somebody who never picked one, so a filming browser
 * comes with EN pressed on it, as a person would press it (`pickSignInLang` in client/src/lib/i18n.ts).
 * The account keeps a language it already has: the cast's are put to English by `ensureCast` (ground.js).
 * Call it before the context's first page.
 */
const SIGN_IN_LANGUAGE_KEY = "praxis.lang.signin";

const inEnglish = (context) =>
  context.addInitScript((key) => {
    try {
      window.sessionStorage.setItem(key, "en");
      // A press is this person's only when it is recent, so it comes with its time.
      window.sessionStorage.setItem(`${key}.at`, String(Date.now()));
    } catch {
      /* storage unavailable: the page is then in the company's language, and the picture shows it */
    }
  }, SIGN_IN_LANGUAGE_KEY);

module.exports = { playwright, launch, chromiumPath, localArgs, inEnglish, SIGN_IN_LANGUAGE_KEY };
