/**
 * Fault 8ad684bf (27/12/2026): one dropped download of the portal's worker was
 * reported at once. It is tried again quietly now, and reported only when it
 * keeps failing for a reason of ours.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const reportFailure = vi.hoisted(() => vi.fn());
vi.mock("@/lib/error-reporting", async (orig) => ({ ...(await orig<typeof import("@/lib/error-reporting")>()), reportFailure }));

const couldNotFetch = () =>
  new TypeError("Failed to register a ServiceWorker for scope ('https://portal.example.test/portal/'): An unknown error occurred when fetching the script.");
const REG = { pushManager: {} };

/** What the server says to `/api/health` and to the worker's own file. */
let health: () => Promise<{ status: number }>;
let file: { status: number; type: string };

/** A new page each time: the worker is registered once per page. */
async function openPortal(register: () => Promise<unknown>) {
  vi.resetModules();
  const sw = { register: vi.fn(register) };
  Object.defineProperty(navigator, "serviceWorker", { value: sw, configurable: true });
  const { portalWorker } = await import("./lib/portal-pwa");
  return { sw, portalWorker, first: await portalWorker() };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, "info").mockImplementation(() => {});
  reportFailure.mockClear();
  health = async () => ({ status: 200 });
  file = { status: 200, type: "application/javascript" };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) =>
      url === "/api/health"
        ? health()
        : { ok: file.status === 200, status: file.status, headers: new Headers({ "content-type": file.type }) },
    ),
  );
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  Reflect.deleteProperty(navigator, "serviceWorker");
});

describe("the portal's worker does not register", () => {
  it("is tried again, and nothing is reported when the next try works", async () => {
    let n = 0;
    const { sw, portalWorker, first } = await openPortal(async () => {
      n += 1;
      if (n === 1) throw couldNotFetch();
      return REG;
    });
    expect(first).toBeNull();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(sw.register).toHaveBeenCalledTimes(2);
    expect(await portalWorker()).toBe(REG);
    await vi.advanceTimersByTimeAsync(300_000);
    expect(sw.register).toHaveBeenCalledTimes(2);
    expect(reportFailure).not.toHaveBeenCalled();
  });

  it("waits for a server that is away (a release in progress) without spending a try", async () => {
    let n = 0;
    const { sw } = await openPortal(async () => {
      n += 1;
      if (n === 1) throw couldNotFetch();
      return REG;
    });
    health = async () => ({ status: 502 });
    await vi.advanceTimersByTimeAsync(600_000);
    expect(sw.register).toHaveBeenCalledTimes(1);
    health = async () => ({ status: 200 });
    await vi.advanceTimersByTimeAsync(30_000);
    expect(sw.register).toHaveBeenCalledTimes(2);
    expect(reportFailure).not.toHaveBeenCalled();
  });

  it("is reported once when the file is missing", async () => {
    file = { status: 404, type: "text/html" };
    const { sw, portalWorker } = await openPortal(() => Promise.reject(couldNotFetch()));
    await portalWorker(); // a second caller starts no second round
    await vi.advanceTimersByTimeAsync(4_000);
    expect(reportFailure).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(300_000);
    expect(sw.register).toHaveBeenCalledTimes(5);
    expect(reportFailure).toHaveBeenCalledTimes(1);
    expect(reportFailure).toHaveBeenCalledWith(expect.any(TypeError), { where: "portal service worker", kind: "worker", severity: "warning" });
  });

  it("is reported when the worker itself has a script error", async () => {
    await openPortal(() => Promise.reject(new TypeError("ServiceWorker script evaluation failed")));
    await vi.advanceTimersByTimeAsync(300_000);
    expect(reportFailure).toHaveBeenCalledTimes(1);
  });

  it("is not reported when the browser refuses a file this server delivers, or has workers off", async () => {
    await openPortal(() => Promise.reject(couldNotFetch()));
    await vi.advanceTimersByTimeAsync(300_000);
    await openPortal(async () => undefined);
    await vi.advanceTimersByTimeAsync(300_000);
    const { sw } = await openPortal(() => Promise.reject(new DOMException("no", "SecurityError")));
    await vi.advanceTimersByTimeAsync(300_000);
    expect(sw.register).toHaveBeenCalledTimes(1);
    expect(reportFailure).not.toHaveBeenCalled();
  });
});
