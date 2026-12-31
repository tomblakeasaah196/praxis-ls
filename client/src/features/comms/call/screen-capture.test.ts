/**
 * What the browser is asked for, and what is refused of what it gives: never a
 * picture with the call in it, never the whole screen.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const H = vi.hoisted(() => ({ lifted: [] as boolean[], windows: 0, handheld: false }));
vi.mock("@/components/ui/on-top", () => ({ liftTopLayer: (on: boolean) => H.lifted.push(on) }));
vi.mock("@/lib/window-shown", () => ({ showingAWindow: () => { H.windows += 1; return () => { H.windows -= 1; }; } }));
vi.mock("./call-awake", () => ({ isHandheld: () => H.handheld }));

import { canShow, canShowPage, NotTaken, stir, takeScreen } from "./screen-capture";

let asked: Record<string, unknown>[];
let handle: string;
let gives: { surface: string; own: boolean; restricts: "yes" | "no"; refuses: Error | null };
function track() {
  const on: Record<string, () => void> = {};
  return {
    stopped: false, restrictedTo: null as unknown,
    stop() { this.stopped = true; },
    getSettings: () => ({ displaySurface: gives.surface }),
    getCaptureHandle: () => (gives.own ? { handle } : null),
    async restrictTo(target: unknown) { if (gives.restricts === "no") throw new Error("no"); this.restrictedTo = target; },
    addEventListener: (name: string, fn: () => void) => { on[name] = fn; },
    ends: () => on.ended(),
  };
}
let last: ReturnType<typeof track>;

beforeEach(() => {
  Object.assign(H, { lifted: [], windows: 0, handheld: false });
  asked = [];
  gives = { surface: "browser", own: true, restricts: "yes", refuses: null };
  Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: {
    setCaptureHandleConfig: (c: { handle: string }) => { handle = c.handle; },
    getDisplayMedia: async (o: Record<string, unknown>) => {
      asked.push(o);
      if (gives.refuses) throw gives.refuses;
      last = track();
      return { getVideoTracks: () => [last] };
    },
  } });
  (window as unknown as Record<string, unknown>).RestrictionTarget = { fromElement: async (el: Element) => ({ el }) };
});
afterEach(() => {
  delete (window as unknown as Record<string, unknown>).RestrictionTarget;
  document.body.removeAttribute("style");
  document.documentElement.removeAttribute("style");
});
const why = (what: "page" | "window") => takeScreen(what).then(() => "taken", (e) => (e as NotTaken).why);

describe("who can show", () => {
  it("a computer whose browser can, and never a phone or a tablet", () => {
    expect([canShow(), canShowPage()]).toEqual([true, true]);
    H.handheld = true;
    expect([canShow(), canShowPage()]).toEqual([false, false]);
  });

  it("a browser that cannot leave the call out offers a window only", () => {
    delete (window as unknown as Record<string, unknown>).RestrictionTarget;
    expect([canShow(), canShowPage()]).toEqual([true, false]);
  });
});

describe("this Praxis page", () => {
  it("is the page and what is opened on it: the call is lifted out before it is seen", async () => {
    const t = (await takeScreen("page"))!;
    expect(asked[0]).toMatchObject({ preferCurrentTab: true, selfBrowserSurface: "include", audio: false, video: { frameRate: { max: 5 } } });
    expect(last.restrictedTo).toEqual({ el: document.body });
    expect(H.lifted).toEqual([true]);
    expect(document.body.style.isolation).toBe("isolate");
    // Or the page's own colour is black in the picture.
    expect(document.documentElement.style.backgroundColor).toBe("var(--background)");
    expect(t.what).toBe("page");

    t.stop();
    expect(last.stopped).toBe(true);
    expect(H.lifted).toEqual([true, false]);
    expect(document.body.style.isolation).toBe("");
    expect(document.documentElement.style.backgroundColor).toBe("");
  });

  it("is not shown at all where the call cannot be left out", async () => {
    gives.restricts = "no";
    expect(await why("page")).toBe("call");
    expect(last.stopped).toBe(true);
    expect(H.lifted).toEqual([true, false]);
  });

  it("another tab or window chosen in the browser's list is shown as that", async () => {
    gives.own = false;
    const t = (await takeScreen("page"))!;
    expect(t.what).toBe("window");
    expect(H.lifted).toEqual([]);
    expect(H.windows).toBe(1);
  });
});

describe("another window", () => {
  it("holds the messages back until it ends, once", async () => {
    gives = { ...gives, own: false, surface: "window" };
    const t = (await takeScreen("window"))!;
    expect(asked[0]).toMatchObject({ selfBrowserSurface: "exclude", monitorTypeSurfaces: "exclude" });
    expect(H.windows).toBe(1);
    const told = vi.fn();
    t.onEnded(told);
    last.ends();
    t.stop();
    expect(told).toHaveBeenCalledTimes(1);
    expect(H.windows).toBe(0);
  });

  it("never the whole screen", async () => {
    gives = { ...gives, own: false, surface: "monitor" };
    expect(await why("window")).toBe("whole");
    expect(last.stopped).toBe(true);
    expect(H.windows).toBe(0);
  });

  it("whoever closes the browser's list wanted nothing", async () => {
    gives.refuses = new DOMException("Permission denied", "NotAllowedError");
    expect(await takeScreen("window")).toBeNull();
  });

  it("the computer's own no is told from theirs", async () => {
    gives.refuses = new DOMException("Permission denied by system", "NotAllowedError");
    expect(await why("window")).toBe("system");
    gives.refuses = new DOMException("busy", "NotReadableError");
    expect(await why("window")).toBe("failed");
  });
});

describe("something that stands still", () => {
  const readers: HTMLVideoElement[] = [];
  let asked = 0;
  beforeEach(() => {
    vi.useFakeTimers();
    asked = 0;
    readers.length = 0;
    vi.stubGlobal("MediaStream", class { constructor(readonly tracks: unknown[]) {} });
    const make = document.createElement.bind(document);
    vi.spyOn(document, "createElement").mockImplementation(((name: string) => {
      const el = make(name) as HTMLVideoElement;
      if (name !== "video") return el;
      let from: unknown = null;
      Object.defineProperty(el, "srcObject", { get: () => from, set: (v) => { from = v; if (v) asked += 1; } });
      el.play = async () => {};
      readers.push(el);
      return el;
    }) as typeof document.createElement);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });
  const track = (state = "live") => ({ readyState: state }) as MediaStreamTrack;

  it("is asked for a new picture four times a second, for three seconds, and nothing is left of it", () => {
    stir(track());
    vi.advanceTimersByTime(1_000);
    expect(asked).toBe(4);
    vi.advanceTimersByTime(10_000);
    expect(asked).toBe(12);
    expect(readers[0].srcObject).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("and no more once it is stopped, by us or by the browser", () => {
    const stop = stir(track());
    vi.advanceTimersByTime(500);
    stop();
    stir(track("ended"));
    vi.advanceTimersByTime(5_000);
    expect(asked).toBe(2);
    expect(vi.getTimerCount()).toBe(0);
  });
});
