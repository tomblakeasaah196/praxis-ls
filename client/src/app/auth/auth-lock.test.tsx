/**
 * The lock, as a state machine: when an authenticated session becomes
 * "locked", what that does to the tokens, and who may bring it back.
 *
 *   · an hour with no activity in any tab      → locked (inactivity_timeout)
 *   · eight hours pass while the person works  → told once, locked at the next pause
 *   · something they are waiting on (upload)   → never locked under it
 *   · the server ends the session mid-use      → locked, NOT signed out
 *   · another tab locks                        → locked here too
 *   · the same person signs back in            → authed, in place
 *   · a DIFFERENT person's tokens arrive       → the page reloads instead
 *   · "Lock screen" from the menu              → the session ends server-side first
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, act, waitFor } from "@testing-library/react";

const tenant = vi.fn();
const tryRefresh = vi.fn();
vi.mock("@/lib/api-client", async () => {
  const actual = await vi.importActual<typeof import("@/lib/api-client")>("@/lib/api-client");
  return {
    ...actual,
    tenant: (...a: unknown[]) => tenant(...a),
    tryRefresh: () => tryRefresh(),
  };
});
vi.mock("@/lib/connection", () => ({
  onReconnect: () => () => {},
  probeNow: async () => true,
  reportUnreachable: () => {},
}));
vi.mock("@/lib/query-client", () => ({ queryClient: { invalidateQueries: vi.fn(async () => {}), clear: vi.fn() } }));

import { AuthProvider, useAuth } from "./auth-context";
import { SESSION_ENDED_EVENT } from "@/lib/api-client";
import { queryClient } from "@/lib/query-client";
import { tokenStore } from "@/lib/token-store";
import { sessionClock } from "@/lib/session-clock";
import { activity } from "@/lib/activity";
import { lastSessionStore } from "@/lib/last-session";
import { registerLiveCall } from "@/lib/live-call";
import { passkeyDeviceStore } from "@/lib/passkey-devices";

const AMA = { user_id: "u-ama", email: "ama@acme.cm", display_name: "Ama Nkeng" };
const KOFI = { user_id: "u-kofi", email: "kofi@acme.cm", display_name: "Kofi" };

let api: ReturnType<typeof useAuth> | null = null;
function Probe() {
  api = useAuth();
  return <p data-testid="status">{api.status}</p>;
}
const status = () => screen.getByTestId("status").textContent;

async function bootSignedIn() {
  tokenStore.setRefresh("refresh-1");
  localStorage.setItem("praxis.user", JSON.stringify(AMA));
  tryRefresh.mockImplementation(async () => {
    tokenStore.setAccess("access-1");
    sessionClock.set(8 * 3600);
    return true;
  });
  render(
    <AuthProvider>
      <Probe />
    </AuthProvider>,
  );
  await waitFor(() => expect(status()).toBe("authed"));
}

const replace = vi.fn();
beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  activity.reset();
  tokenStore.clear();
  tokenStore.setLocked(false);
  tenant.mockReset();
  tenant.mockImplementation(async (path: string) => (path === "/auth/me" ? AMA : {}));
  tryRefresh.mockReset();
  replace.mockClear();
  vi.mocked(queryClient.clear).mockClear();
  vi.stubGlobal("location", { ...window.location, replace });
  api = null;
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("a call this person is on (owner, 29/12/2026)", () => {
  let on = true;
  const said: string[] = [];
  beforeEach(() => {
    on = true;
    said.length = 0;
    registerLiveCall({
      on: () => on,
      end: async () => {
        on = false;
        said.push("hung up");
        await Promise.resolve();
        said.push(tokenStore.getAccess() ? "recording up, still signed in" : "recording up, too late");
      },
    });
    tenant.mockImplementation(async (path: string) => {
      if (path === "/auth/logout") said.push("signed out");
      return path === "/auth/me" ? AMA : {};
    });
  });
  afterEach(() => { on = false; });

  it("signing out ends it and lets its recording go up, before the session goes", async () => {
    await bootSignedIn();
    await act(async () => { await api?.logout(); });
    expect(said).toEqual(["hung up", "recording up, still signed in", "signed out"]);
    expect(status()).toBe("anon");
  });

  it("locking does not end it", async () => {
    await bootSignedIn();
    await act(async () => { await api?.lockNow(); });
    expect(status()).toBe("locked");
    expect(on).toBe(true);
  });
});

describe("the lock", () => {
  it("locks — not signs out — when the server ends the session mid-use", async () => {
    await bootSignedIn();

    act(() => {
      window.dispatchEvent(new CustomEvent(SESSION_ENDED_EVENT, { detail: { reason: "inactivity_timeout" } }));
    });

    expect(status()).toBe("locked");
    expect(api?.lockReason).toBe("inactivity_timeout");
    // The person behind the lock is still known (the lock screen greets them)…
    expect(api?.user?.email).toBe(AMA.email);
    // …but nothing that could act for them survives.
    expect(tokenStore.getAccess()).toBeNull();
    expect(tokenStore.getRefresh()).toBeNull();
    expect(tokenStore.isLocked()).toBe(true);
  });

  it("locks after an hour with no activity in any tab, on its own", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await bootSignedIn();
    await act(async () => {
      vi.advanceTimersByTime(59 * 60_000);
    });
    expect(status()).toBe("authed");
    await act(async () => {
      vi.advanceTimersByTime(61_000 + 15_000);
    });
    expect(status()).toBe("locked");
    expect(api?.lockReason).toBe("inactivity_timeout");
    // The server session is ended too, not just curtained.
    expect(tenant).toHaveBeenCalledWith("/auth/logout", expect.objectContaining({ method: "POST" }));
  });

  it("never locks a person who is working, however long they work", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await bootSignedIn();
    // A key every nine minutes for ten hours, straight through the eight-hour
    // mark, with no request made: never locked.
    for (let i = 0; i < 67; i++) {
      await act(async () => {
        vi.advanceTimersByTime(9 * 60_000);
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "a" }));
      });
    }
    expect(status()).toBe("authed");
  });

  it("counts activity in another tab of the workspace", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await bootSignedIn();
    for (let i = 0; i < 4; i++) {
      await act(async () => {
        vi.advanceTimersByTime(25 * 60_000);
        // The other window writes its last activity to the shared key.
        localStorage.setItem(activity.KEY, String(Date.now()));
      });
    }
    expect(status()).toBe("authed");
  });

  it("never locks under an upload in progress", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await bootSignedIn();
    const release = activity.hold();
    await act(async () => {
      vi.advanceTimersByTime(90 * 60_000);
    });
    expect(status()).toBe("authed");
    release();
    await act(async () => {
      vi.advanceTimersByTime(61 * 60_000);
    });
    expect(status()).toBe("locked");
  });

  it("a wake after the limit locks: the movement that woke the screen does not count", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await bootSignedIn();
    // The laptop sleeps: time passes with no timer firing...
    vi.setSystemTime(Date.now() + 2 * 60 * 60_000);
    // ...and the first thing that happens is the mouse.
    act(() => {
      window.dispatchEvent(new MouseEvent("pointermove"));
    });
    expect(status()).toBe("locked");
    expect(api?.lockReason).toBe("inactivity_timeout");
  });

  it("at eight hours, a person who is working is told once and carries on", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await bootSignedIn();
    act(() => {
      sessionClock.set(1); // one second left of the eight hours
    });
    await act(async () => {
      vi.advanceTimersByTime(16_000);
    });
    expect(status()).toBe("authed");
    // Working through it: still not locked.
    for (let i = 0; i < 6; i++) {
      await act(async () => {
        vi.advanceTimersByTime(5 * 60_000);
        window.dispatchEvent(new MouseEvent("pointerdown"));
      });
    }
    expect(status()).toBe("authed");
    // The first ten-minute pause locks.
    await act(async () => {
      vi.advanceTimersByTime(10 * 60_000 + 15_000);
    });
    expect(status()).toBe("locked");
    expect(api?.lockReason).toBe("session_max_age");
  });

  it("at eight hours, a person already away locks at once", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await bootSignedIn();
    await act(async () => {
      vi.advanceTimersByTime(12 * 60_000);
    });
    act(() => {
      sessionClock.set(1);
    });
    await act(async () => {
      vi.advanceTimersByTime(16_000);
    });
    expect(status()).toBe("locked");
    expect(api?.lockReason).toBe("session_max_age");
  });

  it("locks when another tab locks the shared session", async () => {
    await bootSignedIn();
    localStorage.setItem("praxis.session.locked", JSON.stringify({ reason: "manual" }));
    act(() => {
      window.dispatchEvent(new StorageEvent("storage", { key: "praxis.refresh", newValue: null }));
    });
    expect(status()).toBe("locked");
    expect(api?.lockReason).toBe("manual");
  });

  it("unlocks in place when the same person signs back in", async () => {
    await bootSignedIn();
    act(() => {
      window.dispatchEvent(new CustomEvent(SESSION_ENDED_EVENT, { detail: { reason: "session_max_age" } }));
    });
    tenant.mockImplementation(async (path: string) =>
      path === "/auth/login"
        ? { access_token: "access-2", refresh_token: "refresh-2", session_expires_in: 28800, user: AMA }
        : AMA,
    );

    await act(async () => {
      await api?.login(AMA.email, "correct horse");
    });

    expect(status()).toBe("authed");
    expect(tokenStore.isLocked()).toBe(false);
    expect(tokenStore.getAccess()).toBe("access-2");
    expect(replace).not.toHaveBeenCalled();
    expect(sessionClock.msLeft()).toBeGreaterThan(28_000_000);
  });

  it("reloads instead of unlocking when a DIFFERENT person's tokens arrive", async () => {
    await bootSignedIn();
    act(() => {
      window.dispatchEvent(new CustomEvent(SESSION_ENDED_EVENT, { detail: { reason: "session_max_age" } }));
    });
    tenant.mockImplementation(async () => ({ access_token: "k", refresh_token: "k", user: KOFI }));

    await act(async () => {
      await api?.login(KOFI.email, "pw");
    });

    // Ama's data is still in memory behind the blur; Kofi does not get to see it.
    expect(replace).toHaveBeenCalledWith("/");
    expect(status()).toBe("locked");
  });

  it("'Lock screen' ends the session server-side before locking", async () => {
    await bootSignedIn();
    await act(async () => {
      await api?.lockNow();
    });
    expect(tenant).toHaveBeenCalledWith("/auth/logout", expect.objectContaining({ method: "POST" }));
    expect(status()).toBe("locked");
    expect(api?.lockReason).toBe("manual");
  });

  it("a session that never got going falls back to signed-out, not a lock", async () => {
    render(
      <AuthProvider>
        <Probe />
      </AuthProvider>,
    );
    await waitFor(() => expect(status()).toBe("anon"));
    act(() => {
      window.dispatchEvent(new CustomEvent(SESSION_ENDED_EVENT, { detail: { reason: "revoked" } }));
    });
    expect(status()).toBe("anon");
  });
});

/**
 * Owner decision, 29 Sep 2026: the ONLY thing that takes a passkey off a device
 * is removing it in My security. Signing out, and "Not you?" on the lock
 * screen, end sessions — they never erase what the device knows about its
 * person or which passkey lives on it.
 */
