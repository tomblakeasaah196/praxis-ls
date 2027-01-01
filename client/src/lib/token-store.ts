/**
 * Token store. The access token lives in memory only (lost on reload —
 * refreshed from the refresh token on boot). The refresh token lives in
 * localStorage, so every tab of the workspace shares one session and a reload
 * restores it.
 *
 * ── WHY THERE IS NO "KEEP ME SIGNED IN" ANY MORE ──────────────────────────
 *
 * The checkbox used to choose between localStorage (a 30-day session) and
 * sessionStorage (one tab). Sessions now lock by one rule whatever was ticked
 * (an hour idle, eight hours per sign-in at the next pause: server
 * session-policy.js, enforced on every token), so the only thing the choice
 * still decided was whether a new
 * tab opened signed in. A session that the user cannot see in their other tab
 * is a support ticket, not a security property. One store.
 *
 * ── THE LOCK FLAG ─────────────────────────────────────────────────────────
 *
 * While the screen is locked (auth-context), `api()` refuses authenticated
 * calls without touching the network. Nothing behind the blur can act, and a
 * locked tab does not spend the next hour firing polls that 401.
 *
 * NOTE (security tradeoff, flagged for the team): a refresh token in web storage
 * is readable by any XSS on the page. Acceptable for the scaffold; revisit with
 * httpOnly-cookie refresh + CSRF if the threat model demands it. Everything
 * funnels through here so that swap is a one-file change.
 */
const REFRESH_KEY = "praxis.refresh";
/** Written by builds before the two-hour ceiling; read once to clean it up. */
const LEGACY_PERSIST_KEY = "praxis.refresh.persist";
const ENV_KEY = "praxis.env"; // 'live' | 'sandbox' (X-Praxis-Env)
const WINDOW_ENV_KEY = "praxis.env.window"; // the same, for this window alone

let accessToken: string | null = null;
let locked = false;

/**
 * TEST or LIVE belongs to the WINDOW. Two places hold it:
 *
 *   · `praxis.env.window` in sessionStorage: what THIS window shows. The browser
 *     keeps it through a reload, an app update and a tab it put to sleep, and
 *     gives every new window an empty one (a duplicated tab is a copy of the
 *     window, and keeps what it showed).
 *   · `praxis.env` in localStorage: the last one chosen anywhere, shared by
 *     every window of this origin, Chrome tabs and the installed app alike. It
 *     only decides what a NEW window opens in.
 *
 * Live QA-7, 08/12/2026: the owner switched the PWA to LIVE while a Chrome tab
 * sat on TEST, and the Chrome tab went on showing its TEST banner while every
 * request it sent read the shared key and went to LIVE. The window was then
 * held to its own in memory, which the next reload lost: after an update, a
 * window that had been on TEST came back on LIVE without a word (APP-23). So it
 * is written down for the window as soon as the page starts, not only when
 * somebody presses the switch: a sleeping tab never hears of the other's switch.
 *
 * The `storage` event fires only in the OTHER windows of the origin. This one
 * says so through `ENV_ELSEWHERE_EVENT`, and changes nothing else.
 */
let windowEnv: string | null = null;
export const ENV_ELSEWHERE_EVENT = "praxis:env-changed-elsewhere";

function safe<T>(fn: () => T, fallback: T): T {
  try {
    return fn();
  } catch {
    /* @silent:storage — private mode / blocked storage; behave as empty. */
    return fallback;
  }
}

/** What this window shows, settled once: its own from before a reload, or the
    last one chosen anywhere when it is new. */
function settleEnv(): string {
  const env =
    safe(() => sessionStorage.getItem(WINDOW_ENV_KEY), null) ||
    safe(() => localStorage.getItem(ENV_KEY), null) ||
    "live";
  keepEnv(env);
  return env;
}

function keepEnv(env: string): void {
  windowEnv = env;
  safe(() => sessionStorage.setItem(WINDOW_ENV_KEY, env), undefined);
}

if (typeof window !== "undefined") {
  settleEnv();
  window.addEventListener("storage", (e: StorageEvent) => {
    if (e.key !== ENV_KEY || e.storageArea !== window.localStorage) return;
    const ours = tokenStore.getEnv();
    const theirs = e.newValue || "live";
    if (theirs !== ours) {
      window.dispatchEvent(new CustomEvent(ENV_ELSEWHERE_EVENT, { detail: { ours, theirs } }));
    }
  });
}

export const tokenStore = {
  REFRESH_KEY,

  getAccess: () => accessToken,
  setAccess: (t: string | null) => {
    accessToken = t;
  },

  // A refresh token written into sessionStorage by an older build is still
  // honoured, so nobody is signed out by the upgrade itself.
  getRefresh: () =>
    safe(() => localStorage.getItem(REFRESH_KEY) || sessionStorage.getItem(REFRESH_KEY), null),
  /**
   * WRITE OVER, NEVER DELETE-THEN-WRITE.
   *
   * Every other tab listens to this key (auth-context): a `storage` event with
   * no value means "the session ended here", and an authed tab LOCKS on it.
   * This used to remove the key before setting the rotated token, so every
   * refresh in one tab fired a null event at every other tab. They locked,
   * which cleared the key (another null event), then heard the new token and
   * refreshed to unlock, which removed and set it again. Two open tabs knocked
   * each other between the lock screen and the app without end: the "it signs
   * me out every time I open a second tab" and the lock screen that flickered
   * five times before the PIN could be typed (owner, 25 Nov 2026).
   *
   * `setItem` replaces the value in one write, so other tabs hear exactly one
   * event carrying the new token. Only `null` (a real sign-out) removes it.
   */
  setRefresh: (t: string | null) => {
    safe(() => {
      if (t) localStorage.setItem(REFRESH_KEY, t);
      else localStorage.removeItem(REFRESH_KEY);
      sessionStorage.removeItem(REFRESH_KEY);
      localStorage.removeItem(LEGACY_PERSIST_KEY);
    }, undefined);
  },

  /** The screen is locked: authenticated calls are refused locally. */
  isLocked: () => locked,
  setLocked: (v: boolean) => {
    locked = v;
  },

  getEnv: (): string => windowEnv ?? settleEnv(),
  setEnv: (e: string) => {
    keepEnv(e);
    safe(() => localStorage.setItem(ENV_KEY, e), undefined);
  },
  /** Signed out, here or from another window: the next sign-in here starts as a new window
      would. A lock never calls this, and the person comes back where they were. */
  forgetEnv: () => {
    windowEnv = null;
    safe(() => sessionStorage.removeItem(WINDOW_ENV_KEY), undefined);
  },

  clear: () => {
    accessToken = null;
    safe(() => {
      localStorage.removeItem(REFRESH_KEY);
      sessionStorage.removeItem(REFRESH_KEY);
    }, undefined);
  },
};
