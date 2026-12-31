import { activity } from "./activity";
import { reportClientError } from "./error-reporting";
import { reloadIntoNewestBuild } from "./pwa-update";

/**
 * Recover from a stale build's chunk references.
 *
 * THE FAILURE. Every route in this app is lazy, and Vite fingerprints each chunk
 * (`index-CRdI1OP9.js`). A deploy replaces those files with new hashes and
 * deletes the old ones. Meanwhile the service worker registers with
 * `registerType: "prompt"` (vite.config.ts), so a tab that was open across the
 * deploy keeps serving the PREVIOUS index.html — which points at chunk names the
 * server no longer has — until the user clicks Reload on the update toast.
 *
 * So anyone who ignores that toast and then navigates to a screen they have not
 * visited yet gets "Failed to fetch dynamically imported module". The app looks
 * broken; nothing is broken; the HTML is simply out of date. It happens to every
 * user on every deploy, which is what makes it worth handling rather than
 * leaving to the error boundary.
 *
 * WHY RELOAD RATHER THAN RETRY. Retrying the import re-requests the same dead
 * URL, so it fails identically. Only a full reload fetches a fresh index.html
 * with the current hashes — which is exactly what the boundary's "Reload the
 * page" button does, just without making a user read an error first.
 *
 * WHY IT CANNOT LOOP. A reload is only attempted ONCE per session, recorded in
 * sessionStorage before navigating. If the very next load fails the same way,
 * the cause is not a stale build — the network is down, or an asset is genuinely
 * missing — and the error must reach the boundary where a human can see it. A
 * naive version of this is an infinite refresh loop on an offline device, which
 * is far worse than the error it replaces.
 *
 * THE LOOP IT HAD ANYWAY (audit 08/12/2026). main.tsx cleared the flag at BOOT,
 * before any lazy route had loaded. So a tab whose service worker kept serving
 * a stale index.html reloaded, booted, cleared the flag, failed the same chunk,
 * reloaded again: an endless loop, reported nowhere. Clearing on the next good
 * load does not help either, since a stale shell still loads the chunks it has
 * cached and would clear the flag between every failure.
 *
 * So the flag is a TIME, not a yes/no: one automatic reload per
 * `RETRY_WINDOW_MS`. A second stale chunk inside the window is not a stale
 * build any more and goes to the error boundary (which reports it); the next
 * deploy, hours later, recovers by itself again. Each reload is reported first,
 * at `notice`, so a deploy that strands people is visible as a count.
 */
const FLAG = "praxis.chunk-reloaded";
const RETRY_WINDOW_MS = 10 * 60_000;

/** Vite/browser wording for a chunk that will not load. Matched loosely because
 *  the phrasing differs across Chromium, Firefox and Safari, and a missed match
 *  means an unnecessary error screen. */
function isStaleChunkError(err: unknown): boolean {
  const msg =
    err instanceof Error ? `${err.name}: ${err.message}` : String(err);
  return (
    /Failed to fetch dynamically imported module/i.test(msg) ||
    /error loading dynamically imported module/i.test(msg) ||
    /Importing a module script failed/i.test(msg) ||
    /'text\/html' is not a valid JavaScript MIME type/i.test(msg) ||
    // Vite's own, when the screen's STYLESHEET is what would not load: the
    // script never gets a turn, and none of the wordings above appear.
    /Unable to preload CSS/i.test(msg)
  );
}

function alreadyTried(now = Date.now()): boolean {
  try {
    const at = Number(sessionStorage.getItem(FLAG));
    // An old "1" from a build before this change reads as long ago.
    return Number.isFinite(at) && at > 1 && now - at < RETRY_WINDOW_MS;
  } catch {
    // Private mode: no way to remember, so never reload — an unrecoverable
    // error screen beats a refresh loop the user cannot escape.
    return true;
  }
}

/** Note this automatic reload. False when it cannot be noted. */
function remember(): boolean {
  try {
    sessionStorage.setItem(FLAG, String(Date.now()));
    return true;
  } catch {
    /* @silent:storage — private mode: see alreadyTried. */
    return false;
  }
}

/** A reload is waiting for the call this tab is on to end. */
let waitingForCall = false;

/** Forget the last automatic reload. Not called at boot (see the header): the
 *  window expiring is what lets the next deploy recover. Kept for tests and
 *  for an explicit "Reload the page" a person clicks. */
export function clearChunkReloadFlag() {
  try {
    sessionStorage.removeItem(FLAG);
  } catch {
    /* @silent:storage — nothing to clear */
  }
}

/**
 * Wrap a dynamic import so a stale-build failure reloads instead of surfacing.
 * Any other error — a genuine bug in the module — passes straight through.
 */
export function withChunkReload<T>(load: () => Promise<T>): () => Promise<T> {
  return () =>
    load().catch((err) => {
      if (!isStaleChunkError(err)) throw err;
      const message = err instanceof Error ? err.message : String(err);
      // On a call, the reload is already waiting for its end: a second screen
      // that will not load meanwhile waits for the same one.
      if (waitingForCall) return new Promise<T>(() => {});
      if (alreadyTried()) {
        // Reloading did not fix it: not a stale build. The boundary shows it
        // and reports the render; this says WHY the reload was not tried.
        reportClientError({
          kind: "chunk",
          name: "ChunkLoadFailed",
          message: "A screen's code would not load, even after a reload",
          severity: "error",
          fatal: false,
          detail: { error: message.slice(0, 200), online: navigator.onLine },
        });
        throw err;
      }
      if (!remember()) throw err;
      // Not a fault (owner's decision, 10/12/2026, fault 47a11d6a): a tab
      // opened before an update asks for code the update replaced, and this
      // reload is the whole cure. What IS a fault, a reload that did not help,
      // is reported above as ChunkLoadFailed.
      console.info(`[chunk-reload] a newer version is live: reloading (${message.slice(0, 120)})`);
      // Onto the NEWEST build, not the same old shell (owner's choice,
      // 16/12/2026: reload to the new version). See reloadIntoNewestBuild.
      // During a call it waits in silence until the call is over (owner,
      // 29/12/2026): the screen goes on loading, and the two people go on
      // talking.
      waitingForCall = activity.onCall();
      activity.afterCall(() => {
        remember();
        reloadIntoNewestBuild();
      });
      // Never settles: the page is going away. Resolving or rejecting here would
      // let React render either the screen or the error boundary in the moments
      // before navigation, which flashes content the user should not see.
      return new Promise<T>(() => {});
    });
}