describe("TEST or LIVE, through a lock and a sign-out (APP-23)", () => {
  /** This window is on TEST; another one has since switched to LIVE. */
  async function onTestWhileAnotherWentLive() {
    await bootSignedIn();
    tokenStore.setEnv("sandbox");
    localStorage.setItem("praxis.env", "live");
  }
  const keptForTheNextPage = () => sessionStorage.getItem("praxis.env.window");

  it("a lock keeps TEST, for the same person to come back to", async () => {
    await onTestWhileAnotherWentLive();
    await act(async () => {
      await api?.lockNow();
    });
    expect(status()).toBe("locked");
    expect(tokenStore.getEnv()).toBe("sandbox");
    expect(keptForTheNextPage()).toBe("sandbox");
  });

  it("signing out forgets it: the next sign-in here starts in LIVE, as it always has", async () => {
    await onTestWhileAnotherWentLive();
    await act(async () => {
      await api?.logout();
    });
    expect(status()).toBe("anon");
    expect(keptForTheNextPage()).toBeNull();
    expect(tokenStore.getEnv()).toBe("live");
  });

  it("so does being signed out from another window, which signs out this one too", async () => {
    await onTestWhileAnotherWentLive();
    localStorage.removeItem("praxis.user");
    act(() => {
      window.dispatchEvent(new StorageEvent("storage", { key: "praxis.user", newValue: null }));
    });
    expect(status()).toBe("anon");
    expect(keptForTheNextPage()).toBeNull();
    expect(tokenStore.getEnv()).toBe("live");
  });

  it("a session that ends by itself does not: TEST is still there after signing in", async () => {
    await onTestWhileAnotherWentLive();
    act(() => {
      window.dispatchEvent(new CustomEvent(SESSION_ENDED_EVENT, { detail: { reason: "session_max_age" } }));
    });
    expect(keptForTheNextPage()).toBe("sandbox");
  });
});

