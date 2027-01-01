/**
 * A phone stops the microphone when its screen goes dark (field note FN-6), so
 * the screen is held on for the whole call, and the call screen covers itself.
 */
import type * as React from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { syncCallAwake, NOTE_MS } from "./call-awake";
import type { AudioState, PhoneRoute } from "./audio-route";
import { CallOverlay } from "./call-overlay";
import { GroupStage } from "./group-stage";
import { COVER_AT_CHEEK_MS, COVER_FAR_MS, COVER_LOOKED_AT_MS } from "./use-call-cover";
import { KeepScreenOnNote } from "./call-parts";

/** A wake lock as the browser makes it: it lets go when the page is hidden. */
class Lock {
  released = false;
  private fns: Array<() => void> = [];
  addEventListener(_type: "release", fn: () => void) { this.fns.push(fn); }
  async release() { this.drop(); }
  drop() {
    if (this.released) return;
    this.released = true;
    this.fns.splice(0).forEach((fn) => fn());
  }
}
let locks: Lock[] = [];
let request: ReturnType<typeof vi.fn>;
const held = () => locks.filter((l) => !l.released).length;

const see = async (visible: boolean) => {
  Object.defineProperty(document, "visibilityState", { configurable: true, value: visible ? "visible" : "hidden" });
  // The browser takes the lock back as it hides the page.
  if (!visible) locks.forEach((l) => l.drop());
  document.dispatchEvent(new Event("visibilitychange"));
  await wait(0);
};
const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const finger = (touch: boolean) => vi.stubGlobal("matchMedia", (q: string) => ({
  matches: q.includes("coarse") ? touch : false, addEventListener() {}, removeEventListener() {},
}));

beforeEach(() => {
  vi.useFakeTimers();
  locks = [];
  request = vi.fn(async () => { const l = new Lock(); locks.push(l); return l; });
  Object.defineProperty(navigator, "wakeLock", { configurable: true, value: { request } });
  finger(true);
});
afterEach(async () => {
  syncCallAwake("idle");
  await see(true);
  vi.useRealTimers();
  vi.unstubAllGlobals();
  Object.defineProperty(navigator, "wakeLock", { configurable: true, value: undefined });
});

describe("the screen of a phone during a call", () => {
  it("is held from the dial to the end, by one lock", async () => {
    for (const phase of ["dialing", "outgoing", "connecting", "in_call"]) {
      syncCallAwake(phase);
      await wait(0);
      expect(held()).toBe(1);
    }
    expect(request).toHaveBeenCalledTimes(1);
    syncCallAwake("ended");
    await wait(0);
    expect(held()).toBe(0);
  });

  it("is not held for a phone that only rings", async () => {
    syncCallAwake("incoming");
    await wait(0);
    expect(request).not.toHaveBeenCalled();
  });

  it("is held again after another app was opened (the lock was never taken twice)", async () => {
    syncCallAwake("in_call");
    await wait(0);
    for (let i = 0; i < 3; i += 1) {
      await see(false);
      expect(held()).toBe(0);
      await see(true);
      expect(held()).toBe(1);
    }
  });

  it("is held again when the browser lets go with the page in view", async () => {
    syncCallAwake("in_call");
    await wait(0);
    locks[0].drop();
    await wait(1_500);
    expect(held()).toBe(1);
  });

  it("a call that ends while the lock is being asked for leaves none behind", async () => {
    syncCallAwake("dialing");
    syncCallAwake("idle");
    await wait(0);
    expect(held()).toBe(0);
  });

  it("a computer is left alone: its microphone runs on with the screen off", async () => {
    finger(false);
    syncCallAwake("in_call");
    await wait(0);
    expect(request).not.toHaveBeenCalled();
  });
});

describe("a phone that will not keep its screen on", () => {
  const SENTENCE = /this phone stops the microphone/;
  const note = () => screen.queryByText(SENTENCE);

  it.each([
    ["has no such thing", () => Object.defineProperty(navigator, "wakeLock", { configurable: true, value: undefined })],
    ["refuses it", () => request.mockRejectedValue(new Error("NotAllowedError"))],
  ])("%s: said once in a call, then gone", async (_why, refuse) => {
    refuse();
    render(<KeepScreenOnNote />);
    act(() => syncCallAwake("dialing"));
    await wait(0);
    expect(note()).not.toBeNull();
    await wait(NOTE_MS);
    expect(note()).toBeNull();
    // Refused again on the way back from another app: already told.
    await see(false);
    await see(true);
    expect(note()).toBeNull();
    // The next call is another call.
    act(() => { syncCallAwake("ended"); syncCallAwake("dialing"); });
    await wait(0);
    expect(note()).not.toBeNull();
  });

  it("a screen that is held says nothing", async () => {
    render(<KeepScreenOnNote />);
    act(() => syncCallAwake("dialing"));
    await wait(0);
    expect(note()).toBeNull();
  });
});

