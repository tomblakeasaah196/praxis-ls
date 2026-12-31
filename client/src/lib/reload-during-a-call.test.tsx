/**
 * NOTHING RELOADS THE PAGE DURING A CALL (owner, 29/12/2026). What nobody asked
 * for waits in silence until the call is over; what a person presses asks first,
 * because it ends the call. The one exception is the Live/Test switch: it has to
 * load the page anew, and the call comes back after it (owner, 31/12/2026).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClientProvider } from "@tanstack/react-query";

vi.mock("@/lib/error-reporting", () => ({ reportClientError: () => {} }));
vi.mock("virtual:pwa-register/react", () => ({
  useRegisterSW: () => ({ offlineReady: [false, () => {}], needRefresh: [true, () => {}] }),
}));
vi.mock("@/app/branding/branding-context", () => ({ useBranding: () => ({ branding: {}, pwa: {} }) }));

let reload: ReturnType<typeof vi.fn>;
let worker: EventTarget & { getRegistration: () => Promise<unknown>; controller: object };
/** Fresh modules: they listen to the worker from the moment they load. */
const load = async () => {
  vi.resetModules();
  const { activity } = await import("./activity");
  const live = await import("./live-call");
  let on = false;
  let release = () => {};
  const end = vi.fn(async () => { on = false; release(); });
  live.registerLiveCall({ on: () => on, end });
  return {
    activity, end,
    startCall: () => { on = true; release = activity.hold("call"); },
    endCall: () => { on = false; release(); },
  };
};

beforeEach(() => {
  sessionStorage.clear();
  reload = vi.fn();
  Object.defineProperty(window, "location", { value: { ...window.location, reload }, configurable: true, writable: true });
  worker = Object.assign(new EventTarget(), { getRegistration: async () => undefined, controller: {} });
  Object.defineProperty(navigator, "serviceWorker", { configurable: true, value: worker });
});
afterEach(() => {
  vi.useRealTimers();
  Reflect.deleteProperty(navigator, "serviceWorker");
});

