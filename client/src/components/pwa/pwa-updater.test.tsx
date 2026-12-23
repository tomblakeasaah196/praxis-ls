/**
 * PwaUpdater — the "Update" button must never be dead.
 *
 * The reported bug was a banner whose button did nothing: clicked five times,
 * no reaction, and the only escape was Ctrl+F5. Two independent causes, both in
 * the paths vite-plugin-pwa/workbox-window drive by default:
 *
 *   1. `messageSkipWaiting()` is a silent no-op when `registration.waiting` is
 *      null — no error, no reload.
 *   2. The plugin's reload is gated on `event.isUpdate`, which is latched at
 *      registration as `Boolean(navigator.serviceWorker.controller)`. Ctrl+F5
 *      bypasses the SW, so the page loads uncontrolled and `isUpdate` is false
 *      — meaning the hard refresh users do to escape the bug is precisely what
 *      arms it for next time.
 *
 * These tests assert the outcome the user actually cares about, in every SW
 * state: a click ends in a reload.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const needRefreshState = { current: true };
const registerOptions: { current: { onRegisterError?: (e: unknown) => void } } = { current: {} };
const reportMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/error-reporting", async (orig) => ({
  ...(await orig<typeof import("@/lib/error-reporting")>()),
  reportClientError: (r: unknown) => reportMock(r),
}));

// Stand in for the plugin's virtual module. It reports "an update is ready" but
// deliberately exposes no working reload of its own — the component must not
// depend on one.
vi.mock("virtual:pwa-register/react", () => ({
  useRegisterSW: (options: { onRegisterError?: (e: unknown) => void }) => {
    registerOptions.current = options;
    return {
      offlineReady: [false, vi.fn()],
      needRefresh: [needRefreshState.current, vi.fn()],
      updateServiceWorker: vi.fn(),
    };
  },
}));

vi.mock("@/app/branding/branding-context", () => ({
  useBranding: () => ({
    pwa: { updateButton: "Update", updateTitle: null, updateBody: null },
  }),
}));

import { __resetPwaUpdate } from "@/lib/pwa-update";
import { PwaUpdater } from "./pwa-updater";

/** Minimal ServiceWorker stub that records what it was told. */
function makeWorker(state = "installed") {
  const listeners: Record<string, ((e?: unknown) => void)[]> = {};
  return {
    state,
    postMessage: vi.fn(),
    addEventListener: (type: string, fn: () => void) => {
      (listeners[type] ??= []).push(fn);
    },
    fire: (type: string) => (listeners[type] ?? []).forEach((f) => f()),
  };
}

function installSwMock(registration: unknown) {
  const controllerChange: (() => void)[] = [];
  const sw = {
    controller: null,
    getRegistration: vi.fn().mockResolvedValue(registration),
    addEventListener: (type: string, fn: () => void) => {
      if (type === "controllerchange") controllerChange.push(fn);
    },
  };
  Object.defineProperty(navigator, "serviceWorker", {
    value: sw,
    configurable: true,
    writable: true,
  });
  return {
    sw,
    fireControllerChange: () => controllerChange.forEach((f) => f()),
  };
}

let reload: ReturnType<typeof vi.fn>;

