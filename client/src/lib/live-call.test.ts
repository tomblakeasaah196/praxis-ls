/**
 * Signing out, from any tab of this browser, ends the call first (owner,
 * 29/12/2026). Two tabs: the module loaded twice, over a real BroadcastChannel.
 */
import { describe, it, expect, vi } from "vitest";

const tab = async () => {
  vi.resetModules();
  return import("./live-call");
};

describe("the call this browser is on", () => {
  it("no call in any tab: said soon, and ending it is no work", async () => {
    const a = await tab();
    const b = await tab();
    b.registerLiveCall({ on: () => false, end: vi.fn() });
    expect(await a.onCallInAnyTab()).toBe(false);
    const began = Date.now();
    await a.endCallInAnyTab();
    expect(Date.now() - began).toBeLessThan(1_000);
  });

  it("a call in this tab is ended here", async () => {
    const a = await tab();
    let on = true;
    const end = vi.fn(async () => { on = false; });
    a.registerLiveCall({ on: () => on, end });
    expect(a.onCallHere()).toBe(true);
    await a.endCallInAnyTab();
    expect(end).toHaveBeenCalledTimes(1);
    expect(await a.onCallInAnyTab()).toBe(false);
  });

  it("a call in another tab is known here, and ended there before this tab goes on", async () => {
    const a = await tab();
    const b = await tab();
    let on = true;
    let recordingUp = false;
    b.registerLiveCall({
      on: () => on,
      end: async () => {
        on = false;
        await new Promise((r) => setTimeout(r, 60));
        recordingUp = true;
      },
    });
    expect(a.onCallHere()).toBe(false);
    expect(await a.onCallInAnyTab()).toBe(true);
    await a.endCallInAnyTab();
    // The last piece of the recording is up, while the session still exists.
    expect(recordingUp).toBe(true);
    expect(await a.onCallInAnyTab()).toBe(false);
  });
});