describe("a reload nobody asked for waits for the end of the call", () => {
  it("an update taken in another window, which the update plugin answers with a reload here", async () => {
    const { startCall, endCall } = await load();
    await import("./pwa-update");
    // vite-plugin-pwa's own listener, put on after ours: `controlling`, reload.
    worker.addEventListener("controllerchange", () => reload("plugin"));
    startCall();
    worker.dispatchEvent(new Event("controllerchange"));
    worker.dispatchEvent(new Event("controllerchange"));
    expect(reload).not.toHaveBeenCalled();
    endCall();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("not on a call, the plugin reloads as it always did", async () => {
    await load();
    await import("./pwa-update");
    worker.addEventListener("controllerchange", () => reload("plugin"));
    worker.dispatchEvent(new Event("controllerchange"));
    expect(reload).toHaveBeenCalledWith("plugin");
  });

  it("an update pressed a moment before the phone rang", async () => {
    vi.useFakeTimers();
    const { startCall, endCall } = await load();
    const { applyPendingUpdate } = await import("./pwa-update");
    worker.getRegistration = () => new Promise(() => {});
    applyPendingUpdate();
    startCall();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(reload).not.toHaveBeenCalled();
    endCall();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("a screen whose code an update replaced goes on loading, and so does a second one", async () => {
    const { startCall, endCall } = await load();
    const { withChunkReload } = await import("./chunk-reload");
    const stale = withChunkReload(() => Promise.reject(new TypeError("Failed to fetch dynamically imported module: x.js")));
    const settled = vi.fn();
    startCall();
    void stale().then(settled, settled);
    await new Promise((r) => setTimeout(r, 10));
    void stale().then(settled, settled);
    await new Promise((r) => setTimeout(r, 10));
    expect(reload).not.toHaveBeenCalled();
    expect(settled).not.toHaveBeenCalled();
    endCall();
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
  });

  it("the notice of a new version is not shown until the call is over", async () => {
    const { startCall, endCall } = await load();
    const { PwaUpdater } = await import("@/components/pwa/pwa-updater");
    startCall();
    render(<PwaUpdater />);
    await new Promise((r) => setTimeout(r, 10));
    expect(screen.queryByText("New version available")).toBeNull();
    endCall();
    expect(await screen.findByText("New version available")).toBeInTheDocument();
  });
});

describe("a reload a person presses asks first, because it ends the call", () => {
  /** Press it, answer the question, and see what happened. */
  async function pressed(press: () => Promise<void>, call: Awaited<ReturnType<typeof load>>) {
    call.startCall();
    await press();
    const question = await screen.findByRole("dialog", { name: /Reload and end the call/ });
    expect(reload).not.toHaveBeenCalled();
    await userEvent.click(within(question).getByRole("button", { name: "Keep Talking" }));
    expect(call.end).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();

    await press();
    await userEvent.click(within(await screen.findByRole("dialog", { name: /Reload and end the call/ })).getByRole("button", { name: "End Call and Reload" }));
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    expect(call.end).toHaveBeenCalledTimes(1);
    expect(call.end.mock.invocationCallOrder[0]).toBeLessThan(reload.mock.invocationCallOrder[0]);
  }

  it("the refresh menu, and its keys", async () => {
    const call = await load();
    const { NavRefresh } = await import("@/app/layout/nav-refresh");
    const { TooltipProvider } = await import("@/components/ui/tooltip");
    const { makeQueryClient } = await import("@/lib/query-client");
    render(<QueryClientProvider client={makeQueryClient()}><TooltipProvider><NavRefresh /></TooltipProvider></QueryClientProvider>);
    await pressed(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { code: "KeyR", altKey: true, shiftKey: true }));
    }, call);
  });

  it("a new access notice", async () => {
    const call = await load();
    const { AccessBanner } = await import("@/app/layout/access-banner");
    const { ShellContext } = await import("@/app/layout/shell-context");
    render(
      <ShellContext.Provider value={{ grantNotice: { gained: [], signature: "x" }, dismissGrantNotice: () => {} } as never}>
        <AccessBanner />
      </ShellContext.Provider>,
    );
    await pressed(() => userEvent.click(screen.getByRole("button", { name: "Reload" })), call);
  });

  it("a screen that broke", async () => {
    const call = await load();
    const { ErrorBoundary } = await import("@/components/ui/error-boundary");
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    const Broken = () => { throw new Error("broken"); };
    render(<ErrorBoundary><Broken /></ErrorBoundary>);
    await pressed(() => userEvent.click(screen.getByRole("button", { name: "Reload the page" })), call);
    quiet.mockRestore();
  });

  it("the Live/Test switch says in the question it always asks that the call goes on", async () => {
    const call = await load();
    const { SwitchToLiveButton } = await import("@/app/layout/env-switcher");
    const onSwitch = vi.fn();
    render(<SwitchToLiveButton onSwitch={onSwitch} />);
    const button = screen.getByRole("button");
    await userEvent.click(button);
    expect(screen.queryByText(/You are on a call/)).toBeNull();
    await userEvent.keyboard("{Escape}");
    call.startCall();
    await userEvent.click(screen.getByRole("button"));
    expect(await screen.findByText("You are on a call. It goes on after the switch. If you are sharing your screen, the sharing stops.")).toBeInTheDocument();
    expect(onSwitch).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Switch to LIVE" }));
    expect(onSwitch).toHaveBeenCalledWith("live");
    expect(call.end).not.toHaveBeenCalled();
  });

  it("with no call on, none of them asks", async () => {
    await load();
    const { AccessBanner } = await import("@/app/layout/access-banner");
    const { ShellContext } = await import("@/app/layout/shell-context");
    render(
      <ShellContext.Provider value={{ grantNotice: { gained: [], signature: "x" }, dismissGrantNotice: () => {} } as never}>
        <AccessBanner />
      </ShellContext.Provider>,
    );
    await userEvent.click(screen.getByRole("button", { name: "Reload" }));
    expect(reload).toHaveBeenCalledTimes(1);
  });
});

describe("a page that is nobody's", () => {
  it("is answered inside the signed-in frame: outside it the frame goes away, and the call with it", () => {
    const app = readFileSync(join(process.cwd(), "src/app/app.tsx"), "utf8");
    const anyAddress = [...app.matchAll(/<Route path="\*"/g)].map((m) => m.index!);
    expect(anyAddress).toHaveLength(1);
    expect(app.indexOf("<CommsLive />")).toBeLessThan(anyAddress[0]);
    // After it the frame's own route closes, and only then the list of routes.
    expect(app.slice(anyAddress[0])).toMatch(/^<Route path="\*" element=\{<Navigate to="\/" replace \/>\} \/>\s*<\/Route>\s*<\/Routes>/);
  });
});
