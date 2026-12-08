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

let accessToken: string | null = null;
let locked = false;

/**
 * TEST or LIVE is ONE key shared by every window of this origin: Chrome tabs
 * and the installed app (PWA) alike. Live QA-7, 08/12/2026: the owner switched
 * the PWA to LIVE while a Chrome tab sat on TEST, and the Chrome tab went on
 * showing its TEST banner while every request it sent read the shared key and
 * went to LIVE. A save there would have written LIVE data from a screen that
 * said TEST.
 *
 * A window's environment is the one it is SHOWING. The `storage` event fires
 * only in the OTHER windows of the origin, so when it reports a change to the
 * key this window pins the value it was using (the event's `oldValue`) and
 * keeps sending that, then says so through `ENV_ELSEWHERE_EVENT` so the shell
 * can tell the person. A new window, or this one after a reload, opens in the
 * last environment chosen anywhere, as before. This window's own switch
 * (`setEnv`, then a reload) clears the pin.
 */
let pinnedEnv: string | null = null;
export const ENV_ELSEWHERE_EVENT = "praxis:env-changed-elsewhere";
if (typeof window !== "undefined") {
  window.addEventListener("storage", (e: StorageEvent) => {
    if (e.key !== ENV_KEY || e.storageArea !== window.localStorage) return;
    const ours = pinnedEnv ?? (e.oldValue || "live");
    const theirs = e.newValue || "live";
    pinnedEnv = ours;
    if (theirs !== ours) {
      window.dispatchEvent(new CustomEvent(ENV_ELSEWHERE_EVENT, { detail: { ours, theirs } }));
    }
  });
}

function safe<T>(fn: () => T, fallback: T): T {
  try {
    return fn();
  } catch {
    /* @silent:storage — private mode / blocked storage; behave as empty. */
    return fallback;
  }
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

  getEnv: () => pinnedEnv ?? (safe(() => localStorage.getItem(ENV_KEY), null) || "live"),
  setEnv: (e: string) => {
    pinnedEnv = null;
    safe(() => localStorage.setItem(ENV_KEY, e), undefined);
  },

  clear: () => {
    accessToken = null;
    safe(() => {
      localStorage.removeItem(REFRESH_KEY);
      sessionStorage.removeItem(REFRESH_KEY);
    }, undefined);
  },
};
