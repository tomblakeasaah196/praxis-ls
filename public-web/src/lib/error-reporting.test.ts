/**
 * public-web reported NOTHING until 08/12/2026: no window listeners, a crash
 * boundary that only wrote to the console, no chunk recovery, and an unguarded
 * parse in the portal. These hold the copy of the tenant app's rules that this
 * app carries (it cannot import from client/).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  faultSeverity,
  reportClientError,
  reportFailure,
  installGlobalErrorReporting,
  __resetClientErrorReporting,
} from "./error-reporting";
import { loadReporter, reportLater, withChunkReload } from "./report";
import { PublicApiError, publicGet, messageFor } from "./api";

/** Reports through lib/report.ts arrive once the reporter's chunk is in: wait for it. */
async function settle(): Promise<void> {
  await loadReporter();
  await new Promise((done) => setTimeout(done, 0));
}

const beacon = vi.fn((_url: string, _body?: BodyInit | null) => true);

function readBlob(b: Blob): Promise<string> {
  return new Promise((done, fail) => {
    const r = new FileReader();
    r.onload = () => done(String(r.result));
    r.onerror = () => fail(r.error);
    r.readAsText(b);
  });
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- parsed report bodies, read field by field
async function sent(): Promise<Array<Record<string, any>>> {
  const texts = await Promise.all(beacon.mock.calls.map((c) => readBlob(c[1] as Blob)));
  return texts.map((t) => JSON.parse(t));
}

beforeEach(() => {
  __resetClientErrorReporting();
  beacon.mockClear();
  sessionStorage.clear();
  Object.defineProperty(navigator, "sendBeacon", { value: beacon, configurable: true });
  Object.defineProperty(navigator, "onLine", { value: true, configurable: true });
});
afterEach(() => vi.unstubAllGlobals());

describe("the public reporter", () => {
  it("names its surface and sends to the same endpoint as the tenant app", async () => {
    reportClientError({ kind: "window", message: "boom" });
    expect(beacon.mock.calls[0][0]).toBe("/api/client-errors");
    expect((await sent())[0].surface).toBe("public-web");
  });

  it("hears an error nobody caught", async () => {
    installGlobalErrorReporting();
    window.dispatchEvent(new ErrorEvent("error", { message: "x is not a function", error: new TypeError("x is not a function") }));
    expect((await sent()).map((r) => r.message)).toContain("x is not a function");
  });

  it("applies the same rule: ours reported, a visitor's mistake and offline not", () => {
    expect(faultSeverity(new PublicApiError("BAD_RESPONSE", "?", 502))).toBe("error");
    expect(faultSeverity(new PublicApiError("ERROR", "boom", 500))).toBe("notice");
    expect(faultSeverity(new PublicApiError("VALIDATION_ERROR", "email", 422))).toBeNull();
    expect(faultSeverity(new PublicApiError("NOT_FOUND", "gone", 404))).toBeNull();
    expect(faultSeverity(new PublicApiError("NETWORK_ERROR", "offline", 0))).toBeNull();
    expect(faultSeverity(new TypeError("cannot read x"))).toBe("error");
  });

  it("sends once per error object", async () => {
    const e = new TypeError("once");
    reportFailure(e, { where: "a" });
    reportFailure(e, { where: "b" });
    expect(await sent()).toHaveLength(1);
  });
});

describe("messageFor, the single hook every page prints through", () => {
  it("reports a 5xx it is asked to word, and not a refusal", async () => {
    messageFor(new PublicApiError("ERROR", "db down", 500));
    messageFor(new PublicApiError("NOT_FOUND", "gone", 404));
    await settle();
    const out = await sent();
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ severity: "notice", detail: { status: 500, where: "messageFor" } });
  });
});

describe("an HTML page where the public API should answer JSON", () => {
  it("is BAD_RESPONSE and reported", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        status: 200,
        ok: true,
        headers: new Headers(),
        text: async () => "<!doctype html><title>site</title>",
      })),
    );
    const err = await publicGet("/public/site/pages/home").then(() => null, (e) => e);
    expect(err.code).toBe("BAD_RESPONSE");
    await settle();
    const out = await sent();
    expect(out[0]).toMatchObject({ severity: "error", detail: { code: "BAD_RESPONSE" } });
  });
});

