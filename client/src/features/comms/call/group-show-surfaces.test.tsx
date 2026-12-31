/**
 * A shown screen on the call's surfaces: who may show, that whoever shows always
 * reads it with the button that stops it, and what whoever looks is told.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ShowState } from "./group-show";

const H = vi.hoisted(() => {
  const subs = new Set<() => void>();
  return {
    subs, show: {} as Record<string, unknown>, call: null as unknown, did: [] as unknown[], can: true, page: true, looks: 0, small: false, lying: false, recording: {} as Record<string, unknown>,
    set(patch: Record<string, unknown>) { this.show = { ...this.show, ...patch }; this.subs.forEach((f) => f()); },
  };
});
vi.mock("./group-session", () => ({
  groupShow: {
    now: () => H.show, subscribe: (f: () => void) => { H.subs.add(f); return () => void H.subs.delete(f); },
    looks: () => { H.looks += 1; return () => { H.looks -= 1; }; },
    ...Object.fromEntries(["stop", "showAgain", "dismiss", "choose", "show", "enlarge", "showAnyway"].map((n) => [n, (...a: unknown[]) => H.did.push([n, ...a])])),
  },
  stopTheirScreen: () => H.did.push(["stop theirs"]),
  useGroupPart: (part: (s: unknown) => unknown) => part({ call: H.call, ring: null, recording: H.recording }),
}));
vi.mock("./call-session", () => ({ myUserId: () => "me" }));
vi.mock("./screen-capture", async (real) => ({ ...(await real<object>()), canShow: () => H.can, canShowPage: () => H.can && H.page }));
vi.mock("@/lib/use-media-query", async (real) => ({ ...(await real<object>()), useIsCompact: () => H.small, useIsTouch: () => H.lying, useMediaQuery: () => H.lying }));

import { DropdownMenu } from "@/components/ui/dropdown-menu";
import { useShownOnStage } from "./group-show-here";
import { ShownLine, ShownOnLock } from "./group-show-surfaces";

const NOTHING: ShowState = { mine: null, busy: false, problem: null, lost: false, choosing: false, picture: null, pace: "full", forVoices: false, large: false };
const callOf = (presenter: string | null, blind: string[] = []) => ({
  presenter_id: presenter,
  people: [["me", "Paul"], ["ama", "Amadou Diop"], ["ben", "Berthe Nana"]].map(([user_id, name]) => ({ user_id, name, state: "JOINED", sees_screen: !blind.includes(user_id) })),
});
let at: ReturnType<typeof useShownOnStage>;
function Stage({ leads = false, ready = true }) {
  at = useShownOnStage(leads, ready);
  return <>{at.picture}{at.share}</>;
}
const key = (name: string) => screen.queryByRole("button", { name });
const press = (name: string) => userEvent.click(screen.getByRole("button", { name }));

beforeEach(() => {
  Object.assign(H, { show: { ...NOTHING }, call: callOf(null), did: [], can: true, page: true, looks: 0, small: false, lying: false, recording: { choice: false, wish: null, started: false, busy: false, problem: null, lost: 0 } });
});
afterEach(() => vi.restoreAllMocks());

describe("Share Screen", () => {
  it("opens the two ways in its own place", async () => {
    const { rerender } = render(<Stage />);
    expect(key("Share Screen")!.getAttribute("aria-expanded")).toBe("false");
    await press("Share Screen");
    expect(H.did).toEqual([["choose", true]]);
    act(() => H.set({ choosing: true }));
    rerender(<Stage />);
    await press("This Praxis Page");
    await press("Another Window");
    expect(H.did.slice(1)).toEqual([["show", "page"], ["show", "window"]]);
  });

  it("where the call cannot be left out there is one way, and the button is that one", async () => {
    H.page = false;
    render(<Stage />);
    expect(key("Share Screen")!.hasAttribute("aria-expanded")).toBe(false);
    await press("Share Screen");
    expect(H.did).toEqual([["show", "window"]]);
  });

  it("on a phone it is not there; nor before the call has begun", () => {
    H.can = false;
    const { rerender } = render(<Stage />);
    expect(key("Share Screen")).toBeNull();
    H.can = true;
    rerender(<Stage ready={false} />);
    expect(key("Share Screen")).toBeNull();
  });

  it("is in the options of the call too: the same on a computer, and on a phone where one can", async () => {
    const menu = async () => {
      const { unmount } = render(<Stage />);
      const open = render(<DropdownMenu trigger={<button type="button">Options</button>}>{at.shareItem}</DropdownMenu>);
      await press("Options");
      return () => { open.unmount(); unmount(); };
    };
    const item = () => screen.queryByRole("menuitem", { name: "Share Screen" });
    let close = await menu();
    await userEvent.click(item()!);
    close();
    H.page = false;
    close = await menu();
    await userEvent.click(item()!);
    expect(H.did).toEqual([["choose", true], ["show", "window"]]);
    close();
    H.can = false;
    close = await menu();
    expect([item(), !!screen.getByText("Share your screen from a computer.")]).toEqual([null, true]);
    close();
    // While somebody shares, a computer has nothing to offer there.
    H.can = true;
    H.call = callOf("ama");
    render(<Stage />);
    expect(at.shareItem).toBeUndefined();
  });

  it("says in the open what colleagues see of a window, whichever way leads to one", () => {
    H.show = { ...NOTHING, choosing: true };
    const { unmount } = render(<Stage />);
    const said = (name: string) => document.getElementById(key(name)!.getAttribute("aria-describedby")!)!.textContent;
    expect(said("Another Window")).toBe("Another Window: colleagues see everything in it.");
    unmount();
    H.show = { ...NOTHING };
    H.page = false;
    render(<Stage />);
    expect(said("Share Screen")).toBe("Colleagues see everything in the window you choose.");
  });

  it("while somebody else shows there is their picture instead", () => {
    H.call = callOf("ama");
    render(<Stage />);
    expect(key("Share Screen")).toBeNull();
    expect(screen.getByText("Amadou Diop is sharing a screen")).toBeTruthy();
  });

  it("says why it could not", () => {
    H.show = { ...NOTHING, problem: "Your screen could not be shared. Try again." };
    render(<Stage />);
    expect(screen.getByText("Your screen could not be shared. Try again.")).toBeTruthy();
    expect(key("Share Screen")).toBeTruthy();
  });
});

describe("whoever shows", () => {
  it.each([["its screen", <Stage key="s" />], ["its bar", <ShownLine key="b" />], ["a locked Praxis", <ShownOnLock key="l" />]])("reads so and can stop, on %s", async (_where, surface) => {
    H.call = callOf("me");
    H.show = { ...NOTHING, mine: "window" };
    render(surface);
    expect(screen.getByText("You are sharing a window")).toBeTruthy();
    await press("Stop Sharing");
    expect(H.did).toEqual([["stop"]]);
  });

  it("is told who cannot see it, by name, but not on a locked Praxis", () => {
    H.call = callOf("me", ["ama"]);
    H.show = { ...NOTHING, mine: "page" };
    const { unmount } = render(<ShownLine />);
    expect(screen.getByText(/^Amadou Diop has an old version open and cannot see your screen\./)).toBeTruthy();
    unmount();
    render(<ShownOnLock />);
    expect(document.body.textContent).not.toContain("Amadou");
  });

  it("after a refresh: it is said once, with a way back and a way on", async () => {
    H.show = { ...NOTHING, lost: true };
    render(<ShownLine />);
    expect(screen.getByText("Your screen is no longer shared")).toBeTruthy();
    await press("Share Again");
    await press("Dismiss");
    expect(H.did).toEqual([["showAgain"], ["dismiss"]]);
  });
});

describe("whoever looks", () => {
  const theirs = (over: Partial<ShowState> = {}) => {
    H.call = callOf("ama");
    H.show = { ...NOTHING, picture: { from: "ama", track: {} as MediaStreamTrack }, ...over };
  };
  beforeEach(() => {
    vi.stubGlobal("MediaStream", class {});
    vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
    Object.defineProperty(HTMLMediaElement.prototype, "srcObject", { configurable: true, writable: true, value: null });
  });
  const figure = () => document.querySelector<HTMLElement>("[data-show=picture]")!;

  it("reads whose it is and that it is on its way, until the first picture is there", () => {
    theirs();
    const { unmount } = render(<Stage />);
    expect(within(figure()).getByText("Amadou Diop is sharing a screen")).toBeTruthy();
    expect(screen.getByText("The picture is on its way…")).toBeTruthy();
    // It is received because it is on the screen.
    expect(H.looks).toBe(1);
    act(() => void figure().querySelector("video")!.dispatchEvent(new Event("loadeddata")));
    expect(screen.queryByText("The picture is on its way…")).toBeNull();
    unmount();
    expect(H.looks).toBe(0);
  });

  it("is told that it is slow only when that is for the voices", () => {
    theirs({ pace: "slow" });
    const { rerender } = render(<Stage />);
    expect(screen.queryByText("Slower, to keep the voices clear")).toBeNull();
    act(() => H.set({ forVoices: true }));
    rerender(<Stage />);
    expect(screen.getByText("Slower, to keep the voices clear")).toBeTruthy();
  });

  it("is told that it stands still, and can have it anyway", async () => {
    theirs({ pace: "paused", forVoices: true });
    render(<Stage />);
    expect(screen.getByText("Picture paused to keep the voices clear")).toBeTruthy();
    await press("Show Anyway");
    expect(H.did).toEqual([["showAnyway"]]);
  });

  it("has it larger or smaller: beside the people on a computer, over them on a phone", async () => {
    theirs();
    const { rerender } = render(<Stage />);
    expect(at.pictureAt).toBe("in");
    await press("Make Larger");
    act(() => H.set({ large: true }));
    rerender(<Stage />);
    expect(at.pictureAt).toBe("beside");
    await press("Make Smaller");
    H.small = true;
    rerender(<Stage />);
    expect(at.pictureAt).toBe("over");
    expect(H.did).toEqual([["enlarge", true], ["enlarge", false]]);
  });

  it("presses the picture for a larger one, and Escape for a smaller", () => {
    theirs();
    const { rerender } = render(<Stage />);
    vi.useFakeTimers();
    const finger = (type: string) => act(() => void figure().querySelector("[data-pinch]")!.dispatchEvent(new MouseEvent(type, { bubbles: true, clientX: 40, clientY: 40 })));
    const escape = (taken = false) => act(() => {
      const e = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
      if (taken) e.preventDefault();
      document.body.dispatchEvent(e);
    });
    escape();
    finger("pointerdown");
    finger("pointerup");
    act(() => void vi.advanceTimersByTime(400));
    expect(H.did).toEqual([["enlarge", true]]);
    act(() => H.set({ large: true }));
    rerender(<Stage />);
    // A menu of the call that closes with it has taken it.
    escape(true);
    expect(H.did).toHaveLength(1);
    escape();
    expect(H.did.at(-1)).toEqual(["enlarge", false]);
    vi.useRealTimers();
  });

  describe("on a phone on its side", () => {
    beforeEach(() => {
      vi.useFakeTimers();
      H.small = true;
    });
    afterEach(() => void vi.useRealTimers());
    const touch = () => act(() => void window.dispatchEvent(new Event("pointerdown")));
    const after = (ms: number) => act(() => void vi.advanceTimersByTime(ms));

    it("turning it makes the picture large, and turning it back what it was", () => {
      theirs();
      const { rerender } = render(<Stage />);
      expect(H.did).toEqual([]);
      H.lying = true;
      rerender(<Stage />);
      expect(H.did).toEqual([["enlarge", true]]);
      H.lying = false;
      rerender(<Stage />);
      expect(H.did).toEqual([["enlarge", true], ["enlarge", false]]);
    });

    it("the picture is alone after a moment, and a touch brings the keys back without pressing one", () => {
      theirs({ large: true });
      H.lying = true;
      const pressed = vi.fn();
      render(<><Stage /><button type="button" onClick={pressed}>Leave</button></>);
      const leave = screen.getByRole("button", { name: "Leave" });
      expect([at.pictureAt, at.aside]).toEqual(["alone", false]);
      after(3_900);
      expect(at.aside).toBe(false);
      touch();
      after(3_900);
      expect(at.aside).toBe(false);
      after(200);
      expect(at.aside).toBe(true);
      touch();
      act(() => leave.click());
      expect([at.aside, pressed.mock.calls.length]).toEqual([false, 0]);
      after(500);
      touch();
      act(() => leave.click());
      expect(pressed).toHaveBeenCalledTimes(1);
    });

    it("the recording that begins is said over the picture, and a red dot stays when the line has gone", () => {
      theirs({ large: true });
      H.lying = true;
      H.recording.wish = false;
      const { rerender, container } = render(<Stage />);
      expect(screen.getByText("This call is not recorded.")).toBeTruthy();
      after(5_000);
      expect([at.aside, !!container.querySelector("[data-show=recorded]")]).toEqual([true, false]);
      Object.assign(H.recording, { wish: true, started: true });
      rerender(<Stage />);
      expect(at.aside).toBe(false);
      expect(screen.getByText("Recording started").closest("[role=status]")).not.toBeNull();
      after(5_000);
      H.recording.started = false;
      rerender(<Stage />);
      expect([at.aside, !!container.querySelector("[data-show=recorded]")]).toEqual([true, true]);
    });

    it("made smaller there, everything of the call is back and stays", () => {
      theirs();
      H.lying = true;
      render(<Stage />);
      after(10_000);
      expect([at.pictureAt, at.aside]).toEqual(["in", false]);
    });
  });

  it("says whether the call is recorded wherever it covers the line that does", () => {
    H.recording.wish = true;
    const says = () => screen.queryAllByText("This call is recorded.").length;
    for (const [small, large, times] of [[true, true, 1], [true, false, 0], [false, true, 0]] as const) {
      H.small = small;
      theirs({ large });
      const { unmount } = render(<Stage />);
      expect(says(), `${small} ${large}`).toBe(times);
      unmount();
    }
  });

  it("can give it the whole screen where the browser allows it, and come back", async () => {
    theirs({ large: true });
    H.recording.wish = true;
    let whole: Element | null = null;
    const change = (to: Element | null) => async () => { whole = to; document.dispatchEvent(new Event("fullscreenchange")); };
    Object.defineProperties(document, { fullscreenEnabled: { configurable: true, value: true }, fullscreenElement: { configurable: true, get: () => whole }, exitFullscreen: { configurable: true, value: change(null) } });
    HTMLElement.prototype.requestFullscreen = function (this: HTMLElement) { return change(this)(); };
    render(<Stage />);
    await press("Full Screen");
    expect(whole).toBe(figure());
    // Nothing else of the call is seen there, so the picture says it too.
    expect(screen.getByText("This call is recorded.")).toBeTruthy();
    expect(key("Make Smaller")).toBeNull();
    await press("Exit Full Screen");
    expect(whole).toBeNull();
    expect(key("Make Smaller")).toBeTruthy();
    Object.defineProperty(document, "fullscreenEnabled", { configurable: true, value: false });
  });

  it("the host can stop it, and nobody else", () => {
    theirs();
    const { rerender } = render(<Stage leads />);
    act(() => at.onStopScreen!());
    expect(H.did).toEqual([["stop theirs"]]);
    rerender(<Stage />);
    expect(at.onStopScreen).toBeUndefined();
  });

  it("the bar says that there is one", () => {
    theirs();
    render(<ShownLine />);
    expect(screen.getByText("Amadou Diop is sharing a screen")).toBeTruthy();
    expect(H.looks).toBe(0);
  });
});
