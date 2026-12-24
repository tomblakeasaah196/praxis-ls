/**
 * Connection monitor — the app's single answer to "can we reach the server?".
 *
 * WHY THIS EXISTS. Before this, a network drop produced the worst possible
 * result in a system of record: `useList` threw, `errMsg` flattened the thrown
 * `TypeError` to the default branch, and the screen rendered a bare red
 * "Something went wrong." — the same four words shown for a genuine server bug.
 * The user could not tell a dead wifi from a dead API, nothing retried, and
 * anything typed into an open form was gone the moment they reloaded to find
 * out which it was.
 *
 * `navigator.onLine` IS NOT THAT ANSWER, and this deliberately does not trust
 * it as one. It reports whether the machine has *a* network interface up, so it
 * is `true` on a captive-portal hotel wifi, on a VPN that has dropped its
 * tunnel, and whenever the API itself is down while the internet is fine — all
 * three of which are exactly the cases the user is looking at an error for. It
 * is used here only as a FAST NEGATIVE (`onLine === false` really does mean
 * offline) and as a hint to probe sooner; the authoritative signal is whether a
 * real request to our own API completed.
 *
 * TWO INPUTS, ONE STATE:
 *   1. Every response the api-client receives calls `reportReachable()` — note
 *      that a 500 counts as reachable. The server answering "I'm broken" is
 *      proof the network is fine, and dressing a genuine server bug up as an
 *      internet problem sends the user to reboot their router over our bug.
 *   2. A fetch that REJECTS (no response at all) or a gateway status
 *      (`GATEWAY_DOWN`) calls `reportUnreachable()`.
 *
 * While unreachable it polls `/api/health` — liveness, unauthenticated, and
 * documented as touching no dependency, so the probe cannot itself fail for a
 * reason unrelated to connectivity (src/routes/health.js).
 *
 * @example  // read the state in a component
 * const { status, since } = useConnection();
 * if (status === "unreachable") return <ConnectionLost />;
 *
 * @example  // act once, on the transition back
 * React.useEffect(() => onReconnect(() => refetchEverything()), []);
 */
import * as React from "react";
import { reportClientError } from "./error-reporting";

export type ConnectionStatus = "online" | "unreachable";

/**
 * Gateway statuses that mean the request died in front of the app, not in it.
 *
 * 52x and 530 are Cloudflare's own: 520 unknown, 521 origin down, 522/523/524
 * timeouts, 525/526 TLS, 530 origin DNS. They were missing until 08/12/2026, so
 * a 521 during a restart read as a server bug instead of the connection screen.
 *
 * Here rather than in api-client.ts because the probe below needs it too: it
 * took ANY answer as "the server is back", so during a real outage nginx's own
 * 502 for `/api/health` flipped the app online every 5 seconds, sent the outbox
 * and every screen at a server that was down, and cut one long outage into
 * spells too short to report (22/12/2026).
 */
export const GATEWAY_DOWN = new Set([502, 503, 504, 520, 521, 522, 523, 524, 525, 526, 527, 530]);

export type ConnectionState = {
  status: ConnectionStatus;
  /** Epoch ms of the moment we went unreachable; null while online. */
  since: number | null;
  /** A probe is in flight right now — drives the "Checking…" affordance. */
  probing: boolean;
  /** Failed probes since going down. Drives the backoff and the copy. */
  attempts: number;
  /** Epoch ms the next automatic probe is due; null when none is scheduled. */
  nextProbeAt: number | null;
};

/**
 * Probe spacing, in ms, indexed by attempt count.
 *
 * The first six are the 5-second cadence the feature was specified with: a
 * blip is over in seconds and the user should not have to touch anything. After
 * half a minute it is not a blip, so it backs off — a laptop shut in a bag with
 * this tab open should not spend the afternoon firing a request every five
 * seconds into a dead network, which costs battery and, on a metered mobile
 * connection, the user's money.
 *
 * The backoff is short-circuited entirely by the `online` event and by the
 * manual Retry button, which are the two moments something actually changed.
 */