describe("the next person starts from nothing", () => {
  // A sign-out keeps the page: until 22/12/2026 it kept the query cache too, and
  // whoever signed in next was shown what the last person's pages had loaded.
  it("signing out forgets what this person's pages had loaded", async () => {
    await bootSignedIn();
    expect(queryClient.clear).not.toHaveBeenCalled();
    await act(async () => {
      await api?.logout();
    });
    expect(status()).toBe("anon");
    expect(queryClient.clear).toHaveBeenCalledTimes(1);
  });

  it("so does being signed out from another tab", async () => {
    await bootSignedIn();
    act(() => {
      window.dispatchEvent(new StorageEvent("storage", { key: null, newValue: null }));
    });
    expect(status()).toBe("anon");
    expect(queryClient.clear).toHaveBeenCalled();
  });

  it("a slow answer about the person before never becomes the person here", async () => {
    const answers: ((user: typeof AMA) => void)[] = [];
    tenant.mockImplementation((path: string, options?: { body?: { email?: string } }) => {
      if (path === "/auth/login")
        return Promise.resolve({ access_token: "a", refresh_token: "r", user: options?.body?.email === AMA.email ? AMA : KOFI });
      if (path === "/auth/me") return new Promise((resolve) => answers.push(resolve));
      return Promise.resolve({});
    });
    render(
      <AuthProvider>
        <Probe />
      </AuthProvider>,
    );
    await waitFor(() => expect(status()).toBe("anon"));
    await act(async () => {
      await api?.login(AMA.email, "secret");
      await api?.logout();
      await api?.login(KOFI.email, "secret");
    });
    await act(async () => answers[0](AMA));
    expect(api?.user?.user_id).toBe(KOFI.user_id);
    expect(JSON.parse(localStorage.getItem("praxis.user") ?? "{}").user_id).toBe(KOFI.user_id);
  });

  it("a page that opens on the wrong person's name is put right by the server", async () => {
    tenant.mockImplementation(async (path: string) => (path === "/auth/me" ? KOFI : {}));
    await bootSignedIn();
    await waitFor(() => expect(api?.user?.user_id).toBe(KOFI.user_id));
    expect(JSON.parse(localStorage.getItem("praxis.user") ?? "{}").user_id).toBe(KOFI.user_id);
  });

  describe("the steps the back arrow lists", () => {
    const STEPS = "praxis.navTrail.v1";
    beforeEach(() => sessionStorage.setItem(STEPS, "the pages and records Ama had open"));

    it("go with a sign-out", async () => {
      await bootSignedIn();
      await act(async () => void (await api!.logout()));
      expect(sessionStorage.getItem(STEPS)).toBeNull();
    });

    it("go when this person is signed out from another tab", async () => {
      await bootSignedIn();
      act(() => void window.dispatchEvent(new StorageEvent("storage", { key: "praxis.user", newValue: null })));
      await waitFor(() => expect(status()).toBe("anon"));
      expect(sessionStorage.getItem(STEPS)).toBeNull();
    });

    it("stay behind a locked screen, and are there for the person who unlocks it", async () => {
      await bootSignedIn();
      await act(async () => void (await api!.lockNow()));
      expect(status()).toBe("locked");
      expect(sessionStorage.getItem(STEPS)).not.toBeNull();
      tenant.mockImplementation(async (path: string) =>
        path === "/auth/me" ? AMA : { access_token: "a2", refresh_token: "r2", user: AMA },
      );
      await act(async () => void (await api!.login(AMA.email, "pw")));
      expect(status()).toBe("authed");
      expect(sessionStorage.getItem(STEPS)).not.toBeNull();
    });

    it("go with 'Not you?'", async () => {
      await bootSignedIn();
      await act(async () => void (await api!.lockNow()));
      act(() => api!.abandonLock());
      expect(sessionStorage.getItem(STEPS)).toBeNull();
    });

    it("go when somebody else signs in at the locked screen", async () => {
      await bootSignedIn();
      await act(async () => void (await api!.lockNow()));
      tenant.mockImplementation(async (path: string) =>
        path === "/auth/me" ? KOFI : { access_token: "a2", refresh_token: "r2", user: KOFI },
      );
      await act(async () => void (await api!.login(KOFI.email, "pw")));
      expect(sessionStorage.getItem(STEPS)).toBeNull();
    });
  });

  it("a lock keeps it, for the same person to come back to", async () => {
    await bootSignedIn();
    act(() => {
      window.dispatchEvent(new CustomEvent(SESSION_ENDED_EVENT, { detail: { reason: "inactivity_timeout" } }));
    });
    expect(status()).toBe("locked");
    expect(queryClient.clear).not.toHaveBeenCalled();
  });
});

