/**
 * "A new build is downloaded and parked" — as a fact two different controls can
 * read, and one routine both of them can act on.
 *
 * WHY IT LEFT `components/pwa/pwa-updater.tsx`. That component owns the service
 * worker registration, so it owned the `needRefresh` flag too, and the only way
 * to reach the update was the toast it renders. A toast is a moment: it is
 * dismissible, it is easy to miss on a second monitor, and once it is gone the
 * staged build sits there with no route to it until the next poll happens to
 * fire again. The rail's refresh control is permanent, so it can carry the same
 * signal without expiring — but only if the signal is not locked inside one
 * component's state. Hence a tiny store: `PwaUpdater` publishes into it, anyone
 * subscribes.
 *
 * The toast is unchanged and stays the primary announcement. This is the
 * SECOND route to the same action, not a replacement for the first.
 *
 * ── WHY THIS FILE ALSO DETECTS THE UPDATE ───────────────────────────────────
 *
 * On a desktop the toast appeared within a second of a deploy. On a phone it
 * could take a logout, a login and a couple of reloads. Nothing about the
 * phone was different except its lifecycle, and the lifecycle walks straight
 * into two blind spots in workbox-window (7.4, which vite-plugin-pwa drives):
 *
 *   1. IT ONLY LOOKS FOR A PARKED BUILD, NEVER A DOWNLOADING ONE. At
 *      registration it checks `registration.waiting` and then starts listening
 *      for `updatefound`. A phone relaunches the app far more often than a
 *      desktop reloads a tab — Android discards a backgrounded PWA to reclaim
 *      memory, and coming back is a fresh page load. That navigation makes the
 *      browser check for a new service worker by itself, so on a phone the new
 *      build is routinely found WHILE THE PAGE IS STILL LOADING: `updatefound`
 *      has already fired before anything listens, and the worker is
 *      `installing`, not `waiting`, when the check happens. Missed, and never
 *      re-examined — `registration.update()` then compares against that same
 *      worker and finds nothing new. The toast arrives on the NEXT page load,
 *      which on an installed app with no reload button means signing out and
 *      back in. That is the report, exactly.
 *
 *   2. IT STOPS LISTENING AFTER THE FIRST UPDATE IT CALLS "EXTERNAL" — any
 *      `updatefound` more than 60s after registration. It then removes its own
 *      listener, so the second deploy in the life of one page is silent. A
 *      desktop tab rarely lives through two deploys; an installed phone app
 *      routinely does.
 *
 * So the registration is watched HERE, directly: its `installing` and
 * `waiting` workers are inspected when we first get hold of it and after every
 * check, `updatefound` is listened to for the life of the page, and a check is
 * made whenever the app comes back into view — launch, resume, bfcache restore,
 * reconnect, a pull-to-refresh — rather than only on a five-minute timer that a
 * phone freezes the moment the screen turns off. The plugin's own `onNeedRefresh`
 * still reports into the same store; this is the net under it, not a rival.
 *
 * A BUILD IS ANNOUNCED WHEN IT HAS FINISHED DOWNLOADING, NOT WHEN IT IS FOUND.
 * It used to be the other way round, to close the gap between a deploy and the
 * toast. But the precache is several megabytes — a second on office broadband,
 * half a minute on a phone — and announcing early only moved that wait to AFTER
 * the click: "Updating…" sat there for seconds while the download finished, on
 * desktop and mobile alike, which reads as a stalled button. Silence before the
 * toast costs nobody anything (they do not know a deploy happened); a stall
 * after a click is the product not doing what it was told. So the toast means
 * "ready", and a click on it reloads at once.
 *
 * The finding half of the fix above still matters: a build found while the page
 * was loading is TRACKED from the moment we see it, so it is announced the
 * instant it parks rather than on the next page load.
 */
import * as React from "react";
import { activity } from "./activity";
import { probeNow } from "./connection";

/*
 * NOTHING RELOADS THE PAGE DURING A CALL (owner, 29/12/2026).
 *
 * An update pressed in ANOTHER window reaches this one too: the new worker
 * claims every tab, and the plugin (its `controlling` listener, in
 * vite-plugin-pwa's register script) answers by reloading. On a call that hung
 * up on two people, and nobody had touched this window. So the change of worker
 * is heard here first, kept from everybody else, and answered with the same
 * reload once the call is over.
 */
