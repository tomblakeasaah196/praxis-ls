/**
 * Auth context — the current user, the access/refresh lifecycle, and the LOCK.
 *
 * We stash the user object returned by sign-in alongside the refresh token and
 * restore it on reload after confirming the refresh token still works (instant,
 * no flicker), then re-fetch GET /auth/me for the latest tenant feature state.
 * Access tokens stay in memory (token-store); the refresh token survives reload.
 *
 * ── STATUS ─────────────────────────────────────────────────────────────────
 *
 *   loading  boot, until the stored session has been checked
 *   authed   signed in; the app is usable
 *   locked   the session ENDED while someone was using the app. The app stays
 *            mounted — every half-typed form, every open record, exactly where
 *            it was — but it is blurred, inert and unreachable behind the lock
 *            screen, the tokens are gone, and every authenticated call is
 *            refused locally. Proving who you are (passkey → PIN → password)
 *            unlocks it in place.
 *   anon     nobody is signed in
 *
 * ── WHEN IT LOCKS (owner decision, 3 Dec 2026) ─────────────────────────────
 *
 *   "Idle must really be idle. No one should ever be working and it locks
 *   them out." (lib/activity.ts says what counts as working.)
 *
 *   · an hour with no real activity in ANY tab of the workspace (server:
 *     SESSION_IDLE_MIN). A "Still there?" heads-up comes two minutes before;
 *   · eight hours after sign-in (server: SESSION_LENGTH_MIN), but only at the
 *     person's next pause: if they are working when the eight hours are up,
 *     they are told once, and the lock waits until ten minutes pass with
 *     nothing done (SESSION_PAUSE_MIN). The server judges every refresh by the
 *     same numbers and the activity this client reports, so it never refuses
 *     a person the screen thinks is working;
 *   · the server ends it: inactivity, killed from another device, reuse
 *     detection (SESSION_ENDED_EVENT from api-client);
 *   · another tab locked (they share one session, so they lock together — and
 *     unlocking one unlocks the others);
 *   · the user locks it themselves ("Lock screen" in the account menu), which
 *     also ends the session server-side.
 *
 * ── WHO MAY UNLOCK ─────────────────────────────────────────────────────────
 *
 * Only the person whose screen it is. The lock screen names them and does not
 * ask for an email; a passkey ceremony is bound to their account server-side.
 * If a DIFFERENT account ever ends up holding the tokens (another tab signed
 * in as someone else), the page is reloaded rather than unlocked: the previous
 * person's data is still in memory behind the blur, and it is not the new
 * person's to see.
 *
 * 2FA: password sign-in may return { pending_2fa } instead of tokens — the UI
 * then collects a code and calls verify2fa().
 */
import * as React from "react";
import {
  tenant,
  ApiError,
  tryRefresh,
  resetSessionEnded,
  SESSION_ENDED_EVENT,
  type SessionEndReason,
} from "@/lib/api-client";
import { tokenStore } from "@/lib/token-store";
import { sessionClock } from "@/lib/session-clock";
import { activity, startActivityTracking } from "@/lib/activity";
import { endCallHere, endCallInAnyTab } from "@/lib/live-call";
import { useOptionalToast } from "@/components/ui/toast";
import * as signingWindow from "@/lib/signing-window";
import { passkeyDeviceStore } from "@/lib/passkey-devices";
import { lastSessionStore } from "@/lib/last-session";
import { clearSessionKeepDevice } from "@/lib/device-keys";
import { keepDeviceStorage } from "@/lib/device-memory";
import { passkeyAssertion, signalPasskeyGone } from "@/lib/webauthn";
import { queryClient } from "@/lib/query-client";
import { onReconnect, probeNow, reportUnreachable } from "@/lib/connection";
import { forgetTrail } from "@/app/layout/nav-trail";
import { bindLanguageOwner, tr, tv, type Lang } from "@/lib/i18n";
import { followAccount, followOtherWindows, languagePresses } from "@/lib/language-sync";