const BACKOFF_MS = [5_000, 5_000, 5_000, 5_000, 5_000, 5_000, 10_000, 20_000];
const MAX_BACKOFF_MS = 30_000;

/** A probe that has not answered in this long is a failed probe. */
const PROBE_TIMEOUT_MS = 8_000;

const delayFor = (attempts: number) => BACKOFF_MS[attempts] ?? MAX_BACKOFF_MS;

let state: ConnectionState = {
  status: "online",
  since: null,
  probing: false,
  attempts: 0,
  nextProbeAt: null,
};

const listeners = new Set<() => void>();
const reconnectListeners = new Set<() => void>();
let timer: ReturnType<typeof setTimeout> | null = null;
let installed = false;
let answeredAt: number | null = null;

/**
 * Epoch ms of the last answer the server gave to an ordinary request, or null
 * before the first. The live connection asks (comms-socket.ts): a failure of
 * its own is worth reporting only while the rest of the app gets through.
 */
export function lastAnsweredAt(): number | null {
  return answeredAt;
}

/**
 * What the current unreachable spell looked like, for its one report.
 *
 * THE BLIND SPOT (audit 08/12/2026). A spell of "can't reach the server" was
 * shown to the person and told to nobody: nginx logged 176 gateway errors on
 * 03/12 that the app never saw. This is how the browser tells us people could
 * not reach the app (owner's decision 3), once per spell, ON RECOVERY, with how
 * long it lasted and the last status, because only then are both known.
 *
 * Left out by the owner's noise list: a spell during which the DEVICE said it
 * was offline (their wifi, not our server), and blips too short to notice.
 */
/**
 * Shorter than this is an update going live, not an outage (owner's decision,
 * 10/12/2026, faults 14fbebaa and b871b40a): every deploy restarts the server,
 * open tabs lose it for a few seconds (8 s in the last one recorded), and the
 * app recovers by itself. Twenty-two of those were open as faults. A spell this
 * short is written to the browser's own console and opens no fault; a longer
 * one is reported exactly as before.
 */
export const REAL_OUTAGE_MS = 30_000;
const MIN_SPELL_MS = REAL_OUTAGE_MS;
/**
 * The longest a page that is RUNNING goes between two failures while the server
 * is out: the slowest probe spacing (MAX_BACKOFF_MS) plus a probe's own timeout,
 * with a little room. A longer gap means the page was not running in between: a
 * phone with its screen off, a frozen tab, a laptop asleep. The same rule, for
 * the same reason, as AWAKE_GAP_MS in comms-socket.ts.
 */
const AWAKE_GAP_MS = 45_000;

type Spell = {
  lastStatus: number | null;
  deviceOffline: boolean;
  /** The server was there and said its database was not. */
  databaseAway: boolean;
  /** The app's own requests that failed (a probe is not one). */
  failures: number;
  /**
   * The current run of failures seen by a page that was running and in view:
   * its first and its latest. Between the two the server is PROVEN out of
   * reach. The time until recovery is not: fault 14fbebaa came back three times
   * because the clock ran from the first failure to the moment the app noticed
   * the server was back, and a phone in a pocket notices only when it is taken
   * out. Every one of those was filed as an outage.
   */
  firstFailureAt: number | null;
  lastFailureAt: number | null;
};
const freshSpell = (): Spell => ({
  lastStatus: null,
  deviceOffline: false,
  databaseAway: false,
  failures: 0,
  firstFailureAt: null,
  lastFailureAt: null,
});
let spell: Spell = freshSpell();

const inView = () => typeof document === "undefined" || document.visibilityState !== "hidden";

/** Forget the current run: the next failure starts a new one. */
function restartRun(): void {
  spell.firstFailureAt = null;
  spell.lastFailureAt = null;
}

