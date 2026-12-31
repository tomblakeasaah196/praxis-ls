/**
 * A shared screen on the surfaces of a call of two (guide, chapter G5): the call's
 * own screen in both designs, its bar, its line in the conversation and the lock.
 * And the promise: a call that nobody shares a screen in is drawn as before.
 */
import type * as React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { axe } from "jest-axe";
import type { CallScreen } from "@/lib/smartcomm-api";
import type { ShowState } from "./group-show";

const H = vi.hoisted(() => {
  const subs = new Set<() => void>();
  return {
    subs, show: {} as Record<string, unknown>, presenter: null as string | null, did: [] as unknown[], group: true, wide: true,
    set(patch: Record<string, unknown>) { this.show = { ...this.show, ...patch }; this.subs.forEach((f) => f()); },
  };
});
vi.mock("./group-session", () => ({ groupShow: {}, stopTheirScreen: () => {}, useGroupPart: () => null }));
vi.mock("./call-session", async (real) => ({ ...(await real<object>()), myUserId: () => "me" }));
vi.mock("./call-capabilities", async (real) => ({ ...(await real<object>()), useCallCapabilities: () => ({ group: { available: H.group } }) }));
vi.mock("./pair-show", () => ({
  pairShow: {
    now: () => H.show, subscribe: (f: () => void) => { H.subs.add(f); return () => void H.subs.delete(f); }, looks: () => () => {},
    ...Object.fromEntries(["stop", "showAgain", "dismiss", "choose", "show", "enlarge", "showAnyway"].map((n) => [n, (...a: unknown[]) => H.did.push([n, ...a])])),
  },
  usePairCall: () => ({ presenter_id: H.presenter, people: [{ user_id: "me", name: null, state: "JOINED" }, { user_id: "ama", name: "Amina Njoya", state: "JOINED" }] }),
}));
vi.mock("./screen-capture", async (real) => ({ ...(await real<object>()), canShow: () => true, canShowPage: () => true }));
vi.mock("@/lib/use-media-query", async (real) => ({ ...(await real<object>()), useIsCompact: () => !H.wide, useIsTouch: () => !H.wide, useMediaQuery: () => false }));

import { CallOverlay } from "./call-overlay";
import { SharedLine, SharedOnLock, ShareFromLine } from "./pair-show-here";
import { useSharedOnCall } from "./pair-show-on-call";

const NOTHING: ShowState = { mine: null, busy: false, problem: null, lost: false, choosing: false, picture: null, pace: "full", forVoices: false, large: false };
const DESIGNS: CallScreen[] = ["route", "portrait"];
type Of = Partial<React.ComponentProps<typeof CallOverlay>>;
function Call({ hold = null, phase = "in_call", ...over }: Of) {
  const shared = useSharedOnCall({ phase, hold, recordingEnabled: true, recordingStarted: false } as never);
  return (
    <CallOverlay design="route" me={{ name: "Paul Etoa" }} name="Amina Njoya" phase={phase} elapsedS={65} warning={false} muted={false}
      recordingEnabled onHangup={() => {}} onMute={() => {}} {...over} {...shared} />
  );
}
const card = () => document.querySelector<HTMLElement>("[data-call-surface=screen]")!;
const key = (name: string) => screen.queryByRole("button", { name });

vi.stubGlobal("MediaStream", class { getVideoTracks = () => []; });
beforeEach(() => Object.assign(H, { show: { ...NOTHING }, presenter: null, did: [], group: true, wide: true }));