export type User = {
  user_id: string;
  email: string;
  display_name?: string;
  /** The photo they are shown with (a /media URL): their own picture, else
   *  the HR photo on their staff record. Absent → initials fallback. */
  avatar_url?: string | null;
  /** They have a picture of their own (My Security offers Remove for it). */
  has_own_avatar?: boolean;
  /** The employee record this login is linked to (drives the My HR self views). */
  employee_id?: string | null;
  /** Primary role display name, for the account menu. */
  role?: string | null;
  /** Per-tenant AI switch, resolved from the ai.assistant.backend feature flag
   *  and returned by the auth endpoints. Absent ⇒ AI off (opt-in). Drives the
   *  global AI gate — see components/ai-actions.tsx. */
  ai_enabled?: boolean;
  /** AI features with their OWN tenant switch, independent of `ai_enabled`
   *  (meeting 6, F7): the dictionary's OHADA posting suggestion is on for
   *  every tenant, assistant or not. Absent ⇒ off. */
  ai_features?: { dictionary_posting?: boolean };
  /** Comms channels switched on for the tenant. Absent ⇒ off. */
  channels?: { comms?: boolean };
  /** Field Visibility keys this person's roles hide (`dossier.margin`, …). Read it
   *  through `useSeesField` (lib/field-access). Absent ⇒ nothing known hidden;
   *  the server masks or refuses either way. */
  hidden_fields?: string[];
  /** A Quick PIN is set — it signs this person in on ANY device (14230). */
  has_quick_pin?: boolean;
  /** EN or FR as they last chose it, null when they never did, and what the app is in
   *  for them until they do. Read by lib/language-sync.ts, fresh from the server only. */
  language?: Lang | null;
  language_start?: Lang | null;
};

export type LockReason = SessionEndReason | "manual";

type LoginResult = { pending2fa: boolean };

type AuthState = {
  user: User | null;
  status: "loading" | "authed" | "anon" | "locked";
  /** Why the screen is locked, for the lock screen's one line of explanation. */
  lockReason: LockReason | null;
  /** Bumped when ANOTHER tab unlocked this session, so this tab's lock screen
   *  closes too (its own panel did not do the unlocking). */
  unlockedElsewhere: number;
  pendingToken: string | null;
  login: (email: string, password: string) => Promise<LoginResult>;
  verify2fa: (code: string) => Promise<void>;
  /** Email + Quick PIN, from any device. `pending2fa` when the account's
   *  authenticator app must follow — the PIN replaces the password, not the code. */
  pinLogin: (email: string, pin: string) => Promise<LoginResult>;
  /** A passkey is a first factor like any other: `pending2fa` when the
   *  account's authenticator must follow (owner decision, 9 Oct 2026). */
  passkeyLogin: (email?: string) => Promise<LoginResult>;
  logout: () => Promise<void>;
  /** Lock the screen now and end the session server-side ("I'm stepping away"). */
  lockNow: () => Promise<void>;
  /** From the lock screen: "Not you?" — drop everything and start a clean sign-in. */
  abandonLock: () => void;
  /** Merge fields into the cached user (e.g. after an avatar upload). */
  patchUser: (partial: Partial<User>) => void;
};

const USER_KEY = "praxis.user";
/** Why the session locked, so every tab can say the same thing. */
const LOCK_KEY = "praxis.session.locked";
const AuthCtx = React.createContext<AuthState | null>(null);

function persistUser(u: User | null) {
  try {
    if (u) localStorage.setItem(USER_KEY, JSON.stringify(u));
    else localStorage.removeItem(USER_KEY);
  } catch {
    /* @silent:storage */
  }
}
function readUser(): User | null {
  try {
    const raw = localStorage.getItem(USER_KEY);
    return raw ? (JSON.parse(raw) as User) : null;
  } catch {
    return null;
  }
}
function readLockReason(): LockReason {
  try {
    const raw = localStorage.getItem(LOCK_KEY);
    const r = raw ? (JSON.parse(raw) as { reason?: LockReason }).reason : null;
    return r || "unknown";
  } catch {
    return "unknown";
  }
}