if (typeof navigator !== "undefined") {
  navigator.serviceWorker?.addEventListener?.("controllerchange", (e) => {
    if (!activity.onCall()) return;
    e.stopImmediatePropagation();
    reloadAfterCall();
  }, { capture: true });
}

/** One reload, however many things asked for it while the call was on. */
let reloadWaiting = false;
function reloadAfterCall(): void {
  if (reloadWaiting) return;
  reloadWaiting = true;
  activity.afterCall(() => {
    reloadWaiting = false;
    window.location.reload();
  });
}

let updateReady = false;
let applying = false;
const listeners = new Set<() => void>();

function emit() {
  listeners.forEach((l) => l());
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The store's raw setter. The app reports through `reportStagedBuild` and the
 *  registration watch below; this stays exported for tests and for them. */
export function setUpdateReady(ready: boolean): void {
  if (updateReady === ready) return;
  updateReady = ready;
  emit();
}

export function isUpdateReady(): boolean {
  return updateReady;
}

export function isApplyingUpdate(): boolean {
  return applying;
}

/** A new build is staged and waiting to take over this tab. */
export function useUpdateReady(): boolean {
  return React.useSyncExternalStore(subscribe, isUpdateReady, isUpdateReady);
}

/** An apply is in flight — the reload is coming, so decline further clicks. */
export function useApplyingUpdate(): boolean {
  return React.useSyncExternalStore(
    subscribe,
    isApplyingUpdate,
    isApplyingUpdate,
  );
}

/* ── Detection ──────────────────────────────────────────────────────────── */

/** The registration being watched — the page has exactly one. */
let registration: ServiceWorkerRegistration | null = null;
let watchedRegistrations = new WeakSet<ServiceWorkerRegistration>();
let trackedWorkers = new WeakSet<ServiceWorker>();
/** The build the user said "not now" to. A re-check that finds the SAME worker
 *  must not bring the toast straight back; a newer build is a new question. */
let dismissedWorker: ServiceWorker | null = null;
/**
 * Another window applied a build and it claimed this one too (clientsClaim),
 * so the code running HERE is now older than the worker serving it — its lazy
 * chunks name files the deploy removed. The toast has to stay until a reload,
 * whatever later happens to any other download.
 */
let handedOver = false;

/**
 * Is `worker` a new build for a page that already has one?
 *
 * Only if some OTHER worker is active. Asking `registration.waiting` is not
 * enough: on a first install the worker passes through `installed` — with
 * `waiting` set to it — on its way straight to activating, and that moment is
 * "ready to work offline", never "new version available".
 */
function isNewBuild(r: ServiceWorkerRegistration, worker: ServiceWorker) {
  return !!r.active && r.active !== worker;
}

/**
 * Announce `worker` — but only once it has finished downloading. A worker that
 * is still `installing` is tracked (see `track`) and staged by its own
 * `statechange` to `installed`, so the toast only ever offers a build that can
 * take over the moment it is clicked.
 */
function stage(r: ServiceWorkerRegistration, worker: ServiceWorker) {
  if (worker.state !== "installed") return;
  if (!isNewBuild(r, worker) || worker === dismissedWorker) return;
  setUpdateReady(true);
}

/**
 * A worker went `redundant`. Either it was a parked build that a newer one has
 * just replaced — still an update, so the toast stays — or it was activated or
 * discarded some other way, and the build we announced is no longer there to
 * hand over to.
 *
 * Deferred, because the registration's own `waiting` / `installing`
 * attributes are updated by tasks queued alongside the `statechange` that
 * brought us here: read in the same task, they can still name the worker that
 * has just died.
 */
function settle(r: ServiceWorkerRegistration) {
  window.setTimeout(() => {
    if (applying || handedOver) return;
    const w = r.waiting;
    const pending =
      !!w && w.state === "installed" && w !== dismissedWorker && isNewBuild(r, w);
    if (!pending) setUpdateReady(false);
  }, 250);
}

function track(r: ServiceWorkerRegistration, worker: ServiceWorker | null) {
  if (!worker || trackedWorkers.has(worker)) return;
  trackedWorkers.add(worker);
  stage(r, worker);
  if (typeof worker.addEventListener !== "function") return;
  worker.addEventListener("statechange", () => {
    if (worker.state === "installed") stage(r, worker);
    else if (worker.state === "redundant") settle(r);
  });
}

function inspect(r: ServiceWorkerRegistration) {
  track(r, r.waiting);
  track(r, r.installing);
}

/**
 * Watch a registration for new builds, for the life of the page.
 *
 * Idempotent — `PwaUpdater` hands over the registration twice (once as soon as
 * the page can ask the browser for it, once when workbox-window has finished
 * registering), and both are the same object.
 */
export function watchRegistration(r: ServiceWorkerRegistration): void {
  registration = r;
  if (!watchedRegistrations.has(r)) {
    watchedRegistrations.add(r);
    if (typeof r.addEventListener === "function")
      r.addEventListener("updatefound", () => inspect(r));
  }
  inspect(r);
}

/**
 * The plugin's `onNeedRefresh` — "a build is waiting". Goes through the same
 * dismissal rule as everything else, so a toast the user closed is not
 * re-opened by the plugin catching up with the build they closed it on.
 */
export function reportStagedBuild(): void {
  const parked = registration?.waiting ?? null;
  if (parked && parked === dismissedWorker) return;
  setUpdateReady(true);
}

/** "Not now" — hides the toast and the rail's dot until a NEWER build appears. */
export function dismissUpdate(): void {
  dismissedWorker =
    registration?.waiting ?? registration?.installing ?? dismissedWorker;
  setUpdateReady(false);
}

/* ── Registering again ──────────────────────────────────────────────────── */

/** What the plugin registers (vite.config.ts), asked for again by its own name. */
const WORKER_URL = "/sw.js";
/** The waits before the second, third and fourth try. */
const REGISTER_RETRY_MS = [5_000, 15_000, 40_000];
/** The wait before asking again whether the server is there at all. */
const REGISTER_WAIT_MS = 30_000;

/** Chrome and Edge say the first, Safari the second. */
const COULD_NOT_FETCH = /fetching the script|load failed/i;

/** Is the worker's file there, and a script, when the page asks for it itself? */
async function workerIsServed(): Promise<boolean> {
  try {
    const res = await fetch(WORKER_URL, { cache: "no-store" });
    return res.ok && /javascript/i.test(res.headers.get("content-type") || "");
  } catch {
    /* @silent:teardown — it did not arrive, which is the answer */
    return false;
  }
}

/**
 * The page's first registration of its service worker failed: try again.
 *
 * THE FAILURE (fault 2c359231, back 22/12/2026, a minute after an update went
 * live). The plugin registers once per page. One dropped download of `sw.js`
 * ("An unknown error occurred when fetching the script") left that page with no
 * offline copy, no install and no notifications until its next reload, and
 * filed a fault for a hiccup the next try would have passed.
 *
 * Every try is made right after the server has answered `/api/health`, so a
 * device with no network spends none of them, and `giveUp` is called only when
 * the worker's file fails three more times while the server is there.
 *
 * THAT WAS NOT PROOF THAT IT WAS OURS (the same fault, back 24/12/2026). The
 * browser was one built into a desktop app, which refuses every worker, so no
 * number of tries could pass. So two more questions decide it:
 *   · `register()` giving nothing back is a browser with workers switched off;
 *   · when the browser says it could not fetch the file, the page fetches it.
 *     It arrives: the browser refused it, nothing of ours is broken. It does
 *     not: `giveUp`, as before.
 * Any other reason (the worker threw, the wrong type of file) is always ours.
 */
export function registerAgain(giveUp: (err: unknown) => void): void {
  let tries = 0;
  const refused = () => console.info("[pwa] this browser does not allow a service worker: no offline copy and no notifications here");
  const later = (ms: number) => window.setTimeout(() => void attempt(), ms);
  const attempt = async () => {
    if (!(await probeNow())) {
      later(REGISTER_WAIT_MS);
      return;
    }
    try {
      const r = (await navigator.serviceWorker.register(WORKER_URL, { scope: "/" })) as ServiceWorkerRegistration | undefined;
      if (!r) return refused();
      watchRegistration(r);
      void checkForUpdate();
    } catch (err) {
      tries += 1;
      if (tries < REGISTER_RETRY_MS.length) later(REGISTER_RETRY_MS[tries]);
      else if (COULD_NOT_FETCH.test(String((err as Error)?.message)) && (await workerIsServed())) refused();
      else giveUp(err);
    }
  };
  later(REGISTER_RETRY_MS[0]);
}

/* ── Checking ───────────────────────────────────────────────────────────── */

/**
 * How often a visible page asks for a new build, when nothing else has.
 *
 * `registerType: "prompt"` announces a new build only when one is DETECTED,
 * and the browser checks by itself only on a navigation — which a single-page
 * app, left open all day, never makes. Five minutes keeps a long-lived tab
 * within one coffee break of a deploy at one small request per check. It is
 * the floor, not the mechanism: the checks that matter on a phone are the
 * ones fired when the app comes back into view (see `startUpdateWatch`),
 * because a phone freezes this timer as soon as the screen goes off.
 */
const POLL_MS = 5 * 60_000;

/**
 * The floor between AUTOMATIC checks. Focus and visibility both fire on one
 * alt-tab, and a desktop user switching windows fires them all day; overlapping
 * `update()` calls against one registration are one of the ways it lands in an
 * invalid state. A person asking — a pull-to-refresh — is not rate-limited.
 */
const MIN_GAP_MS = 10_000;

/**
 * How long one check may take before it is presumed wedged.
 *
 * The in-flight latch used to be released only when `update()` settled. A
 * phone that froze the page mid-request could leave that promise pending for
 * good, and a latch that never releases turned every later check into a no-op
 * for the life of the page — a quiet way to never see a deploy again.
 */
const CHECK_TIMEOUT_MS = 20_000;

let inFlight: Promise<void> | null = null;
let inFlightSince = 0;
let lastCheck = 0;

/**
 * Ask the browser to re-fetch the service worker and, if it changed, start the
 * update lifecycle — then look at what the registration holds, rather than
 * trusting that an event will arrive to say so.
 *
 * Never throws. `update()` REJECTS (`InvalidStateError`) whenever the
 * registration is no longer usable — superseded, site data cleared, a previous
 * update mid-lifecycle — and a failed CHECK is benign by construction: the next
 * one simply tries again. A floating rejection here used to be reported as an
 * application error seven times a day.
 */
export function checkForUpdate({
  force = false,
}: { force?: boolean } = {}): Promise<void> {
  if (typeof navigator === "undefined" || !navigator.serviceWorker)
    return Promise.resolve();
  // Offline: the request would only fail. `online` fires a forced check.
  if (navigator.onLine === false) return Promise.resolve();

  const now = Date.now();
  if (inFlight && now - inFlightSince < CHECK_TIMEOUT_MS) return inFlight;
  if (!force && now - lastCheck < MIN_GAP_MS) return Promise.resolve();
  lastCheck = inFlightSince = now;

  const run = (async () => {
    const r =
      registration ??
      (await navigator.serviceWorker.getRegistration().catch(() => undefined)) ??
      null;
    if (!r) return;
    watchRegistration(r);
    if (typeof r.update === "function") {
      await Promise.race([
        r.update().catch(() => {
          /* benign — the app is fine, the next check retries */
        }),
        new Promise((resolve) => window.setTimeout(resolve, CHECK_TIMEOUT_MS)),
      ]);
    }
    // `update()` resolves once a new worker is INSTALLING — before its install
    // event has run — so this is where a build found by our own check starts
    // being tracked, whether or not `updatefound` reached a listener. It is
    // announced when it parks.
    inspect(r);
  })().finally(() => {
    if (inFlight === run) inFlight = null;
  });
  inFlight = run;
  return run;
}

let watchers = 0;
let stopTriggers: (() => void) | null = null;

/**
 * Start checking at the moments a phone actually gives us, and look at the
 * registration NOW rather than when workbox-window gets round to it.
 *
 * Returns a stop function (reference-counted, so a remount does not stack a
 * second set of listeners). The app never calls it — `PwaUpdater` lives as
 * long as the page — but tests do.
 */
export function startUpdateWatch(): () => void {
  if (typeof window === "undefined" || !("serviceWorker" in navigator))
    return () => {};

  watchers += 1;
  if (watchers === 1) {
    const onVisible = () => {
      if (document.visibilityState === "visible") void checkForUpdate();
    };
    // A page restored from the back/forward cache fires `pageshow` and no
    // `visibilitychange` — and it is exactly the page most likely to be stale.
    const onPageShow = (e: PageTransitionEvent) => {
      if (e.persisted) void checkForUpdate({ force: true });
    };
    const onFocus = () => void checkForUpdate();
    const onOnline = () => void checkForUpdate({ force: true });
    const timer = window.setInterval(onVisible, POLL_MS);

    // Control changing hands when WE did not ask for it. The first install
    // claims an uncontrolled page too, so only a page that already HAD a
    // controller is stale afterwards.
    const sw = navigator.serviceWorker;
    let hadController = !!sw.controller;
    const onControllerChange = () => {
      const was = hadController;
      hadController = true;
      if (!was || applying) return;
      if (sw.controller && sw.controller === dismissedWorker) return;
      handedOver = true;
      setUpdateReady(true);
    };

    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("pageshow", onPageShow);
    window.addEventListener("focus", onFocus);
    window.addEventListener("online", onOnline);
    sw.addEventListener("controllerchange", onControllerChange);
    stopTriggers = () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("pageshow", onPageShow);
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("online", onOnline);
      sw.removeEventListener?.("controllerchange", onControllerChange);
    };

    // The launch check. `getRegistration()` answers from the browser's own
    // records without registering anything, so this is not waiting on the
    // workbox-window chunk to download — which on a phone is precisely the
    // window in which the navigation's own update check finds the new build.
    void checkForUpdate({ force: true });
  }

  let stopped = false;
  return () => {
    if (stopped) return;
    stopped = true;
    watchers -= 1;
    if (watchers === 0) {
      stopTriggers?.();
      stopTriggers = null;
    }
  };
}