describe("Share Screen in a call of two", () => {
  it.each(DESIGNS)("%s: is above the keys, with its two ways in", async (design) => {
    const { container, rerender } = render(<Call design={design} />);
    await userEvent.click(key("Share Screen")!);
    expect(H.did).toEqual([["choose", true]]);
    act(() => H.set({ choosing: true }));
    rerender(<Call design={design} />);
    await userEvent.click(key("This Praxis Page")!);
    expect(H.did.at(-1)).toEqual(["show", "page"]);
    expect(await axe(container)).toHaveNoViolations();
  });

  it("is on the line in the conversation too, where a call of two begins, until somebody shares", async () => {
    const line = <ShareFromLine call={{ phase: "in_call", hold: null }} />;
    const { rerender } = render(line);
    await userEvent.click(key("Share Screen")!);
    expect(H.did).toEqual([["showAgain"]]);
    H.presenter = "ama";
    rerender(<ShareFromLine call={{ phase: "in_call", hold: null }} />);
    expect(key("Share Screen")).toBeNull();
    H.presenter = null;
    rerender(<ShareFromLine call={{ phase: "in_call", hold: { me: true, them: false, since: 0 } }} />);
    expect(key("Share Screen")).toBeNull();
  });

  it("is not there before the answer, on hold, or in a company without group calls", () => {
    const { rerender } = render(<Call phase="outgoing" />);
    expect(key("Share Screen")).toBeNull();
    rerender(<Call hold={{ me: false, them: true, since: 0 }} />);
    expect(key("Share Screen")).toBeNull();
    H.group = false;
    rerender(<Call elapsedS={66} />);
    expect(key("Share Screen")).toBeNull();
  });

  it("in a company without group calls the call is drawn exactly as before", () => {
    H.group = false;
    const { container } = render(<Call />);
    const now = container.innerHTML;
    const plain = render(
      <CallOverlay design="route" me={{ name: "Paul Etoa" }} name="Amina Njoya" phase="in_call" elapsedS={65} warning={false} muted={false}
        recordingEnabled onHangup={() => {}} onMute={() => {}} />,
    );
    const bare = (html: string) => html.replace(/:r\w+:/g, "");
    expect(bare(plain.container.innerHTML)).toBe(bare(now));
  });
});

describe("mine is shared", () => {
  it("is said wherever the call is, with the button that stops it", async () => {
    H.show = { ...NOTHING, mine: "page" };
    H.presenter = "me";
    for (const at of [<Call />, <SharedLine />, <SharedOnLock />]) {
      const { unmount } = render(at);
      expect(screen.getByText("You are sharing this page")).toBeInTheDocument();
      await userEvent.click(key("Stop Sharing")!);
      expect(H.did.at(-1)).toEqual(["stop"]);
      unmount();
    }
  });

  it("lost by a refresh: offered again, also on the bar", async () => {
    H.show = { ...NOTHING, lost: true };
    render(<SharedLine />);
    expect(screen.getByText("Your screen is no longer shared")).toBeInTheDocument();
    await userEvent.click(key("Share Again")!);
    expect(H.did).toEqual([["showAgain"]]);
  });
});

describe("theirs", () => {
  const theirs = (over: Partial<ShowState> = {}) => {
    H.presenter = "ama";
    H.show = { ...NOTHING, picture: { from: "ama", track: { addEventListener: () => {}, removeEventListener: () => {} } as unknown as MediaStreamTrack }, ...over };
  };

  it.each(DESIGNS)("%s: a small picture in the call's own card, the other person on a line above it", async (design) => {
    theirs();
    const { container } = render(<Call design={design} />);
    expect(screen.getByText("Amina Njoya is sharing a screen")).toBeInTheDocument();
    expect(card().querySelector("[data-call-small]")).not.toBeNull();
    expect(within(card()).getByRole("timer")).toHaveTextContent("1:05");
    expect(key("End Call")).toBeInTheDocument();
    expect(key("Share Screen")).toBeNull();
    expect(await axe(container)).toHaveNoViolations();
  });

  it("large on a computer: the call stands beside it, whole, and End Call stays", () => {
    theirs({ large: true });
    render(<Call />);
    expect(card().className).toContain("md:inset-4");
    expect(card().querySelector("[data-call-small]")).toBeNull();
    expect(key("End Call")).toBeInTheDocument();
  });

  it("on the bar: whose it is, and nothing to stop", () => {
    theirs();
    render(<SharedLine />);
    expect(screen.getByText("Amina Njoya is sharing a screen")).toBeInTheDocument();
    expect(key("Stop Sharing")).toBeNull();
  });
});