describe("the device forgets nothing", () => {
  it("signing out removes the session and keeps the device's person and passkey", async () => {
    await bootSignedIn();
    lastSessionStore.set({ email: AMA.email, display_name: AMA.display_name, has_quick_pin: true });
    passkeyDeviceStore.add(AMA.email, "cred-ama");
    localStorage.setItem("praxis.device.id", "hw-1");
    localStorage.setItem("praxis.theme", "dark");

    await act(async () => {
      await api?.logout();
    });

    expect(status()).toBe("anon");
    expect(tokenStore.getRefresh()).toBeFalsy();
    expect(localStorage.getItem("praxis.user")).toBeNull();
    // Session preferences go…
    expect(localStorage.getItem("praxis.theme")).toBeNull();
    // …the device's own facts stay, untouched.
    expect(lastSessionStore.get()).toMatchObject({ email: AMA.email, has_quick_pin: true });
    expect(passkeyDeviceStore.ids(AMA.email)).toEqual(["cred-ama"]);
    expect(localStorage.getItem("praxis.device.id")).toBe("hw-1");
  });

  it("'Not you?' on the lock screen opens a blank sign-in without forgetting the person", async () => {
    await bootSignedIn();
    lastSessionStore.set({ email: AMA.email, display_name: AMA.display_name });
    passkeyDeviceStore.add(AMA.email, "cred-ama");
    act(() => {
      window.dispatchEvent(new CustomEvent(SESSION_ENDED_EVENT, { detail: { reason: "revoked" } }));
    });
    expect(status()).toBe("locked");

    act(() => api?.abandonLock());

    expect(replace).toHaveBeenCalledWith("/login");
    expect(lastSessionStore.someoneElse.active()).toBe(true);
    expect(lastSessionStore.get()?.email).toBe(AMA.email);
    expect(passkeyDeviceStore.ids(AMA.email)).toEqual(["cred-ama"]);
  });
});

