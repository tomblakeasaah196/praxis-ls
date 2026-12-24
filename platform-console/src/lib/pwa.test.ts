/**
 * Fault e659612c (24/12/2026): "Cannot read properties of undefined (reading
 * 'waiting')" at the console's sign-in. The browser had service workers
 * switched off: it answers `register()` with nothing, and the library that
 * registers for us reads that nothing. Reproduced with a real Chromium.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const plugin = vi.hoisted(() => ({ options: {} as { onRegisterError?: (e: unknown) => void } }));
vi.mock("virtual:pwa-register", () => ({
  registerSW: (options: typeof plugin.options) => {
    plugin.options = options;
    return vi.fn();
  },
}));
const reportCaught = vi.hoisted(() => vi.fn());
vi.mock("./error-reporting", async (orig) => ({ ...(await orig<typeof import("./error-reporting")>()), reportCaught }));

import { startPwa } from "./pwa";

const fetchMock = vi.fn();
const nothingToRead = () => new TypeError("Cannot read properties of undefined (reading 'waiting')");
const couldNotFetch = () => new TypeError("Failed to register a ServiceWorker: An unknown error occurred when fetching the script.");

function browser(register: () => Promise<unknown>) {
  const sw = { register: vi.fn(register) };
  Object.defineProperty(navigator, "serviceWorker", { value: sw, configurable: true });
  startPwa();
  return sw;
}
const file = (status: number, type: string) => ({ ok: status === 200, status, headers: new Headers({ "content-type": type }) });

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, "info").mockImplementation(() => {});
  reportCaught.mockClear();
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("the console's worker does not register", () => {
  it("files nothing in a browser with workers switched off", async () => {
    const sw = browser(async () => undefined);
    plugin.options.onRegisterError?.(nothingToRead());
    await vi.advanceTimersByTimeAsync(60_000);
    expect(sw.register).toHaveBeenCalledTimes(1);
    expect(reportCaught).not.toHaveBeenCalled();
  });

  it("files nothing when the next try works", async () => {
    browser(async () => ({ update: vi.fn(async () => {}) }));
    plugin.options.onRegisterError?.(couldNotFetch());
    await vi.advanceTimersByTimeAsync(60_000);
    expect(reportCaught).not.toHaveBeenCalled();
  });

  it("files nothing when the browser refuses a file this server delivers", async () => {
    fetchMock.mockResolvedValue(file(200, "application/javascript"));
    browser(() => Promise.reject(couldNotFetch()));
    plugin.options.onRegisterError?.(couldNotFetch());
    await vi.advanceTimersByTimeAsync(60_000);
    expect(reportCaught).not.toHaveBeenCalled();
  });

  it("files it when the file is missing, and when the worker itself is broken", async () => {
    fetchMock.mockResolvedValue(file(404, "text/html"));
    browser(() => Promise.reject(couldNotFetch()));
    plugin.options.onRegisterError?.(couldNotFetch());
    await vi.advanceTimersByTimeAsync(60_000);
    expect(reportCaught).toHaveBeenCalledTimes(1);

    fetchMock.mockResolvedValue(file(200, "text/javascript"));
    browser(() => Promise.reject(new TypeError("ServiceWorker script evaluation failed")));
    plugin.options.onRegisterError?.(new TypeError("ServiceWorker script evaluation failed"));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(reportCaught).toHaveBeenCalledTimes(2);
  });
});