type TokenResponse = {
  access_token: string;
  refresh_token: string;
  session_expires_in?: number;
  session_max_age?: number;
  session_idle_limit?: number;
  session_pause_limit?: number;
  user: User;
};

/** Warn this long before an idle lock, so a person reading can stay. */
const IDLE_WARNING_MS = 2 * 60_000;
/** Which eight-hour deadline the heads-up was given for, shared by the tabs
 *  so a person with three windows open hears it once. */
const LENGTH_TOLD_KEY = "praxis.session.length_told";

/** "8 hours" or "90 minutes", in the reader's language. */
function lengthWords(ms: number): string {
  const min = Math.round(ms / 60_000);
  return min >= 60 && min % 60 === 0
    ? tv("{{n}} hours", { n: min / 60 })
    : tv("{{n}} minutes", { n: min });
}
type PendingTwoFa = { pending_2fa: true; pending_token: string; expires_in?: string };
type LoginResponse = PendingTwoFa | TokenResponse;

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = React.useState<User | null>(null);
  const [status, setStatus] = React.useState<AuthState["status"]>("loading");
  const [lockReason, setLockReason] = React.useState<LockReason | null>(null);
  const [unlockedElsewhere, setUnlockedElsewhere] = React.useState(0);
  const [pendingToken, setPendingToken] = React.useState<string | null>(null);
  const toast = useOptionalToast();
  const toastRef = React.useRef(toast);
  toastRef.current = toast;

  React.useEffect(() => {
    // A session being restored, or kept until the network is back, is still
    // somebody's: the page stays in the language it closed in.
    if (status === "loading" || (status === "anon" && tokenStore.getRefresh())) return;
    bindLanguageOwner(status === "anon" ? null : user?.user_id);
  }, [status, user?.user_id]);

  // Their other windows: EN or FR pressed in one is pressed in all.
  const signedInAs = status === "anon" ? null : user?.user_id;
  React.useEffect(() => (signedInAs ? followOtherWindows(signedInAs) : undefined), [signedInAs]);

  // Read the live values without re-subscribing the listeners below.
  const statusRef = React.useRef(status);
  statusRef.current = status;
  const userRef = React.useRef(user);
  userRef.current = user;

  /** Goes up each time somebody signs in or out on this page. */
  const comings = React.useRef(0);

  /**
   * Who is signed in, as the server has them now: name, photo, role, switches
   * and language. Null when somebody signed in or out while the answer was on
   * its way: it is about the person before.
   */
  const askWhoIsHere = React.useCallback(async (): Promise<User | null> => {
    const [asked, pressed] = [comings.current, languagePresses()];
    const fresh = await tenant<User>("/auth/me");
    if (comings.current !== asked) return null;
    // EN or FR pressed meanwhile is newer than this answer, and saves itself.
    if (languagePresses() === pressed) followAccount(fresh);
    persistUser(fresh);
    setUser(fresh);
    return fresh;
  }, []);

  /**
   * Restore the session from the stored refresh token. Shared by boot and by the
   * reconnect handler, because the offline case needs to be RE-tried, not merely
   * survived.
   *
   * THE OFFLINE DISTINCTION IS THE WHOLE POINT. `tryRefresh()` collapses every
   * failure — a rejected token AND a dead network — to `false`. Only a REACHABLE
   * server that rejected the token should end a session; when we cannot reach
   * the server at all we keep the token, restore the cached user, and let
   * reconnect verify it.
   */
  const restore = React.useCallback(() => {
    if (!tokenStore.getRefresh()) {
      setStatus("anon");
      return;
    }
    // Through the SHARED, de-duped, cross-tab-locked refresh (api-client): the
    // BE rotates the refresh token every time and revokes the session if a
    // rotated-away token is replayed.
    void tryRefresh().then(async (ok) => {
      if (ok) {
        tokenStore.setLocked(false);
        // Only AFTER the server accepted the activity this tab reported: a
        // reload must never be a way past an idle lock.
        activity.reset();
        setUser(readUser()); // instant restore from cache (no flicker)
        statusRef.current = "authed";
        setStatus("authed");
        try {
          await askWhoIsHere();
        } catch {
          /* @silent:storage */
        }
        return;
      }
      const reachable = await probeNow();
      if (reachable) {
        tokenStore.clear();
        sessionClock.clear();
        persistUser(null);
        setStatus("anon");
      } else {
        // Offline. KEEP the token so reconnect can verify it; the OfflineBootGate
        // (app.tsx) shows the offline page over the login meanwhile.
        reportUnreachable();
        setUser(readUser());
        setStatus("anon");
      }
    });
  }, [askWhoIsHere]);

  // Boot restore, once.
  React.useEffect(() => {
    restore();
  }, [restore]);

  React.useEffect(
    () =>
      onReconnect(() => {
        if (statusRef.current === "anon" && tokenStore.getRefresh()) restore();
      }),
    [restore],
  );

  /**
   * Lock the screen. Only an AUTHED session locks — there is nothing to protect
   * on the sign-in page — and locking twice is a no-op.
   *
   * The tokens go first and the reason is written before them, so a tab that
   * hears about it through the `storage` event can say why.
   */
  const lock = React.useCallback((reason: LockReason) => {
    if (statusRef.current !== "authed") return;
    try {
      localStorage.setItem(LOCK_KEY, JSON.stringify({ reason, at: Date.now() }));
    } catch {
      /* @silent:storage */
    }
    tokenStore.setLocked(true);
    tokenStore.clear();
    sessionClock.clear();
    // The session is over, and its 5-minute signing window with it (F6).
    signingWindow.clear();
    setPendingToken(null);
    setLockReason(reason);
    statusRef.current = "locked";
    setStatus("locked");
  }, []);

  /** Back to "authed" after the right person proved who they are. */
  const finishUnlock = React.useCallback(() => {
    try {
      localStorage.removeItem(LOCK_KEY);
    } catch {
      /* @silent:storage */
    }
    setLockReason(null);
    statusRef.current = "authed";
    setStatus("authed");
    // Everything that tried to load while the screen was locked failed with
    // SESSION_LOCKED; ask again now so the screen they return to is current.
    void queryClient.invalidateQueries();
  }, []);

  /** Nobody is signed in any more (signed out here or in another tab). */
  const becomeAnon = React.useCallback(() => {
    comings.current += 1;
    tokenStore.setLocked(false);
    tokenStore.clear();
    sessionClock.clear();
    // What this person's pages had loaded goes with them. A sign-out does not
    // reload the page, so without this the next person to sign in here was
    // shown it in place of their own until it went stale (22/12/2026, seen on
    // the Help Center, true of every list). "Not you?" on the lock screen has
    // always started the next person from nothing, by reloading.
    queryClient.clear();
    // Nor the names of the pages and records they had open (the back arrow's list).
    forgetTrail();
    setUser(null);
    setPendingToken(null);
    setLockReason(null);
    statusRef.current = "anon";
    setStatus("anon");
  }, []);

  /**
   * Accept a fresh token pair from any way in — password, 2FA, PIN, passkey.
   * Returns false when the page is being reloaded instead (see "WHO MAY
   * UNLOCK" above).
   */
  const acceptTokens = React.useCallback(
    (r: TokenResponse): boolean => {
      const wasLocked = statusRef.current === "locked";
      const lockedUser = userRef.current;
      comings.current += 1;
      tokenStore.setLocked(false);
      resetSessionEnded();
      tokenStore.setAccess(r.access_token);
      tokenStore.setRefresh(r.refresh_token);
      sessionClock.apply(r);
      // Signing in is activity: the idle count starts now, in every tab.
      activity.reset();
      try {
        localStorage.removeItem(LENGTH_TOLD_KEY);
      } catch {
        /* @silent:storage */
      }
      setPendingToken(null);
      // Whoever signed in is the device's person now; "Not you?" is over.
      lastSessionStore.someoneElse.end();

      if (wasLocked && lockedUser && lockedUser.user_id !== r.user.user_id) {
        persistUser(r.user);
        lastSessionStore.fromUser(r.user);
        followAccount(r.user);
        forgetTrail();
        // Somebody else's session now: a call the last person left on ends.
        void endCallHere().finally(() => window.location.replace("/"));
        return false;
      }

      // The sign-in payload carries a MINIMAL user block; keep what we already
      // know about the same person (avatar, role) until /me answers.
      const merged: User =
        lockedUser && lockedUser.user_id === r.user.user_id ? { ...lockedUser, ...r.user } : r.user;
      persistUser(merged);
      lastSessionStore.fromUser(merged);
      // Before the first signed-in page is drawn, so it is already in theirs.
      followAccount(r.user);
      setUser(merged);
      if (wasLocked) finishUnlock();
      else {
        statusRef.current = "authed";
        setStatus("authed");
      }
      askWhoIsHere()
        .then((fresh) => {
          if (fresh) lastSessionStore.fromUser(fresh);
        })
        .catch(() => {
          /* @silent:storage */
        });
      return true;
    },
    [askWhoIsHere, finishUnlock],
  );

  /**
   * The session died mid-use and could not be refreshed. Lock (not sign out):
   * the person in front of the screen proves who they are and carries on where
   * they were. Only a session that never got going falls back to "anon".
   */
  React.useEffect(() => {
    const onEnded = (e: Event) => {
      const reason = ((e as CustomEvent<{ reason?: SessionEndReason }>).detail?.reason ?? "unknown") as LockReason;
      if (statusRef.current === "authed") lock(reason);
      else if (statusRef.current !== "locked") becomeAnon();
    };
    window.addEventListener(SESSION_ENDED_EVENT, onEnded);
    return () => window.removeEventListener(SESSION_ENDED_EVENT, onEnded);
  }, [lock, becomeAnon]);

  /**
   * THE LOCK TIMER, on this machine's clock (rule in the header). It lives
   * while the session is live: it starts the activity listeners, installs the
   * "should this already have locked?" guard that every activity event asks
   * first (lib/activity.ts, "TOO LATE IS TOO LATE"), and checks on a precise
   * timer for the eight-hour mark, a slow interval, and every wake (a laptop
   * that slept through it: background timers are throttled).
   *
   * A timed lock also ends the session server-side, best effort and before
   * the tokens go, so a lifted refresh token is worth nothing either.
   */
  React.useEffect(() => {
    if (status !== "authed") return;
    const stopTracking = startActivityTracking();
    let timer: number | undefined;
    let idleWarning: number | null = null;

    const dropIdleWarning = () => {
      if (idleWarning !== null) toastRef.current?.dismiss(idleWarning);
      idleWarning = null;
    };

    /** The reason the session must lock now, or null. */
    const due = (): LockReason | null => {
      const idle = activity.idleMs();
      if (idle >= sessionClock.idleLimitMs()) return "inactivity_timeout";
      if (sessionClock.expired() && idle >= sessionClock.pauseLimitMs()) return "session_max_age";
      return null;
    };

    /** Lock if due; otherwise give whichever heads-up is owed. True when it locked. */
    const check = (): boolean => {
      if (statusRef.current !== "authed") return false;
      const reason = due();
      if (reason) {
        dropIdleWarning();
        void tenant("/auth/logout", { method: "POST", retry: false }).catch(() => {
          /* @silent:teardown — the session is locked and its tokens wiped either way; the server refuses it by the same rule. */
        });
        lock(reason);
        return true;
      }
      const visible = typeof document === "undefined" || document.visibilityState !== "hidden";
      const idle = activity.idleMs();
      const limit = sessionClock.expired()
        ? Math.min(sessionClock.idleLimitMs(), sessionClock.pauseLimitMs())
        : sessionClock.idleLimitMs();

      // "Still there?": two minutes before an idle lock, so a person reading
      // a long document can stay. Gone the moment they do anything.
      if (idle >= limit - IDLE_WARNING_MS) {
        if (idleWarning === null && visible) {
          idleWarning = toastRef.current?.info(
            tr("Still there? This screen locks in 2 minutes. Move the mouse or press a key to stay signed in."),
            { duration: IDLE_WARNING_MS },
          ) ?? null;
        }
      } else {
        dropIdleWarning();
      }

      // The eight hours are up while they work: tell them once, in one tab.
      const deadline = sessionClock.deadline();
      if (sessionClock.expired() && deadline !== null && visible) {
        let told = false;
        try {
          told = localStorage.getItem(LENGTH_TOLD_KEY) === String(deadline);
          if (!told) localStorage.setItem(LENGTH_TOLD_KEY, String(deadline));
        } catch {
          /* @silent:storage — no storage: tell them here, once per tab. */
        }
        if (!told) {
          toastRef.current?.info(
            tv("You have been signed in for {{length}}. You will be asked to sign in again the next time you pause.", {
              length: lengthWords(sessionClock.lengthMs()),
            }),
            { duration: 20_000 },
          );
        }
      }
      return false;
    };

    const schedule = () => {
      window.clearTimeout(timer);
      const left = sessionClock.msLeft();
      if (left === null || left <= 0) return;
      timer = window.setTimeout(check, Math.min(left + 200, 2 ** 31 - 1));
    };
    // A wake is checked BEFORE anything counts as activity, so returning to a
    // laptop after two hours locks it rather than refreshing the count.
    const onWake = () => {
      check();
      schedule();
    };

    activity.setGuard(check);
    check();
    schedule();
    const interval = window.setInterval(check, 15_000);
    document.addEventListener("visibilitychange", onWake);
    window.addEventListener("focus", onWake);
    const onStorage = (e: StorageEvent) => {
      if (e.key === sessionClock.KEY) schedule();
    };
    window.addEventListener("storage", onStorage);
    return () => {
      activity.setGuard(null);
      stopTracking();
      dropIdleWarning();
      window.clearTimeout(timer);
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", onWake);
      window.removeEventListener("focus", onWake);
      window.removeEventListener("storage", onStorage);
    };
  }, [status, lock]);

  /**
   * Other tabs. They share one session, so they lock together and unlock
   * together, and signing out in one signs out all of them.
   */
  React.useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.storageArea && e.storageArea !== localStorage) return;
      const s = statusRef.current;
      // localStorage.clear() (a sign-out elsewhere) or the user record removed.
      if (e.key === null || (e.key === USER_KEY && !e.newValue)) {
        if (s === "authed" || s === "locked") {
          // Signed out everywhere, so TEST or LIVE starts again here as well.
          tokenStore.forgetEnv();
          becomeAnon();
        }
        return;
      }
      if (e.key !== tokenStore.REFRESH_KEY) return;
      if (!e.newValue) {
        if (s === "authed") lock(readLockReason());
        return;
      }
      if (s !== "locked") return;
      // Unlocked in another tab: pick the session up here too — but only for
      // the same person.
      void (async () => {
        const ok = await tryRefresh();
        if (!ok || statusRef.current !== "locked") return;
        tokenStore.setLocked(false);
        let me: User | null = null;
        try {
          me = await tenant<User>("/auth/me");
        } catch {
          /* @silent:teardown — could not confirm who; stay locked. */
        }
        const lockedUser = userRef.current;
        if (!me) {
          tokenStore.setLocked(true);
          return;
        }
        if (lockedUser && me.user_id !== lockedUser.user_id) {
          forgetTrail();
          window.location.replace("/");
          return;
        }
        resetSessionEnded();
        persistUser(me);
        setUser(me);
        finishUnlock();
        setUnlockedElsewhere((n) => n + 1);
      })();
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [lock, becomeAnon, finishUnlock]);

  const login: AuthState["login"] = React.useCallback(
    async (email, password) => {
      const r = await tenant<LoginResponse>("/auth/login", {
        method: "POST",
        auth: false,
        body: { email, password },
      });
      if ("pending_2fa" in r) {
        setPendingToken(r.pending_token);
        return { pending2fa: true };
      }
      acceptTokens(r);
      return { pending2fa: false };
    },
    [acceptTokens],
  );

  const verify2fa: AuthState["verify2fa"] = React.useCallback(
    async (code) => {
      if (!pendingToken) throw new Error("No 2FA challenge in progress");
      const r = await tenant<TokenResponse & { credential_id?: string }>("/auth/2fa/verify", {
        method: "POST",
        auth: false,
        body: { pending_token: pendingToken, code },
      });
      const accepted = acceptTokens(r);
      // A passkey that opened this challenge comes back named here, so the
      // device still learns which credential it holds (see twoFaChallenge).
      if (accepted && r.credential_id) {
        passkeyDeviceStore.add(r.user.email, r.credential_id);
        void keepDeviceStorage();
      }
      // `pendingToken`, NOT []: an empty array captures `null` from the first
      // render forever, and 2FA would never complete.
    },
    [pendingToken, acceptTokens],
  );

  const pinLogin: AuthState["pinLogin"] = React.useCallback(
    async (email, pin) => {
      const who = email.trim().toLowerCase();
      try {
        const r = await tenant<LoginResponse>("/auth/pin/login", {
          method: "POST",
          auth: false,
          body: { email: who, pin },
        });
        if ("pending_2fa" in r) {
          setPendingToken(r.pending_token);
          return { pending2fa: true };
        }
        acceptTokens(r);
        return { pending2fa: false };
      } catch (e) {
        // Switched off (too many misses) or never set: the account has no PIN
        // any more, on any device — stop offering one.
        if (e instanceof ApiError && (e.code === "PIN_LOCKED" || e.code === "PIN_LOGIN_UNAVAILABLE")) {
          lastSessionStore.setQuickPin(who, false);
        }
        throw e;
      }
    },
    [acceptTokens],
  );

  const passkeyLogin: AuthState["passkeyLogin"] = React.useCallback(
    async (email?: string) => {
      const who = email ? email.trim().toLowerCase() : undefined;
      const { assertion, challengeToken } = await passkeyAssertion({
        email: who,
        credentialIds: who ? passkeyDeviceStore.ids(who) : [],
      });
      let r: (TokenResponse & { credential_id?: string }) | PendingTwoFa;
      try {
        r = await tenant<(TokenResponse & { credential_id?: string }) | PendingTwoFa>("/auth/passkey/login/verify", {
          method: "POST",
          auth: false,
          body: { assertion, challengeToken, ...(who ? { email: who } : {}) },
        });
      } catch (e) {
        // The account no longer holds this device's passkey: forget it here so
        // the next visit does not lead with a passkey that cannot work.
        // This is a REVOCATION (removed in My security, here or elsewhere) —
        // the one thing that takes a passkey off a device — so the device's
        // own passkey manager is told too, and stops offering it.
        if (e instanceof ApiError && e.code === "PASSKEY_REVOKED") {
          const gone = (e.fields as { credential_id?: string } | undefined)?.credential_id || String(assertion.id);
          if (who) passkeyDeviceStore.forgetId(who, gone);
          void signalPasskeyGone(gone);
        }
        throw e;
      }
      if ("pending_2fa" in r) {
        // The ceremony passed; the account still wants its code. The credential
        // is remembered on the other side of that, where the account's email is
        // known — the challenge carries the credential id for us.
        setPendingToken(r.pending_token);
        return { pending2fa: true };
      }
      if (!acceptTokens(r)) return { pending2fa: false };
      // A ceremony that COMPLETED is proof this device holds the credential:
      // lead with it next time, scoped to exactly this one — and ask the
      // browser never to evict the record of it.
      passkeyDeviceStore.add(r.user.email, r.credential_id || String(assertion.id));
      void keepDeviceStorage();
      return { pending2fa: false };
    },
    [acceptTokens],
  );

  const logout: AuthState["logout"] = React.useCallback(async () => {
    // A call this person is on, in any tab, ends first, and the last piece of
    // its recording goes up: after this nothing here may speak for them. Who
    // signs out was asked before (sign-out-dialog.tsx).
    await endCallInAnyTab();
    if (!tokenStore.isLocked()) {
      try {
        await tenant("/auth/logout", { method: "POST" });
      } catch {
        /* @silent:teardown */
      }
    }
    tokenStore.clear();
    tokenStore.setLocked(false);
    sessionClock.clear();
    signingWindow.clear();
    persistUser(null);
    // Clear the SESSION's persisted state — tokens, cached user, theme and env
    // preferences — and nothing that describes the device: who it belongs to,
    // the passkeys on it, the time clock's hardware id, the passkey-offer
    // answers. Those are never read back or rewritten here (device-keys.ts), so
    // no sign-out, however it ends, can make the device forget its person or
    // its passkey. Removing a passkey in My security is the only way off.
    clearSessionKeepDevice();
    tokenStore.forgetEnv();
    // And what this person's pages had loaded, and their steps, as in becomeAnon.
    queryClient.clear();
    forgetTrail();
    comings.current += 1;
    setUser(null);
    setLockReason(null);
    statusRef.current = "anon";
    setStatus("anon");
  }, []);

  const lockNow: AuthState["lockNow"] = React.useCallback(async () => {
    if (statusRef.current !== "authed") return;
    // End the session server-side FIRST, while the token still works: a lock
    // that left the session alive would only be a curtain.
    try {
      await tenant("/auth/logout", { method: "POST", retry: false });
    } catch {
      /* @silent:teardown — the tokens are wiped below either way. */
    }
    lock("manual");
  }, [lock]);

  const abandonLock: AuthState["abandonLock"] = React.useCallback(() => {
    tokenStore.clear();
    tokenStore.setLocked(false);
    sessionClock.clear();
    persistUser(null);
    forgetTrail();
    // The next sign-in in this tab is for SOMEONE ELSE — a blank form, not the
    // previous person's greeting. The device does not forget that person: the
    // greeting and their passkey are still here ("Continue as …" goes back).
    lastSessionStore.someoneElse.start();
    try {
      localStorage.removeItem(LOCK_KEY);
    } catch {
      /* @silent:storage */
    }
    // A full reload, not a state change: the previous person's data is in memory
    // behind the blur, and the next person must start from nothing.
    window.location.replace("/login");
  }, []);

  const patchUser = React.useCallback(
    (partial: Partial<User>) =>
      setUser((u) => {
        if (!u) return u;
        const next = { ...u, ...partial };
        persistUser(next);
        lastSessionStore.fromUser(next);
        return next;
      }),
    [],
  );

  /**
   * PERF S14. The value is memoised so the context identity changes only when
   * the auth state genuinely does — AuthProvider wraps the whole app, and a new
   * value every render re-renders every consumer in the tree. `verify2fa`
   * carries the render state it reads (`pendingToken`); everything else is
   * stable.
   */
  const value = React.useMemo(
    () => ({
      user,
      status,
      lockReason,
      unlockedElsewhere,
      pendingToken,
      login,
      verify2fa,
      pinLogin,
      passkeyLogin,
      logout,
      lockNow,
      abandonLock,
      patchUser,
    }),
    [
      user,
      status,
      lockReason,
      unlockedElsewhere,
      pendingToken,
      login,
      verify2fa,
      pinLogin,
      passkeyLogin,
      logout,
      lockNow,
      abandonLock,
      patchUser,
    ],
  );

  return <AuthCtx.Provider value={value}>{children}</AuthCtx.Provider>;
}

export function useAuth() {
  const ctx = React.useContext(AuthCtx);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}
