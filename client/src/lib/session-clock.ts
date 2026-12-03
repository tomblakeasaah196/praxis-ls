/**
 * When this session locks: shared by every tab of the workspace.
 *
 * The rule (owner decision, 3 Dec 2026; the server's half is
 * src/modules/security/app_user/session-policy.js):
 *
 *   · an hour with no real activity in any tab locks the screen;
 *   · after eight hours from sign-in the person signs in again, but NEVER in
 *     the middle of work: past that point the lock waits for their next pause
 *     (ten minutes without activity).
 *
 * The server says, on every sign-in and refresh, how long is left until the
 * eight hours (`session_expires_in`, in seconds: relative, because this
 * machine's clock is not the server's; 0 once past it) and what the idle and
 * pause limits are. This turns the first into a local deadline and keeps all
 * three in localStorage, so a tab opened at 15:50 on a session that began at
 * 08:00 knows what every other tab knows.
 *
 * It is the CLIENT half of the rule: the moment the screen blurs should be the
 * moment the session ends, not the next time something makes a request. The
 * server half refuses a refresh by the same numbers, judged by the activity
 * this client reports (lib/activity.ts), so the two never disagree about
 * whether the person is working.
 */
const KEY = "praxis.session.deadline";
const POLICY_KEY = "praxis.session.policy";

/** What the server said before it said anything: its own defaults. */
export const DEFAULT_IDLE_MS = 60 * 60_000;
export const DEFAULT_PAUSE_MS = 10 * 60_000;
export const DEFAULT_LENGTH_MS = 8 * 60 * 60_000;

type Policy = { idleMs: number; pauseMs: number; lengthMs: number };

function read(): number | null {
  try {
    const raw = localStorage.getItem(KEY);
    const n = raw ? Number(raw) : NaN;
    return Number.isFinite(n) && n > 0 ? n : null;
  } catch {
    /* @silent:storage — no storage, no local deadline; the server still ends the session. */
    return null;
  }
}

function readPolicy(): Policy {
  const fallback = { idleMs: DEFAULT_IDLE_MS, pauseMs: DEFAULT_PAUSE_MS, lengthMs: DEFAULT_LENGTH_MS };
  try {
    const raw = localStorage.getItem(POLICY_KEY);
    if (!raw) return fallback;
    const p = JSON.parse(raw) as Partial<Policy>;
    const ok = (n: unknown, d: number) => (typeof n === "number" && Number.isFinite(n) && n >= 60_000 ? n : d);
    return { idleMs: ok(p.idleMs, fallback.idleMs), pauseMs: ok(p.pauseMs, fallback.pauseMs), lengthMs: ok(p.lengthMs, fallback.lengthMs) };
  } catch {
    /* @silent:parse — an unreadable policy is the server's defaults. */
    return fallback;
  }
}

/** A token response's clock fields (sign-in or refresh). */
export type SessionClockFields = {
  session_expires_in?: unknown;
  session_max_age?: unknown;
  session_idle_limit?: unknown;
  session_pause_limit?: unknown;
};

const seconds = (v: unknown): number | null => {
  const n = Number(v);
  return v !== undefined && v !== null && Number.isFinite(n) && n >= 0 ? n : null;
};

export const sessionClock = {
  KEY,
  POLICY_KEY,
  /**
   * Record the deadline from the server's "seconds left". 0 means the eight
   * hours are already up (the session continues only while the person works):
   * the deadline becomes now, unless an earlier one is already known. Ignores
   * nonsense.
   */
  set(secondsLeft: unknown) {
    const s = seconds(secondsLeft);
    if (s === null) return;
    const now = Date.now();
    try {
      if (s === 0) {
        const known = read();
        if (known === null || known > now) localStorage.setItem(KEY, String(now));
        return;
      }
      localStorage.setItem(KEY, String(now + s * 1000));
    } catch {
      /* @silent:storage */
    }
  },
  /** Take everything a token response says about the clock. */
  apply(r: SessionClockFields | null | undefined) {
    if (!r) return;
    sessionClock.set(r.session_expires_in);
    const idle = seconds(r.session_idle_limit);
    const pause = seconds(r.session_pause_limit);
    const length = seconds(r.session_max_age);
    if (idle === null && pause === null && length === null) return;
    const now = readPolicy();
    const next: Policy = {
      idleMs: idle && idle >= 60 ? idle * 1000 : now.idleMs,
      pauseMs: pause && pause >= 60 ? pause * 1000 : now.pauseMs,
      lengthMs: length && length >= 60 ? length * 1000 : now.lengthMs,
    };
    try {
      localStorage.setItem(POLICY_KEY, JSON.stringify(next));
    } catch {
      /* @silent:storage */
    }
  },
  /** Epoch ms on this machine's clock, or null when unknown. */
  deadline: read,
  /** Milliseconds left until the eight hours, or null when unknown. Never negative. */
  msLeft(): number | null {
    const d = read();
    return d === null ? null : Math.max(0, d - Date.now());
  },
  /** The eight hours are up: from here on, the next pause locks. */
  expired(): boolean {
    const d = read();
    return d !== null && Date.now() >= d;
  },
  /** No activity for this long locks the screen. */
  idleLimitMs(): number {
    return readPolicy().idleMs;
  },
  /** Past the eight hours, a pause this long locks. */
  pauseLimitMs(): number {
    return readPolicy().pauseMs;
  },
  /** The sign-in length, for the lock screen's one line. */
  lengthMs(): number {
    return readPolicy().lengthMs;
  },
  clear() {
    try {
      localStorage.removeItem(KEY);
    } catch {
      /* @silent:storage */
    }
  },
};
