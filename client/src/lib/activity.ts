/**
 * Is anybody at the keyboard? Shared by every tab and window of the workspace.
 *
 * The owner's rule (3 Dec 2026): "Idle must really be idle. No one should ever
 * be working and it locks them out." So the lock screen is driven by REAL user
 * actions, never by whether the tab happened to talk to the server:
 *
 *   · a key, a click, a tap, a scroll, a wheel, a drag, typing (including an
 *     IME composing), the mouse moving, in ANY open tab of the app;
 *   · something the person started and is waiting on, held for as long as it
 *     runs: a file upload in progress, a call, a video or audio playing.
 *
 * ── ACROSS TABS ─────────────────────────────────────────────────────────────
 *
 * The last activity is written to localStorage (at most every few seconds),
 * and every tab reads the newest of its own and the shared one. A person typing
 * in one window keeps the invoice open in another unlocked, which is the case
 * that matters: they are working, just not in that tab.
 *
 * ── TOO LATE IS TOO LATE ────────────────────────────────────────────────────
 *
 * A laptop that slept for two hours wakes with its timers frozen, and the first
 * thing that happens is the person moving the mouse. If that movement counted,
 * the lock would never come. So before recording anything, `note()` asks the
 * guard the lock timer installed (auth-context) whether the session should
 * already have locked; if so the guard locks it and the event is not counted.
 *
 * The server half of the rule is the `idle_seconds` this module's count feeds
 * into every token refresh (api-client): the server judges idle by the same
 * number, so the API never refuses a person the screen thinks is working.
 */
const KEY = "praxis.session.active_at";
/** localStorage is written at most this often; reads are always fresh. */
const WRITE_EVERY_MS = 5_000;
/** Events within this long of the last one are not even looked at. */
const SAME_MOMENT_MS = 1_000;
/** While something is held, the shared timestamp is refreshed this often so
 *  the OTHER tabs see the person as busy too. */
const HOLD_BEAT_MS = 15_000;

let localAt = Date.now();
let writtenAt = 0;
let holds = 0;
let beat: ReturnType<typeof setInterval> | undefined;
let guard: (() => boolean) | null = null;
/** Calls among the holds: one, or none. */
let calls = 0;
/** What waits for the end of the call (`afterCall`). */
const waiting: Array<() => void> = [];
const callSubs = new Set<() => void>();

function readShared(): number {
  try {
    const n = Number(localStorage.getItem(KEY));
    return Number.isFinite(n) && n > 0 ? n : 0;
  } catch {
    /* @silent:storage — no storage, no sharing; this tab still counts its own activity. */
    return 0;
  }
}

function writeShared(at: number) {
  writtenAt = at;
  try {
    localStorage.setItem(KEY, String(at));
  } catch {
    /* @silent:storage — no storage, no sharing; this tab still counts its own activity. */
  }
}

export const activity = {
  KEY,

  /** The person did something, now. */
  note(now = Date.now()) {
    if (now - localAt < SAME_MOMENT_MS) return;
    // Asked BEFORE recording: a session that should already have locked locks,
    // and the movement that woke the screen does not unlock it.
    if (guard && guard()) return;
    localAt = now;
    if (now - writtenAt >= WRITE_EVERY_MS) writeShared(now);
  },

  /** Start the count afresh: a sign-in or an unlock is activity. */
  reset(now = Date.now()) {
    localAt = now;
    writeShared(now);
  },

  /** Epoch ms of the newest activity in any tab. */
  lastAt(): number {
    return Math.max(localAt, readShared());
  },

  /** Milliseconds since the person last did anything, in any tab. 0 while
   *  something they started is running. */
  idleMs(now = Date.now()): number {
    if (holds > 0) return 0;
    return Math.max(0, now - activity.lastAt());
  },

  /** Whole seconds idle, for the server (`idle_seconds` on refresh). */
  idleSeconds(now = Date.now()): number {
    return Math.floor(activity.idleMs(now) / 1000);
  },

  /**
   * "The person is busy until I say otherwise": an upload, a call, a video.
   * Returns the release; calling it twice is harmless.
   *
   * `"call"` says it is a call, which the page must also stay loaded for: an
   * upload starts again after a reload, a conversation does not.
   */
  hold(what?: "call"): () => void {
    holds += 1;
    if (what === "call") {
      calls += 1;
      callSubs.forEach((fn) => fn());
    }
    activity.reset();
    if (!beat) beat = setInterval(() => writeShared(Date.now()), HOLD_BEAT_MS);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      holds = Math.max(0, holds - 1);
      // The moment it finished counts: the person was waiting on it.
      activity.reset();
      if (holds === 0 && beat) {
        clearInterval(beat);
        beat = undefined;
      }
      if (what === "call") {
        calls -= 1;
        callSubs.forEach((fn) => fn());
        if (calls === 0) waiting.splice(0).forEach((fn) => fn());
      }
    };
  },

  /** True while something is held. */
  busy(): boolean {
    return holds > 0;
  },

  /** True while this tab is on a call, or rings. */
  onCall(): boolean {
    return calls > 0;
  },

  /** Run it now, or as soon as the call this tab is on is over. For a reload
   *  that nobody asked for: it would hang up on two people. */
  afterCall(fn: () => void): void {
    if (calls > 0) waiting.push(fn);
    else fn();
  },

  /** Told when a call starts or ends in this tab (`useOnCall`). */
  subscribeCall(fn: () => void): () => void {
    callSubs.add(fn);
    return () => void callSubs.delete(fn);
  },

  /** The lock timer's "should this session already have locked?" (see the
   *  header). It locks as a side effect and returns true when it did. */
  setGuard(fn: (() => boolean) | null) {
    guard = fn;
  },
};

/** Events that are a person doing something. Captured at the window so a
 *  `stopPropagation()` in a component cannot hide them, passive so none of
 *  them can slow a scroll. `scroll` does not bubble, but it does pass through
 *  the window's capture phase, from any scrolling element. */
const EVENTS = [
  "pointerdown",
  "pointermove",
  "keydown",
  "wheel",
  "scroll",
  "touchstart",
  "input",
  "compositionupdate",
  "dragstart",
  "dragover",
  "drop",
] as const;

/**
 * Listen for activity in this tab, and hold the session while any video or
 * audio element plays. Returns the stop function. Started by the lock timer
 * while a session is live.
 */
export function startActivityTracking(): () => void {
  const onEvent = () => activity.note();
  const opts: AddEventListenerOptions = { capture: true, passive: true };
  for (const name of EVENTS) window.addEventListener(name, onEvent, opts);

  const playing = new WeakMap<EventTarget, () => void>();
  const onPlay = (e: Event) => {
    const el = e.target;
    if (!el || playing.has(el)) return;
    playing.set(el, activity.hold());
  };
  const onStop = (e: Event) => {
    const el = e.target;
    if (!el) return;
    playing.get(el)?.();
    playing.delete(el);
  };
  // Media events do not bubble either; the capture phase sees them.
  document.addEventListener("playing", onPlay, true);
  for (const name of ["pause", "ended", "emptied", "abort", "error"]) document.addEventListener(name, onStop, true);

  return () => {
    for (const name of EVENTS) window.removeEventListener(name, onEvent, opts);
    document.removeEventListener("playing", onPlay, true);
    for (const name of ["pause", "ended", "emptied", "abort", "error"]) document.removeEventListener(name, onStop, true);
  };
}