/** One more failure, a request's or a probe's, while nobody reached the server. */
function noteFailure(status?: number): void {
  if (typeof status === "number" && status > 0) spell.lastStatus = status;
  // What fails while nobody is looking is not what the person saw, and a
  // hidden page's timers and network are the browser's to slow or stop.
  if (!inView()) return;
  const now = Date.now();
  if (spell.lastFailureAt !== null && now - spell.lastFailureAt > AWAKE_GAP_MS) restartRun();
  spell.firstFailureAt ??= now;
  spell.lastFailureAt = now;
}

function reportSpell(): void {
  try {
    const s = spell;
    spell = freshSpell();
    if (s.deviceOffline || s.firstFailureAt === null || s.lastFailureAt === null) return;
    const ms = s.lastFailureAt - s.firstFailureAt;
    // The server follows its own database and files a lasting outage itself,
    // once: a report from every open tab would only say it again.
    if (ms < MIN_SPELL_MS || s.databaseAway) {
      console.info(`[connection] the server was out of reach for ${Math.round((Date.now() - s.firstFailureAt) / 1000)} s and came back`);
      return;
    }
    const gateway = s.lastStatus !== null;
    reportClientError({
      kind: "unreachable",
      name: "Unreachable",
      // Stable wording so every tab's report of one outage is ONE fault; the
      // length and the counts ride in `detail`.
      message: gateway
        ? `Server unreachable: gateway answered ${s.lastStatus}`
        : "Server unreachable: no answer",
      // A gateway status is our side for certain; "no answer" with the device
      // online is usually ours but can be the person's network, so it stays a
      // notice and never emails. The server's own nginx counts are the alarm.
      severity: gateway ? "warning" : "notice",
      fatal: false,
      detail: {
        duration_ms: ms,
        duration_s: Math.round(ms / 1000),
        // When it began, counted back from now: the server compares the spell
        // with its own record (unreachable-spell.service.js), and a phone's
        // clock can be minutes out.
        started_ms_ago: Date.now() - s.firstFailureAt,
        last_status: s.lastStatus,
        failed_requests: s.failures,
      },
    });
  } catch {
    /* @silent:teardown — reporting the spell must never block the recovery */
  }
}

function emit() {
  listeners.forEach((l) => l());
}

function set(next: Partial<ConnectionState>) {
  state = { ...state, ...next };
  emit();
}

function clearTimer() {
  if (timer) {
    clearTimeout(timer);
    timer = null;
  }
}

export function getConnection(): ConnectionState {
  return state;
}

export function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/**
 * Run `fn` on each transition from unreachable back to online.
 *
 * This is the hook the outbox and the query cache hang off: the moment the
 * server is answering again is the moment queued writes should go out and stale
 * screens should refetch. It does NOT fire on the first load while online —
 * only on a genuine recovery — so a listener can safely assume "we were just
 * down, and something may need re-doing".
 */
export function onReconnect(fn: () => void): () => void {
  reconnectListeners.add(fn);
  return () => reconnectListeners.delete(fn);
}

/**
 * The server answered. Any answer at all, including a 500.
 *
 * Cheap on purpose — this runs on every single successful response in the app,
 * so the common case is one timestamp, one comparison and a return.
 */
export function reportReachable(): void {
  answeredAt = Date.now();
  if (state.status === "online") return;
  reportSpell();
  clearTimer();
  set({
    status: "online",
    since: null,
    probing: false,
    attempts: 0,
    nextProbeAt: null,
  });
  reconnectListeners.forEach((fn) => {
    try {
      fn();
    } catch {
      /* @silent:teardown */
      // A listener that throws must not stop the others from being told the
      // connection is back — that would strand the outbox behind a broken
      // refetch, which is the failure this whole feature exists to prevent.
    }
  });
}