describe("the Quick PIN, from any device", () => {
  it("signs in with the email and PIN alone — no device id is sent", async () => {
    render(
      <AuthProvider>
        <Probe />
      </AuthProvider>,
    );
    await waitFor(() => expect(status()).toBe("anon"));
    tenant.mockImplementation(async (path: string) =>
      path === "/auth/pin/login"
        ? { access_token: "a", refresh_token: "r", session_expires_in: 7200, user: { ...AMA, has_quick_pin: true } }
        : path === "/auth/me"
          ? { ...AMA, has_quick_pin: true }
          : {},
    );

    let r: { pending2fa: boolean } | undefined;
    await act(async () => {
      r = await api?.pinLogin(" AMA@acme.cm ", "4817");
    });

    expect(r).toEqual({ pending2fa: false });
    expect(tenant).toHaveBeenCalledWith("/auth/pin/login", expect.objectContaining({ body: { email: AMA.email, pin: "4817" } }));
    expect(status()).toBe("authed");
    expect(lastSessionStore.get()).toMatchObject({ email: AMA.email, has_quick_pin: true });
  });

  it("hands over to the authenticator code on an account that has one", async () => {
    render(
      <AuthProvider>
        <Probe />
      </AuthProvider>,
    );
    await waitFor(() => expect(status()).toBe("anon"));
    tenant.mockImplementation(async (path: string) =>
      path === "/auth/pin/login" ? { pending_2fa: true, pending_token: "p-1" } : {},
    );

    let r: { pending2fa: boolean } | undefined;
    await act(async () => {
      r = await api?.pinLogin(AMA.email, "4817");
    });

    expect(r).toEqual({ pending2fa: true });
    expect(status()).toBe("anon");
    expect(api?.pendingToken).toBe("p-1");
  });
});