beforeEach(() => {
  // The staged-build flag and the "applying" latch are module state now
  // (lib/pwa-update.ts) so the rail's refresh control can read them too. Module
  // state outlives a test: without this, the first case's apply leaves
  // `applying` true and every later case finds a button reading "Updating…".
  __resetPwaUpdate();
  needRefreshState.current = true;
  reload = vi.fn();
  Object.defineProperty(window, "location", {
    value: { ...window.location, reload },
    configurable: true,
    writable: true,
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("PwaUpdater — clicking Update always reloads", () => {
  it("skip-waits the parked worker and reloads when it takes control", async () => {
    const waiting = makeWorker();
    const { fireControllerChange } = installSwMock({
      waiting,
      installing: null,
    });

    render(<PwaUpdater />);
    await userEvent.click(screen.getByRole("button", { name: "Update" }));

    await waitFor(() =>
      expect(waiting.postMessage).toHaveBeenCalledWith({
        type: "SKIP_WAITING",
      }),
    );

    // Nothing has reloaded yet — we wait for control to change hands so the new
    // build serves the next load, rather than the old worker serving stale HTML.
    expect(reload).not.toHaveBeenCalled();

    fireControllerChange();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("reloads immediately when there is no waiting worker (bug 1: the silent no-op)", async () => {
    installSwMock({ waiting: null, installing: null });

    render(<PwaUpdater />);
    await userEvent.click(screen.getByRole("button", { name: "Update" }));

    // The old path posted nothing and returned; the button was simply dead.
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
  });

  it("reloads even if control never changes hands (backstop)", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const waiting = makeWorker();
    installSwMock({ waiting, installing: null });

    render(<PwaUpdater />);
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    await user.click(screen.getByRole("button", { name: "Update" }));

    await waitFor(() => expect(waiting.postMessage).toHaveBeenCalled());
    expect(reload).not.toHaveBeenCalled();

    // controllerchange never fires — a wedged worker. The click must still land.
    await vi.advanceTimersByTimeAsync(1600);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("does not sit on 'Updating…' waiting for a download — it reloads now", async () => {
    const installing = makeWorker("installing");
    installSwMock({ waiting: null, installing });

    render(<PwaUpdater />);
    await userEvent.click(screen.getByRole("button", { name: "Update" }));

    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    expect(installing.postMessage).not.toHaveBeenCalled();
  });

  it("reloads exactly once even if the user clicks repeatedly", async () => {
    const waiting = makeWorker();
    const { fireControllerChange } = installSwMock({
      waiting,
      installing: null,
    });

    render(<PwaUpdater />);
    const btn = screen.getByRole("button", { name: "Update" });
    await userEvent.click(btn);

    // The button reports it is working, so a click is never ambiguous.
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Updating…" })).toBeDisabled(),
    );

    fireControllerChange();
    fireControllerChange();
    expect(reload).toHaveBeenCalledTimes(1);
  });
});

describe("PwaUpdater — the toast does not wait for the plugin", () => {
  it("shows a build the plugin never reported (found while a phone was relaunching the app)", async () => {
    // The plugin says nothing: its `updatefound` listener was attached after the
    // browser's own launch check had already found the build.
    needRefreshState.current = false;
    const installing = makeWorker("installing");
    installSwMock({
      active: makeWorker("activated"),
      waiting: null,
      installing,
    });

    render(<PwaUpdater />);
    await waitFor(() =>
      expect(navigator.serviceWorker.getRegistration).toHaveBeenCalled(),
    );
    // Still downloading: offering it now would make the click wait.
    expect(screen.queryByRole("button", { name: "Update" })).toBeNull();

    act(() => {
      installing.state = "installed";
      installing.fire("statechange");
    });

    expect(
      await screen.findByRole("button", { name: "Update" }),
    ).toBeInTheDocument();
  });

  it("stays quiet on a first install — that is offline-ready, not a new version", async () => {
    needRefreshState.current = false;
    installSwMock({ active: null, waiting: null, installing: makeWorker("installing") });

    render(<PwaUpdater />);
    await waitFor(() =>
      expect(navigator.serviceWorker.getRegistration).toHaveBeenCalled(),
    );

    expect(screen.queryByRole("button", { name: "Update" })).toBeNull();
  });
});

/** Fault 2c359231: the first download of the worker was dropped. */
describe("PwaUpdater, when the worker does not register", () => {
  const dropped = () => new TypeError("An unknown error occurred when fetching the script.");

  beforeEach(() => {
    reportMock.mockClear();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.stubGlobal("fetch", vi.fn(async () => ({ status: 200 })));
    needRefreshState.current = false;
    vi.useFakeTimers();
  });
  afterEach(() => vi.unstubAllGlobals());

  it("tries again and reports nothing when the next try works", async () => {
    const { sw } = installSwMock(undefined);
    const register = vi.fn().mockResolvedValue({ waiting: null, installing: null });
    Object.assign(sw, { register });
    render(<PwaUpdater />);
    registerOptions.current.onRegisterError?.(dropped());
    expect(reportMock).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(register).toHaveBeenCalledTimes(1);
    expect(reportMock).not.toHaveBeenCalled();
  });

  it("reports a worker that will not register while the server answers", async () => {
    const { sw } = installSwMock(undefined);
    Object.assign(sw, { register: vi.fn().mockRejectedValue(dropped()) });
    render(<PwaUpdater />);
    registerOptions.current.onRegisterError?.(dropped());
    await vi.advanceTimersByTimeAsync(120_000);
    expect(reportMock).toHaveBeenCalledTimes(1);
    expect(reportMock).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "worker", severity: "warning", detail: expect.objectContaining({ where: "service worker registration" }) }),
    );
  });

  it("leaves a browser that forbids workers alone", async () => {
    const { sw } = installSwMock(undefined);
    const register = vi.fn();
    Object.assign(sw, { register });
    render(<PwaUpdater />);
    registerOptions.current.onRegisterError?.(new DOMException("no", "SecurityError"));
    await vi.advanceTimersByTimeAsync(120_000);
    expect(register).not.toHaveBeenCalled();
    expect(reportMock).not.toHaveBeenCalled();
  });
});
