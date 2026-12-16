/**
 * A release reaches an open app in seconds (APP-01, owner 10/12/2026).
 *
 * The owner's target: about 5 to 10 seconds after a release for an app that
 * is open, at once for one opened after it. The five-minute poll in
 * `pwa-update.ts` cannot do that, and a phone freezes it with the screen off.
 *
 * The app already holds a live connection to the server for chat and
 * notifications, and every deploy restarts the server, so every open app
 * reconnects within seconds of a release. On each connection the server says
 * which build it serves (`app:build`, src/realtime/index.js), named by the
 * entry script its index.html loads. This page knows its own entry script from
 * its own <script> tag. Different means stale: the service worker is asked to
 * fetch the new build at once, and the existing banner appears when it has the
 * start-up files (config/precache.ts). Nothing reloads under anyone's hands:
 * the person taps Update.
 */
import { checkForUpdate } from "./pwa-update";

/** The entry script this page was started from, e.g. "/assets/index-AbC123.js". */
export function runningBuild(doc: Document = document): string | null {
  const tags = Array.from(doc.querySelectorAll<HTMLScriptElement>('script[type="module"][src]'));
  for (const t of tags) {
    const src = t.getAttribute("src") || "";
    const path = src.replace(/^https?:\/\/[^/]+/, "");
    if (/\/assets\/[^/]+\.js$/.test(path)) return path;
  }
  return null;
}

/**
 * What to do with an `app:build` announcement. Returns true when it named a
 * build other than the one running, and the update check was started.
 */
export function onBuildAnnounced(
  payload: { build?: string | null } | null | undefined,
  running: string | null = runningBuild(),
  check: (o: { force: boolean }) => Promise<void> = checkForUpdate,
): boolean {
  const announced = payload?.build || null;
  // No built client on either side (development): nothing to compare.
  if (!announced || !running || announced === running) return false;
  void check({ force: true });
  return true;
}

/**
 * Ask the service worker to fetch the rest of this build (public/sw-warm.js).
 * It names the build this page RUNS, so the device keeps that build's screens
 * even after later deploys, for offline use (owner 16/12/2026: 7 days after a
 * tab on it last asked).
 */
export function askToWarm(nav: Navigator = navigator, build: string | null = runningBuild()): boolean {
  const sw = nav.serviceWorker;
  if (!sw || !sw.controller) return false;
  // A person who asked their browser to save data gets screens on demand only.
  const conn = (nav as Navigator & { connection?: { saveData?: boolean } }).connection;
  if (conn?.saveData) return false;
  sw.controller.postMessage(build ? { type: "PRAXIS_WARM", build } : { type: "PRAXIS_WARM" });
  return true;
}