/* ── Applying ───────────────────────────────────────────────────────────── */

/**
 * Ask the RUNNING worker to drop its background download (public/sw-warm.js).
 *
 * A browser hands over to a new worker only once the old one has finished what
 * it is doing, and the old one could be fetching the rest of its build for
 * minutes. The hand-over missed the backstop below and the page reloaded into
 * the version it was leaving: "I press Update and nothing changes".
 */
function stopWarming(reg: ServiceWorkerRegistration | undefined): void {
  reg?.active?.postMessage({ type: "PRAXIS_WARM_STOP" });
}

/** How long to wait for a PARKED build to take control before reloading anyway. */
const TAKEOVER_BACKSTOP_MS = 1500;

/**
 * Apply the staged update.
 *
 * We drive this ourselves instead of calling vite-plugin-pwa's
 * `updateServiceWorker()`, because that path has two ways to do NOTHING AT ALL
 * on a click — both of which shipped as a dead button:
 *
 *   1. workbox-window's `messageSkipWaiting()` is
 *          if (this._registration && this._registration.waiting) { ...post... }
 *      — a silent no-op when `waiting` is null. No error, no reload, no
 *      feedback. Clicking again does nothing again, forever.
 *
 *   2. The reload itself is gated on `if (event.isUpdate)`, and `isUpdate` is
 *      latched ONCE at registration as `Boolean(navigator.serviceWorker
 *      .controller)`. A hard refresh (Ctrl+F5) BYPASSES the service worker, so
 *      the page loads uncontrolled, `controller` is null, `isUpdate` is false —
 *      and the reload line never runs. That is a trap with a latch:
 *      hard-refreshing to escape a stuck banner is exactly what guarantees the
 *      NEXT click is dead too.
 *
 * So: resolve the registration fresh (never a stale reference), talk to the
 * waiting worker directly, reload on `controllerchange` with no `isUpdate`
 * condition — and, above all, guarantee the call always ends in a reload, and
 * promptly. A control that sometimes does nothing is the bug being fixed here;
 * a control that does something only after ten silent seconds is the same bug
 * as far as the person pressing it can tell.
 *
 * It NEVER waits on a download. The toast is only raised for a build that has
 * finished downloading (see `stage`), so the normal path is a parked worker
 * that takes over in milliseconds. Anything else — a worker still installing,
 * nothing staged at all — reloads straight away: if a newer build is still on
 * its way, it will be announced again when it is ready, which is better than a
 * button that sits on "Updating…" for up to a minute. That wait shipped, and it
 * is what "I click update and nothing happens for seconds" was.
 */