describe("a stale chunk after a deploy", () => {
  const STALE = new TypeError("Failed to fetch dynamically imported module: https://x/public-assets/a.js");

  it("reloads once instead of showing the crash screen, and never loops", async () => {
    const reload = vi.fn();
    Object.defineProperty(window, "location", { value: { ...window.location, reload }, writable: true });
    for (let boot = 0; boot < 4; boot++) {
      withChunkReload(() => Promise.reject(STALE))().catch(() => undefined /* @silent:teardown — asserted below */);
      await settle();
    }
    expect(reload).toHaveBeenCalledTimes(1);
    const out = await sent();
    // The reload itself is not a fault (fault 47a11d6a, owner's decision of
    // 10/12/2026); the reload that did not help is.
    expect(out.map((r) => r.name)).toEqual(["ChunkLoadFailed"]);
  });
});

describe("a page's stylesheet that does not arrive (six faults, 19 to 22/12/2026)", () => {
  const CSS = new Error("Unable to preload CSS for /public-assets/hero-DkTvdCym.css");
  /** What Vite does with a failed file: ask, then give up on the page unless told not to. */
  function viteFails(payload: Error): boolean {
    const e = Object.assign(new Event("vite:preloadError", { cancelable: true }), { payload });
    window.dispatchEvent(e);
    return !e.defaultPrevented;
  }
  installGlobalErrorReporting();
  afterEach(() => document.head.querySelectorAll('link[href*="?again"]').forEach((l) => l.remove()));

  it("is asked for once more, and the page is shown either way", async () => {
    expect(viteFails(CSS)).toBe(false);
    const again = document.head.querySelector<HTMLLinkElement>('link[rel="stylesheet"][href*="hero-DkTvdCym.css?again"]');
    expect(again).not.toBeNull();
    expect(beacon).not.toHaveBeenCalled(); // the second try may still work
    again!.onerror!(new Event("error"));
    const out = await sent();
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ name: "StylesLoadFailed", severity: "warning", fatal: false, detail: { file: "/public-assets/hero-DkTvdCym.css" } });
  });

  it("still gives up on a page whose CODE is missing: there is nothing to show", () => {
    expect(viteFails(new TypeError("Failed to fetch dynamically imported module: https://x/a.js"))).toBe(true);
  });

  it("reloads once when it fails before the reporter was in to hear it", async () => {
    const reload = vi.fn();
    Object.defineProperty(window, "location", { value: { ...window.location, reload }, writable: true });
    void withChunkReload(() => Promise.reject(CSS))().catch(() => undefined /* @silent:teardown — the reload is what is asserted */);
    await settle();
    expect(reload).toHaveBeenCalledTimes(1);
  });
});

describe("the first-paint half (lib/report.ts)", () => {
  it("hands a caught failure to the reporter once its chunk is in", async () => {
    reportLater(new TypeError("handed over"), "a page");
    expect(beacon).not.toHaveBeenCalled(); // nothing is sent from the entry itself
    await settle();
    expect((await sent())[0]).toMatchObject({ message: "handed over", detail: { where: "a page" } });
  });

  it("lets a lazy route's ordinary failure through untouched", async () => {
    const reload = vi.fn();
    Object.defineProperty(window, "location", { value: { ...window.location, reload }, writable: true });
    const boom = new TypeError("not a chunk problem");
    await expect(withChunkReload(() => Promise.reject(boom))()).rejects.toBe(boom);
    expect(reload).not.toHaveBeenCalled();
  });
});

describe("the server's database restarting (24/12/2026)", () => {
  it("is not the page's fault to report: an outage that lasts is filed by the server, once", () => {
    expect(faultSeverity(new PublicApiError("DATABASE_UNAVAILABLE", "x", 504))).toBeNull();
    expect(faultSeverity(new PublicApiError("DATABASE_UNAVAILABLE", "x", 500))).toBeNull();
    expect(faultSeverity(new PublicApiError("INTERNAL_ERROR", "x", 500))).toBe("notice");
  });
});