/**
 * Nothing answered. Starts the probe loop if it is not already running.
 *
 * Idempotent: a screen firing nine parallel requests (the finance hub does
 * exactly that) produces nine of these in the same tick, and they must add up
 * to ONE state transition and ONE probe loop, not nine.
 */
export function reportUnreachable(status?: number): void {
  spell.failures += 1;
  noteFailure(status);
  if (typeof navigator !== "undefined" && navigator.onLine === false) spell.deviceOffline = true;
  if (state.status === "unreachable") return;
  set({ status: "unreachable", since: Date.now(), attempts: 0 });
  schedule(0);
}

function schedule(attempts: number) {
  clearTimer();
  const delay = delayFor(attempts);
  set({ nextProbeAt: Date.now() + delay });
  timer = setTimeout(() => {
    void probe();
  }, delay);
}

/**
 * Ask `/api/health` whether the server is there.
 *
 * Resolves true when it answered, false otherwise. Safe to call at any time,
 * including while online (the manual Retry button does, to confirm rather than
 * assume). Concurrent calls share the in-flight probe rather than stacking.
 */
let inFlight: Promise<boolean> | null = null;

export function probeNow(): Promise<boolean> {
  return probe();
}

function probe(): Promise<boolean> {
  if (inFlight) return inFlight;
  clearTimer();
  set({ probing: true, nextProbeAt: null });
  // Snapshotted, so a probe cannot resurrect a verdict that a REAL request has
  // meanwhile disproved. Without this, a probe that times out a second after
  // `reportReachable()` flipped us back online drags the offline UI onto the
  // screen again — and fires every reconnect listener a second time on the
  // next success, which means the outbox flushes twice.
  const probedWhileDown = state.status === "unreachable";

  inFlight = healthCheck()
    .then(({ ok, status: probeStatus }) => {
      if (ok) {
        reportReachable();
      } else if (probedWhileDown && state.status === "unreachable") {
        noteFailure(probeStatus);
        const attempts = state.attempts + 1;
        set({
          status: "unreachable",
          since: state.since ?? Date.now(),
          probing: false,
          attempts,
        });
        schedule(attempts);
      }
      return ok;
    })
    .finally(() => {
      inFlight = null;
      // `reportReachable` already cleared `probing`; this covers the path where
      // the promise settled without going through either branch (a listener
      // throwing during the transition, say).
      if (state.probing) set({ probing: false });
    });

  return inFlight;
}

async function healthCheck(): Promise<{ ok: boolean; status?: number }> {
  // A fast negative: no interface up means there is nothing to probe, and
  // issuing the request anyway just burns a timeout before the same answer.
  if (typeof navigator !== "undefined" && navigator.onLine === false)
    return { ok: false };
  try {
    const res = await fetch(`/api/health?_=${Date.now()}`, {
      method: "GET",
      // The service worker never caches /api (only fonts are runtimeCached —
      // vite.config.ts), but a probe answered from ANY cache is a lie by
      // construction, so this says so explicitly rather than relying on that
      // staying true.
      cache: "no-store",
      headers: { "Cache-Control": "no-cache" },
      signal: timeoutSignal(PROBE_TIMEOUT_MS),
    });
    // A 500 from our own liveness endpoint still proves the round trip completed.
    // The question this asks is "is the server reachable", not "is it healthy" —
    // `/api/health/ready` is the endpoint for the second question, and using it
    // here would keep the user on the offline screen during a Postgres blip
    // when the app can in fact still serve most of what they were doing.
    // A GATEWAY status proves the opposite: something in front of the app
    // answered because the app did not (see GATEWAY_DOWN).
    if (GATEWAY_DOWN.has(res.status)) return { ok: false, status: res.status };
    // The server is there and knows its database is not (health.js). Nothing
    // would load, so "back" would clear the screen only to show it again.
    if (await databaseAway(res)) {
      spell.databaseAway = true;
      return { ok: false };
    }
    return { ok: res.status > 0 };
  } catch {
    return { ok: false };
  }
}

