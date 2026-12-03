/**
 * The browser's ResizeObserver loop warning is not sent as a fault.
 *
 * 26 rows from the Mail screen by 3 Dec 2026. The warning means a resize
 * callback changed the layout it observed and the browser deferred the rest to
 * the next frame; nothing breaks for the user. A real error that MENTIONS
 * ResizeObserver is ours and still reports. The admin console carries the same
 * filter (platform-console/src/lib/error-reporting.ts), which has no test
 * runner of its own, so its copy is held to this one here.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { isBrowserNoise, installGlobalErrorReporting, __resetClientErrorReporting } from "./error-reporting";

describe("browser noise", () => {
  it.each([
    "ResizeObserver loop completed with undelivered notifications.",
    "ResizeObserver loop completed with undelivered notifications",
    "ResizeObserver loop limit exceeded",
    "Uncaught Error: ResizeObserver loop completed with undelivered notifications.",
  ])("drops %s", (m) => expect(isBrowserNoise(m)).toBe(true));

  it.each([
    "TypeError: Cannot read properties of null (reading 'observe')",
    "ResizeObserver is not defined",
    "",
  ])("keeps %s", (m) => expect(isBrowserNoise(m)).toBe(false));

  describe("the window listener", () => {
    const beacon = vi.fn(() => true);
    beforeEach(() => {
      __resetClientErrorReporting();
      Object.defineProperty(navigator, "sendBeacon", { value: beacon, configurable: true });
      beacon.mockClear();
      installGlobalErrorReporting();
    });
    afterEach(() => __resetClientErrorReporting());

    it("does not send the warning, and does send a real error", () => {
      window.dispatchEvent(new ErrorEvent("error", { message: "ResizeObserver loop completed with undelivered notifications." }));
      expect(beacon).not.toHaveBeenCalled();
      window.dispatchEvent(new ErrorEvent("error", { message: "boom", error: new Error("boom") }));
      expect(beacon).toHaveBeenCalledTimes(1);
    });
  });

  it("the admin console and the server use the same pattern", () => {
    const pattern = (file: string) => {
      const m = /const BROWSER_NOISE = (\/.+\/i);/.exec(readFileSync(file, "utf8"));
      return m && m[1];
    };
    const here = pattern(resolve(__dirname, "error-reporting.ts"));
    expect(here).toBeTruthy();
    expect(pattern(resolve(__dirname, "../../../platform-console/src/lib/error-reporting.ts"))).toBe(here);
    expect(pattern(resolve(__dirname, "../../../src/routes/client-errors.js"))).toBe(here);
  });
});