/* ── The cover ───────────────────────────────────────────────────────────── */

const cover = () => document.querySelector<HTMLElement>("[data-call-cover]");
const handle = () => document.querySelector<HTMLElement>("[data-call-slider-handle]")!;
/** jsdom drops a pointer event's place; a browser does not. */
const point = (el: Element, type: string, clientX = 0) =>
  act(() => void el.dispatchEvent(Object.assign(new MouseEvent(type, { bubbles: true, clientX }), { pointerId: 1 })));
const slide = (to: number) => {
  Object.defineProperty(handle().parentElement!, "clientWidth", { configurable: true, value: 320 });
  point(handle(), "pointerdown", 20);
  point(handle(), "pointermove", 20 + to);
  point(handle(), "pointerup", 20 + to);
};
/** The sound button's own state, on a phone that names its microphones. */
const on = (current: PhoneRoute): AudioState => ({
  kind: "route", current, busy: false, failed: false,
  routes: (["speaker", "earpiece", "headset"] as const).map((route) => ({ route, deviceId: route })),
});

describe("the call screen of a phone covers itself", () => {
  const onHangup = vi.fn(), onMute = vi.fn();
  const show = (over = {}) => render(
    <CallOverlay design="route" me={{ name: "Paul" }} name="Aïcha" phase="in_call" elapsedS={75} warning={false} muted={false}
      audio={on("earpiece")} onHangup={onHangup} onMute={onMute} {...over} />,
  );
  const controls = () => screen.getByText("End Call").closest("[inert]");
  beforeEach(() => { onHangup.mockClear(); onMute.mockClear(); syncCallAwake("in_call"); });

  it("without a touch: the time, a slider, and nobody's name", async () => {
    show();
    await wait(COVER_AT_CHEEK_MS - 100);
    expect(cover()).toBeNull();
    await wait(200);
    expect(cover()).not.toBeNull();
    expect(cover()!.textContent).toContain("1:15");
    expect(cover()!.textContent).not.toContain("Aïcha");
  });

  it("a touch starts the eight seconds again", async () => {
    show();
    await wait(6_000);
    point(screen.getByText("End Call"), "pointerdown");
    await wait(6_000);
    expect(cover()).toBeNull();
    await wait(2_100);
    expect(cover()).not.toBeNull();
  });

  it("no tap passes through it, and no tap opens it", async () => {
    show();
    await wait(COVER_AT_CHEEK_MS);
    expect(controls()).not.toBeNull();
    for (const el of [cover()!, handle(), handle().parentElement!]) {
      fireEvent.pointerDown(el);
      fireEvent.pointerUp(el);
      fireEvent.click(el);
    }
    expect(cover()).not.toBeNull();
    expect(onHangup).not.toHaveBeenCalled();
    expect(onMute).not.toHaveBeenCalled();
  });

  it("the slider brings the controls back, dragged to its end and not before", async () => {
    show();
    await wait(COVER_AT_CHEEK_MS);
    slide(120);
    expect(cover()).not.toBeNull();
    slide(280);
    expect(cover()).toBeNull();
    expect(controls()).toBeNull();
    // And it covers itself again.
    await wait(COVER_LOOKED_AT_MS);
    expect(cover()).not.toBeNull();
  });

  it("says why it is there, once: a screen reader hears it with the time and not again with the button", async () => {
    show();
    await wait(COVER_AT_CHEEK_MS);
    const why = screen.getAllByText("The screen is covered so nothing is pressed by accident.");
    expect(why).toHaveLength(1);
    expect(why[0].closest("[aria-hidden], [aria-live]")).toBeNull();
    expect(screen.getByRole("button", { name: "Show the Call Controls" })).not.toHaveAccessibleDescription();
    expect(cover()!.querySelector("[aria-label], [aria-describedby]")).toBeNull();
  });

  it("a keyboard or a screen reader opens it with a button", async () => {
    show();
    await wait(COVER_AT_CHEEK_MS);
    const open = screen.getByRole("button", { name: "Show the Call Controls" });
    expect(handle().closest("[aria-hidden='true']")).not.toBeNull();
    act(() => open.focus());
    fireEvent.click(open);
    expect(cover()).toBeNull();
  });

  it("not on a computer, and not while the browser waits for a tap to play the sound", async () => {
    show({ audioBlocked: true });
    await wait(COVER_AT_CHEEK_MS * 2);
    expect(cover()).toBeNull();
    finger(false);
    show();
    await wait(COVER_AT_CHEEK_MS * 2);
    expect(cover()).toBeNull();
  });
});