export function applyPendingUpdate(): void {
  if (applying) return;
  applying = true;
  emit();

  let reloaded = false;
  const reload = () => {
    if (reloaded) return;
    reloaded = true;
    reloadAfterCall();
  };

  const sw = navigator.serviceWorker;
  if (!sw) {
    reload();
    return;
  }

  // The real path: the new worker activates, claims this tab (clientsClaim in
  // vite.config.ts is what makes it claim an UNCONTROLLED tab — the post-
  // Ctrl+F5 case above), and we reload the moment control changes hands.
  sw.addEventListener("controllerchange", reload, { once: true });

  // Backstop. If control never changes — a worker wedged mid-lifecycle, a
  // browser that swallows the message — reload anyway rather than leave the
  // user pressing a control that does nothing. Worst case they get the same
  // version back and the toast returns; that is still strictly better than
  // silence.
  window.setTimeout(reload, TAKEOVER_BACKSTOP_MS);

  sw.getRegistration()
    .then((reg) => {
      const parked = reg?.waiting;
      // Nothing parked: either the new build already controls this tab
      // (another window applied it) and this tab is just running old code, or
      // there is nothing ready to hand over to. A plain reload is right either
      // way — and it is immediate.
      if (!parked) return reload();

      // Installed and parked: tell it to take over now. A worker that reaches
      // `activating` is already the registration's active worker, and a
      // navigation made from here on is served by it — so that is as good a
      // signal to reload as `controllerchange`, whichever comes first.
      parked.addEventListener?.("statechange", () => {
        if (parked.state === "activating" || parked.state === "activated")
          reload();
      });
      stopWarming(reg);
      parked.postMessage({ type: "SKIP_WAITING" });
    })
    .catch(() => reload());
}