async function databaseAway(res: Response): Promise<boolean> {
  try {
    return ((await res.json()) as { database?: string } | null)?.database === "away";
  } catch {
    /* @silent:parse — an answer that is not our JSON says nothing about the database */
    return false;
  }
}

/**
 * `AbortSignal.timeout` with a fallback.
 *
 * The static method is Safari 16+/Chrome 103+, which the browser support target
 * covers — but this module is also imported by the vitest suite under jsdom,
 * where it has been missing in some versions, and a probe helper that throws on
 * import would take the whole app down at boot rather than degrade.
 */
function timeoutSignal(ms: number): AbortSignal | undefined {
  if (
    typeof AbortSignal !== "undefined" &&
    typeof AbortSignal.timeout === "function"
  ) {
    return AbortSignal.timeout(ms);
  }
  if (typeof AbortController === "undefined") return undefined;
  const c = new AbortController();
  setTimeout(() => c.abort(), ms);
  return c.signal;
}

/**
 * Wire the browser's own connectivity events. Call once, at boot.
 *
 * `offline` is trusted as an immediate negative (see the header — the false
 * case is the reliable one). `online` is NOT trusted as a positive: it fires
 * when an interface comes up, which on hotel wifi is several seconds before
 * anything can actually route. So it triggers an immediate probe instead of an
 * immediate "we're back", and the probe decides.
 */
export function installConnectionMonitor(): () => void {
  if (typeof window === "undefined" || installed) return () => {};
  installed = true;

  const onOffline = () => {
    spell.deviceOffline = true;
    reportUnreachable();
  };
  const onOnline = () => {
    if (state.status === "unreachable") {
      set({ attempts: 0 });
      void probe();
    }
  };
  // Coming back to a tab that was backgrounded during a drop should not make
  // the user wait out the remaining backoff before the app notices it is fine.
  const onVisible = () => {
    if (document.visibilityState !== "visible") return;
    // Whatever failed before the person looked away is not one run with what
    // fails now: in between the page was asleep, not the server down.
    restartRun();
    if (state.status === "unreachable") void probe();
  };

  window.addEventListener("offline", onOffline);
  window.addEventListener("online", onOnline);
  document.addEventListener("visibilitychange", onVisible);

  if (navigator.onLine === false) reportUnreachable();

  return () => {
    window.removeEventListener("offline", onOffline);
    window.removeEventListener("online", onOnline);
    document.removeEventListener("visibilitychange", onVisible);
    clearTimer();
    installed = false;
  };
}

/** Subscribe a component to the connection state. */
export function useConnection(): ConnectionState {
  return React.useSyncExternalStore(subscribe, getConnection, getConnection);
}

/**
 * Re-run a screen's fetch when the connection comes back.
 *
 * MUST live in the component that survives the transition, not in the one that
 * only renders while offline. `ConnectionLost` unmounts the instant the status
 * flips — React commits the new branch in the same pass — so an effect there
 * never fires on the very transition it exists for, and the screen would fall
 * back to a red box still saying "you appear to be offline". That was a real
 * bug; this hook is the reason it cannot come back.
 */
export function useRetryOnReconnect(onRetry?: () => void): void {
  const latest = React.useRef(onRetry);
  latest.current = onRetry;
  // The subscription is set up once and reads the callback through a ref, so a
  // parent re-rendering with a new inline `onRetry` does not tear down and
  // re-add the listener — and cannot miss a reconnect in the gap.
  React.useEffect(() => onReconnect(() => latest.current?.()), []);
}

/** Test seam: drop all state and listeners back to a cold boot. */
export function __resetConnectionForTests(): void {
  clearTimer();
  inFlight = null;
  installed = false;
  answeredAt = null;
  listeners.clear();
  reconnectListeners.clear();
  spell = freshSpell();
  state = {
    status: "online",
    since: null,
    probing: false,
    attempts: 0,
    nextProbeAt: null,
  };
}