type Heard = { audio?: AudioState; audioBlocked?: boolean };
const SCREENS: [string, (p: Heard) => React.ReactElement][] = [
  ["a call of two", (p) => (
    <CallOverlay design="route" me={{ name: "Paul" }} name="Aïcha" phase="in_call" elapsedS={75} warning={false} muted={false}
      onHangup={() => {}} onMute={() => {}} {...p} />
  )],
  ["a group", (p) => (
    <GroupStage design="route" title="Operations" faces={[]} voices={{}} people={3} elapsedS={75} muted={false}
      recording={{ recorded: false, said: false, started: false, lost: 0, choosing: { phase: "in_call", choice: false, recorded: false, busy: false, problem: null } }} quality={{ state: "good" }}
      onMute={() => {}} onLeave={() => {}} {...p} />
  )],
];

describe.each(SCREENS)("how soon the screen of %s covers itself", (_name, drawn) => {
  const NONE: AudioState = { kind: "none", busy: false, failed: false };
  const OUTPUT: AudioState = { kind: "output", outputs: [], current: "", busy: false, failed: false };
  // A new call: what somebody did on the last one is forgotten.
  beforeEach(() => syncCallAwake("in_call"));
  /** Nothing until `ms`, and then the cover. */
  const comesAfter = async (ms: number) => {
    await wait(ms - 100);
    expect(cover()).toBeNull();
    await wait(200);
    expect(cover()).not.toBeNull();
  };

  it.each<[string, AudioState | undefined, number]>([
    ["on the earpiece", on("earpiece"), 8_000],
    ["on the loudspeaker", on("speaker"), 60_000],
    ["in a headset", on("headset"), 60_000],
    ["where the browser does not say, as on an iPhone", NONE, 20_000],
    ["before the browser has been asked", undefined, 20_000],
    ["on a device whose outputs have names and no route", OUTPUT, 20_000],
  ])("%s", async (_where, audio, ms) => {
    render(drawn({ audio }));
    await comesAfter(ms);
  });

  it("the page says that it is there and that it is covered: the messages that pop up stand clear of it (index.css)", async () => {
    const root = document.documentElement;
    const { unmount } = render(drawn({ audio: on("earpiece") }));
    expect(root.hasAttribute("data-call-screen")).toBe(true);
    expect(root.hasAttribute("data-call-covered")).toBe(false);
    await wait(COVER_AT_CHEEK_MS);
    expect(root.hasAttribute("data-call-covered")).toBe(true);
    unmount();
    expect(root.hasAttribute("data-call-screen")).toBe(false);
    expect(root.hasAttribute("data-call-covered")).toBe(false);
  });

  it("on the earpiece, once somebody has slid it open: later, for the rest of the call and on every screen of it", async () => {
    const first = render(drawn({ audio: on("earpiece") }));
    await comesAfter(COVER_AT_CHEEK_MS);
    slide(280);
    await comesAfter(COVER_LOOKED_AT_MS);
    slide(280);
    // Made small and opened again, or a group that grew from a call of two.
    first.unmount();
    render(drawn({ audio: on("earpiece") }));
    await comesAfter(COVER_LOOKED_AT_MS);
    slide(280);
    // The loudspeaker keeps its own time.
    cleanup();
    render(drawn({ audio: on("speaker") }));
    await comesAfter(COVER_FAR_MS);
    // The next call begins as the first did.
    cleanup();
    syncCallAwake("ended");
    syncCallAwake("in_call");
    render(drawn({ audio: on("earpiece") }));
    await comesAfter(COVER_AT_CHEEK_MS);
  });

  it("a change of route starts the new time there and then", async () => {
    const view = render(drawn({ audio: on("speaker") }));
    await wait(50_000);
    view.rerender(drawn({ audio: on("earpiece") }));
    await comesAfter(COVER_AT_CHEEK_MS);
    slide(280);
    await wait(15_000);
    view.rerender(drawn({ audio: on("headset") }));
    await wait(50_000);
    // The same sixty seconds, counted again.
    view.rerender(drawn({ audio: on("speaker") }));
    await comesAfter(COVER_FAR_MS);
  });

  it("a change of route takes no cover away", async () => {
    const view = render(drawn({ audio: on("earpiece") }));
    await comesAfter(COVER_AT_CHEEK_MS);
    for (const route of ["speaker", "headset", "earpiece"] as const) {
      view.rerender(drawn({ audio: on(route) }));
      await wait(100);
      expect(cover()).not.toBeNull();
    }
    slide(280);
    expect(cover()).toBeNull();
  });

  it("the same list read again changes nothing, and a tap to hear keeps it away", async () => {
    const view = render(drawn({ audio: on("earpiece") }));
    await wait(6_000);
    view.rerender(drawn({ audio: on("earpiece") }));
    await wait(2_100);
    expect(cover()).not.toBeNull();
    view.rerender(drawn({ audio: on("earpiece"), audioBlocked: true }));
    await wait(COVER_FAR_MS * 2);
    expect(cover()).toBeNull();
  });
});