/** How long a stale-chunk recovery waits for the newest build before reloading anyway. */
const NEWEST_BUILD_BACKSTOP_MS = 8000;

/**
 * Reload onto the NEWEST build, for a tab that asked for code an update has
 * since replaced (chunk-reload.ts).
 *
 * A plain reload is not enough, and that is what "A screen's code would not
 * load, even after a reload" was (22 times in the week to 16/12/2026): the tab
 * is controlled by the service worker of the build it opened with, and that
 * worker answers the reload with the SAME old shell, naming the same files
 * that are gone. So this first asks the server for the newest worker, lets it
 * finish installing, tells it to take over, and reloads once it has, or after
 * a short backstop, so a wedged worker never leaves the person waiting.
 */
export function reloadIntoNewestBuild(): void {
  let reloaded = false;
  const reload = () => {
    if (reloaded) return;
    reloaded = true;
    reloadAfterCall();
  };
  const sw = navigator.serviceWorker;
  if (!sw) {
    reload();
    return;
  }
  window.setTimeout(reload, NEWEST_BUILD_BACKSTOP_MS);
  sw.addEventListener("controllerchange", reload, { once: true });

  const handOver = (reg: ServiceWorkerRegistration) => {
    const next = reg.waiting || reg.installing;
    // Nothing newer than what runs: the running worker already holds the
    // newest shell, so a plain reload lands on it.
    if (!next) return reload();
    const step = () => {
      if (next.state === "installed") {
        stopWarming(reg);
        next.postMessage({ type: "SKIP_WAITING" });
      } else if (next.state === "activating" || next.state === "activated") reload();
      else if (next.state === "redundant") reload();
    };
    next.addEventListener?.("statechange", step);
    step();
  };

  sw.getRegistration()
    .then((reg) => {
      if (!reg) return reload();
      // Ask for the newest worker first; if the check itself fails (offline),
      // hand over whatever is already waiting.
      return reg.update().then(
        () => handOver(reg),
        () => handOver(reg),
      );
    })
    .catch(() => reload());
}

/** Test seam: drop the module's state between cases. Not used by the app. */
export function __resetPwaUpdate(): void {
  updateReady = false;
  applying = false;
  listeners.clear();
  registration = null;
  watchedRegistrations = new WeakSet();
  trackedWorkers = new WeakSet();
  dismissedWorker = null;
  handedOver = false;
  inFlight = null;
  inFlightSince = 0;
  lastCheck = 0;
  stopTriggers?.();
  stopTriggers = null;
  watchers = 0;
}
