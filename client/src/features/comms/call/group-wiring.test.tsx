/**
 * The group call on the app's real surfaces (guide §3.10, §3.12, §3.13): its
 * ring, its screen, its bar, the strip in its conversation, the lock screen, the
 * panel that starts it, and Add Someone on a call of two. The two stores are
 * played here; what they do is in group-session.test.ts and call-session.test.ts.
 *
 * THE RULE is the one of a call of two (call-visible.test.tsx): while this device
 * is on the call, one of its surfaces is on screen, with a way out, and never two.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";

const F = vi.hoisted(() => ({
  names: [
    "answerGroup", "declineGroup", "joinGroup", "endAndJoin", "leaveGroup", "leaveElsewhere", "startGroup", "setGroupMuted", "addPeople",
    "removeSomeone", "muteSomeone", "makeHost", "muteEveryone", "lockMicrophones", "endForEveryone", "takeGroupMicrophoneBack",
    "resumeGroupAudio", "setGroupRoute", "setGroupOutput", "setGroupNoise",
  ] as const,
}));
const G = vi.hoisted(() => {
  const subs = new Set<() => void>();
  const nobodyShows = { mine: null, busy: false, problem: null, lost: false, choosing: false, picture: null, pace: "full", forVoices: false, large: false };
  const store = {
    show: { now: () => nobodyShows, subscribe: () => () => {}, looks: () => () => {} },
    state: {} as Record<string, unknown>,
    fns: {} as Record<string, ReturnType<typeof vi.fn>>,
    set(patch: Record<string, unknown>) {
      store.state = { ...store.state, ...patch };
      subs.forEach((f) => f());
    },
    subscribe(f: () => void) {
      subs.add(f);
      return () => void subs.delete(f);
    },
  };
  return store;
});
const D = vi.hoisted(() => ({ state: {} as Record<string, unknown> }));
const S = vi.hoisted(() => ({
  auth: { status: "authed", user: { id: "me", user_id: "me", email: "p@x.cm", display_name: "Paul" }, lockReason: null, unlockedElsewhere: 0, abandonLock: () => {} } as Record<string, unknown>,
  caps: {} as Record<string, unknown>,
  members: [] as Array<{ user_id: string; full_name: string }>,
  call: {} as Record<string, unknown>,
}));

vi.mock("./group-session", async () => {
  const React = await import("react");
  for (const n of F.names) G.fns[n] = vi.fn(async () => true);
  const use = <T,>(part: (s: Record<string, unknown>) => T): T => {
    const read = () => part(G.state);
    return React.useSyncExternalStore(G.subscribe, read, read);
  };
  return {
    ...G.fns,
    groupShow: G.show, stopTheirScreen: async () => {},
    useGroupCall: () => use((s) => s), useGroupPart: use, groupCallNow: () => G.state, readGroupVoices: async () => ({}),
    clearGroupEnded: () => G.set({ ended: null }), clearGroupCut: () => G.set({ cut: null }), clearGroupRefused: () => G.set({ refused: null }),
    clearGroupProblem: () => G.set({ problem: null }), dismissInvite: () => G.set({ invite: null }),
  };
});
vi.mock("./call-session", () => ({
  useCall: () => D.state, callNow: () => D.state, onCallChange: () => () => {}, myUserId: () => "me", wireCallSocket: () => {}, initCallDeepLink: () => {}, endCallAndSettle: async () => {},
  answer: async () => {}, decline: async () => {}, hangup: async () => {}, setMuted: () => {}, setNoise: async () => {}, resumeAudio: async () => {},
  setAudioRoute: async () => {}, setAudioOutput: async () => {}, chooseRecording: async () => {}, redial: async () => {}, dismissRedial: () => {},
  clearSummaryNotice: () => {}, clearTranscriptionIssue: () => {}, clearNotice: () => {}, clearOtherEnded: () => {},
  endElsewhere: async () => {}, continueHere: async () => {}, holdAndAnswer: async () => {}, switchCalls: async () => {}, takeMicrophoneBack: async () => {},
  readCallVoice: async () => ({ me: 0, peer: 0 }), dial: async () => {},
}));
vi.mock("@/lib/smartcomm-api", async (orig) => ({
  ...(await orig<typeof import("@/lib/smartcomm-api")>()),
  fetchCallCapabilities: async () => S.caps,
  fetchPersonCard: async () => ({ user_id: "amadou", full_name: "Amadou Diop", avatar_ref: null, last_seen_at: null }),
  listMembers: async () => S.members,
  getChannel: async () => ({ group_id: "g1", name: "Operations", kind: "DEPARTMENT" }),
  getCall: async () => S.call,
}));
vi.mock("@/lib/api-client", async (orig) => {
  const mod = await orig<typeof import("@/lib/api-client")>();
  const people = ["Berthe Ewane", "Chi Fon", "Daniel Etoga"].map((full_name, i) => ({ user_id: ["berthe", "chi", "daniel"][i], full_name, email: null, avatar_ref: null }));
  return { ...mod, tenant: async (path: string, ...rest: []) => (path.startsWith("/smartcomm/colleagues") ? people : mod.tenant(path, ...rest)) };
});
vi.mock("@/app/auth/auth-context", () => ({ useAuth: () => S.auth }));
vi.mock("@/app/branding/branding-context", () => ({ useBranding: () => ({ branding: { name: "Acme", logoUrl: null } }) }));
vi.mock("@/features/auth/sign-in-panel", () => ({ SignInPanel: () => null }));
vi.mock("@/lib/comms-socket", () => ({
  getCommsSocket: () => ({ connected: true, on: vi.fn(), off: vi.fn(), emit: vi.fn() }), disconnectCommsSocket: () => {}, onCommsSocketClosed: () => {},
}));
vi.mock("./call-ring-prompt", () => ({ CallRingPrompt: () => null }));
vi.mock("../drawer/comms-drawer", () => ({ CommsDrawer: () => null }));

import { LockLayer } from "@/features/auth/lock-screen";
import { ToastProvider } from "@/components/ui/toast";
import { TooltipProvider } from "@/components/ui/tooltip";
import type { GroupCallState, GroupPersonState } from "@/lib/group-call-api";
import { registerLiveCall } from "@/lib/live-call";
import { CommsLive } from "../comms-live";
import { resetCallCapabilities } from "./call-capabilities";
import { CallElsewhereLine } from "./call-elsewhere-line";
import { setCallView, type CallView } from "./call-view";
import { callInChat, nextVoices } from "./group-here";
import { GroupCallKey, RowCallLine, RowJoinKey, RowMarksAbove } from "./group-start";
import { NO_RECORDING } from "./group-recording";
import { closeGroupStart, openGroupStart } from "./group-start-open";
import { ThreadCallStrip } from "./thread-call-strip";

const NAMES: Record<string, string> = { me: "Paul", amadou: "Amadou Diop", berthe: "Berthe Ewane", chi: "Chi Fon" };
const callOf = (states: Record<string, GroupPersonState>, over: Partial<GroupCallState> = {}): GroupCallState => ({
  call_id: "gc1", kind: "GROUP", rev: 3, status: "IN_CALL", group_id: "g1", channel_name: "Operations", caller_id: "amadou", host_id: "amadou",
  mics_locked: false, started_at: "2026-12-30T09:00:00Z", connected_at: "2026-12-30T09:00:05Z", ends_at: "2026-12-30T09:30:05Z",
  recording_enabled: false, max_people: 8, server_now: "2026-12-30T09:01:20Z",
  people: Object.entries(states).map(([id, state], seat) => ({ user_id: id, name: NAMES[id], avatar_ref: null, seat, state, in_room: true, invited_by: "amadou" })),
  ...over,
});
const FACT = { muted: false, quality: "good", lost: false, away: false };
const idle = () => ({
  phase: "idle", call: null, ring: null, ringSecondsLeft: 0, answerError: null, target: null, targetGroup: null, room: {}, arrived: false,
  muted: false, held: false, away: false, micNeedsTap: false, recovering: false, quality: { state: "good" }, audio: { kind: "none", busy: false, failed: false },
  noise: { enabled: false, status: "off", reason: null }, audioBlocked: false, elapsedS: null, minutesLeft: null, notice: null, problem: null, busy: false,
  invite: null, elsewhere: null, cut: null, refused: null, full: null, ended: null, progress: {}, recording: NO_RECORDING,
});
const onIt = (over: Record<string, unknown> = {}) => ({
  phase: "in_call", call: callOf({ amadou: "JOINED", me: "JOINED", berthe: "JOINED" }), target: null, arrived: true, elapsedS: 75,
  room: { amadou: FACT, berthe: FACT }, ...over,
});
const RING = {
  call_id: "gc1", group_id: "g1", channel_name: "Operations", from: { user_id: "amadou", name: "Amadou Diop" }, people: 5, recording_enabled: false,
  ring_timeout_s: 60,
};
const direct = (over: Record<string, unknown> = {}) => ({
  phase: "idle", call: null, peerName: null, ringSecondsLeft: 0, elapsedS: 0, muted: false, peerMuted: false, warning: false, recordingEnabled: false,
  recordingChoice: false, recordingStarted: false, recordingBusy: false, recordingProblem: null, recordingLost: 0, endedReason: null, lastError: null,
  answerError: null, calledMeanwhile: null, summaryNotice: null, transcriptionIssue: null, noise: { enabled: false, status: "off", reason: null },
  quality: { state: "good" }, recovering: false, audioBlocked: false, audio: { kind: "none" }, redial: null, elsewhere: null, callsAvailable: true,
  waitingCaller: null, peerBusy: false, hold: null, micNeedsTap: false, parked: null, switching: false, otherEnded: null, notice: null, ...over,
});
const onTwo = (over: Record<string, unknown> = {}) => direct({
  phase: "in_call", call: { call_id: "c1", group_id: "g9", caller_id: "me", callee_id: "amadou" }, peerName: "Amadou Diop", elapsedS: 30, ...over,
});

const PLACES = {
  "another screen": { path: "/billing/invoices", strips: [] },
  "another conversation": { path: "/comms?channel=g2", strips: ["g2"] },
  "the call's conversation": { path: "/comms?channel=g1", strips: ["g1"] },
  "the call's conversation, in the drawer": { path: "/wms", strips: ["g1"] },
  "the call's conversation, not drawn yet": { path: "/comms?channel=g1", strips: [] },
} as const;
const RUNNING = {
  call_id: "gc1", status: "IN_CALL" as const, started_at: "2026-12-30T09:00:00Z", recording_enabled: false, people: 5, places_left: 3,
  names: ["Amadou Diop", "Berthe Ewane"], my_state: null, may_join: true,
};
const show = (place: keyof typeof PLACES = "another screen", { running = null as typeof RUNNING | null, more = null as React.ReactNode } = {}) => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <ToastProvider>
      <TooltipProvider>
        <MemoryRouter initialEntries={[PLACES[place].path]}>
          <CallElsewhereLine />
          {PLACES[place].strips.map((g) => <ThreadCallStrip key={g} groupId={g} running={running} />)}
          {more}
          <CommsLive />
          <LockLayer />
        </MemoryRouter>
      </TooltipProvider>
    </ToastProvider>
  </QueryClientProvider>,
);
const SURFACES = "[data-call-surface='screen'], [data-call-surface='bar'], [data-call-surface='thread-live'], [data-call-surface='lock']";
const usable = (what = SURFACES) => [...document.querySelectorAll<HTMLElement>(what)].filter((el) => !el.closest(".praxis-locked"));
const press = (name: RegExp | string) => userEvent.click(screen.getByRole("button", { name }));

beforeEach(() => {
  S.auth.status = "authed";
  S.caps = { calls: true, can_dial: true, recording: true, settings_admin: false, group: { available: true, max_people: 8 } };
  S.members = [{ user_id: "me", full_name: "Paul" }, { user_id: "amadou", full_name: "Amadou Diop" }, { user_id: "berthe", full_name: "Berthe Ewane" }];
  S.call = { ...callOf({ amadou: "JOINED", berthe: "JOINED", chi: "RINGING" }), call_id: "gc7" };
  G.state = idle();
  D.state = direct();
  for (const n of F.names) G.fns[n].mockClear();
  registerLiveCall({ on: () => G.state.phase === "in_call", end: async () => {} });
  resetCallCapabilities();
  closeGroupStart();
  setCallView("auto");
});

describe("the group this device is on is on screen, once, with a way out", () => {
  const all = (["starting", "joining", "in_call"] as const).flatMap((phase) => (["auto", "full", "bar"] as CallView[])
    .flatMap((view) => (Object.keys(PLACES) as Array<keyof typeof PLACES>).flatMap((place) => [false, true].map((locked) => ({ phase, view, place, locked })))))
    // Not yet asked for: the panel it is started from is what is on the screen.
    .filter((x) => x.phase !== "starting" || x.locked);

  it.each(all)("$phase, shown $view, on $place, locked: $locked", ({ phase, view, place, locked }) => {
    G.state = { ...idle(), ...(phase === "in_call" ? onIt() : { phase, target: "gc1", targetGroup: "g1" }) };
    if (locked) S.auth.status = "locked";
    show(place);
    act(() => setCallView(view));
    let seen = usable();
    expect(seen).toHaveLength(1);
    // Minimised it is one round button, and the way out is one press away.
    if (seen[0].matches("[data-call-button]")) {
      act(() => seen[0].click());
      seen = usable();
      expect(seen).toHaveLength(1);
    }
    expect(within(seen[0]).getByRole("button", { name: "Leave" })).toBeInTheDocument();
    // Going in, nobody has said yet whether it is recorded, so nothing is said.
    if (phase === "in_call") expect(seen[0].textContent).toContain("This call is not recorded.");
    else expect(seen[0].textContent).not.toContain("This call is");
    if (locked) {
      expect(seen[0].dataset.callSurface).toBe("lock");
      expect(document.getElementById("praxis-lock-root")!.textContent).not.toMatch(/Amadou|Berthe|Operations/);
    }
  });

  it("opens its own screen when this person starts or joins it, and comes back quietly after a refresh", () => {
    show("the call's conversation");
    act(() => G.set({ phase: "joining", target: "gc1", targetGroup: "g1" }));
    expect(usable()[0].dataset.callSurface).toBe("screen");
    expect(screen.getByText("Connecting…")).toBeInTheDocument();
    act(() => G.set(idle()));
    act(() => G.set({ phase: "joining", target: "gc1", targetGroup: "g1", recovering: true, call: callOf({ amadou: "JOINED", me: "JOINED" }) }));
    expect(usable()[0].dataset.callSurface).toBe("thread-live");
  });

  it("a call of two that became it stays the way it was shown, and the next call starts as usual", () => {
    D.state = onTwo();
    show("another screen");
    act(() => setCallView("bar"));
    D.state = direct({ phase: "ended", call: { call_id: "c1", group_id: "g9", caller_id: "me", callee_id: "amadou" }, endedReason: "became_group" });
    act(() => G.set(onIt({ call: callOf({ amadou: "JOINED", me: "JOINED", berthe: "JOINED" }, { group_id: null, channel_name: null, from_call_id: "c1" }) })));
    expect(usable().map((el) => el.dataset.callSurface)).toEqual(["bar"]);
    // It has no conversation of its own to open.
    expect(screen.queryByRole("button", { name: "Open the Conversation" })).toBeNull();
    D.state = direct();
    act(() => G.set(idle()));
    act(() => G.set(onIt()));
    expect(usable().map((el) => el.dataset.callSurface)).toEqual(["screen"]);
  });

  it("Leave, Mute and the host's own things reach the call", async () => {
    G.state = { ...idle(), ...onIt({ call: callOf({ me: "JOINED", amadou: "JOINED", berthe: "RINGING" }, { host_id: "me" }) }) };
    show();
    await press("Mute");
    expect(G.fns.setGroupMuted).toHaveBeenCalledWith(true);
    await press(/Amadou Diop/);
    await userEvent.click(await screen.findByRole("menuitem", { name: "Remove from Call" }));
    const sure = screen.queryByRole("alertdialog") ?? screen.queryByRole("dialog", { name: /Remove/ });
    if (sure) await userEvent.click(within(sure).getByRole("button", { name: /Remove/ }));
    expect(G.fns.removeSomeone).toHaveBeenCalledWith("amadou");
    await press("Leave");
    expect(G.fns.leaveGroup).toHaveBeenCalled();
  });
});

describe("while Praxis is locked", () => {
  it("shows the time, how many, and what was done to this person, without a name", () => {
    G.state = { ...idle(), ...onIt({ notice: "The host muted you", muted: true }) };
    S.auth.status = "locked";
    show();
    const bar = usable()[0];
    expect(bar.textContent).toContain("1:15");
    expect(bar.textContent).toContain("3 people");
    expect(bar.textContent).toContain("The host muted you");
  });

  it("does not offer to open a microphone the host holds", () => {
    G.state = { ...idle(), ...onIt({ held: true, muted: true }) };
    S.auth.status = "locked";
    show();
    expect(within(usable()[0]).getByRole("button", { name: "Unmute" })).toBeDisabled();
    expect(usable()[0].textContent).toContain("The host has locked the microphones.");
  });
});

describe("its ring", () => {
  const ringing = { ...RING };
  it("is a card on any other screen, and the line in its own conversation: one Answer", async () => {
    G.state = { ...idle(), phase: "incoming", ring: ringing, ringSecondsLeft: 50 };
    const other = show("another screen");
    expect(screen.getAllByRole("button", { name: /^Answer/ })).toHaveLength(1);
    expect(document.body.textContent).toContain("Amadou Diop");
    expect(document.body.textContent).toContain("This call is not recorded.");
    await press(/^Answer/);
    expect(G.fns.answerGroup).toHaveBeenCalledTimes(1);
    other.unmount();
    show("the call's conversation");
    expect(screen.getAllByRole("button", { name: /^Answer/ })).toHaveLength(1);
    expect(document.querySelector("[data-call-surface='thread-ring']")).not.toBeNull();
    await press(/^Decline/);
    expect(G.fns.declineGroup).toHaveBeenCalledTimes(1);
  });

  it("gives way to a call of two that rings: never two rings on the screen", () => {
    G.state = { ...idle(), phase: "incoming", ring: ringing, ringSecondsLeft: 50 };
    D.state = direct({ phase: "incoming", call: { call_id: "c1", group_id: "g9", caller_id: "chi", callee_id: "me" }, peerName: "Chi Fon", ringSecondsLeft: 50 });
    show();
    expect(screen.getAllByRole("button", { name: /^Answer/ })).toHaveLength(1);
    expect(document.body.textContent).toContain("Chi Fon");
  });

  it("puts who calls which conversation in the tab's title", () => {
    G.state = { ...idle(), phase: "incoming", ring: ringing, ringSecondsLeft: 50 };
    vi.useFakeTimers();
    try {
      show();
      act(() => vi.advanceTimersByTime(3_000));
      const seen = new Set<string>();
      for (let i = 0; i < 6; i += 1) {
        seen.add(document.title);
        act(() => vi.advanceTimersByTime(700));
      }
      expect([...seen].join("|")).toContain("Amadou Diop is calling Operations");
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("the quiet way in", () => {
  const line = () => document.querySelector<HTMLElement>("[data-call-surface='thread-join']");
  it("says who is on it and whether it is recorded, and Join goes in from here", async () => {
    show("the call's conversation", { running: RUNNING });
    expect(line()!.textContent).toContain("Call in progress, 5 people");
    expect(line()!.textContent).toContain("Amadou Diop, Berthe Ewane and 3 others");
    await press("Join");
    expect(G.fns.joinGroup).toHaveBeenCalledWith("gc1", "g1");
  });

  it("while I am on another call it ends that one, and says so on the button", async () => {
    D.state = onTwo();
    show("the call's conversation", { running: RUNNING });
    act(() => setCallView("bar"));
    await press("End and Join");
    expect(G.fns.endAndJoin).toHaveBeenCalledWith("gc1", "g1");
    expect(G.fns.joinGroup).not.toHaveBeenCalled();
  });

  it("what was told since wins over the list: more people, and over", () => {
    show("the call's conversation", { running: RUNNING });
    act(() => G.set({ progress: { g1: { ...RUNNING, group_id: "g1", live: true, people: 6 } } }));
    expect(line()!.textContent).toContain("6 people");
    act(() => G.set({ progress: { g1: null } }));
    expect(line()).toBeNull();
  });

  it("somebody the host took out sees it without Join, and so does a person who is on it elsewhere", () => {
    const removed = show("the call's conversation", { running: { ...RUNNING, may_join: false } });
    expect(line()).not.toBeNull();
    expect(screen.queryByRole("button", { name: "Join" })).toBeNull();
    removed.unmount();
    G.state = { ...idle(), elsewhere: { callId: "gc1", groupId: "g1", name: "Operations", people: 5, problem: null } };
    show("the call's conversation", { running: RUNNING });
    expect(screen.queryByRole("button", { name: "Join" })).toBeNull();
  });

  it("why it did not take is said beside it, and as a message anywhere else", async () => {
    const at = show("the call's conversation", { running: RUNNING });
    act(() => G.set({ refused: { callId: "gc1", groupId: "g1", text: "This call is full (8 people).", running: null } }));
    expect(within(line()!).getByText("This call is full (8 people).")).toBeInTheDocument();
    expect(G.state.refused).not.toBeNull();
    // Leaving the conversation leaves the sentence behind.
    at.unmount();
    expect(G.state.refused).toBeNull();
    show("another screen");
    act(() => G.set({ refused: { callId: "gc1", groupId: "g1", text: "This call is full (8 people).", running: null } }));
    expect(await screen.findByText("This call is full (8 people).")).toBeInTheDocument();
    expect(G.state.refused).toBeNull();
  });

  it("ends nobody's call for one that is full: no button, on the line, on the row, at the top", async () => {
    D.state = onTwo();
    const full = { ...RUNNING, people: 8, places_left: 0 };
    const row = (
      <>
        <RowJoinKey groupId="g1" name="Operations" call={callInChat(undefined, full)!} />
        <GroupCallKey channel={{ group_id: "g1", name: "Operations", kind: "DEPARTMENT" }} running={full} />
      </>
    );
    show("the call's conversation", { running: full, more: row });
    act(() => setCallView("bar"));
    expect(await within(line()!).findByText("This call is full (8 people).")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /join/i })).toBeNull();
    // Six are on it and two are being called, who keep their places.
    const told = (people: number, places_left: number) => ({ progress: { g1: { ...full, group_id: "g1", live: true, people, places_left } } });
    act(() => G.set(told(6, 0)));
    expect(within(line()!).getByText("This call is full (8 people).")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /join/i })).toBeNull();
    // One of them said no; and then somebody was quicker than the line.
    act(() => G.set(told(6, 1)));
    expect(within(line()!).getByRole("button", { name: "End and Join" })).toBeInTheDocument();
    act(() => G.set({ full: "gc1", refused: { callId: "gc1", groupId: "g1", text: "This call is full (8 people).", running: null } }));
    expect(within(line()!).getAllByText("This call is full (8 people).")).toHaveLength(1);
    expect(screen.queryByRole("button", { name: /join/i })).toBeNull();
  });

  it("a full call has a place for whoever it is calling", () => {
    const full = { ...RUNNING, people: 6, places_left: 0 };
    expect(callInChat(undefined, full)).toMatchObject({ full: true });
    expect(callInChat(undefined, { ...full, my_state: "RINGING" })).toMatchObject({ full: false });
    expect(callInChat(undefined, { ...full, my_state: "BUSY" })).toMatchObject({ full: true });
  });

  it("the unread number stands beside the time while Join has its place", () => {
    const call = callInChat(undefined, RUNNING)!;
    const marks = <i data-testid="unread">3</i>;
    show("another screen", {
      more: (
        <>
          <div data-testid="above"><RowMarksAbove groupId="g1" call={call}>{marks}</RowMarksAbove></div>
          <div data-testid="below"><RowCallLine groupId="g1" call={call}>{marks}</RowCallLine></div>
        </>
      ),
    });
    const where = () => ["above", "below"].filter((id) => within(screen.getByTestId(id)).queryByTestId("unread"));
    expect(where()).toEqual(["above"]);
    act(() => G.set(onIt()));
    expect(where()).toEqual(["below"]);
  });

  it("is on the row of the conversation too", async () => {
    show("another screen", { more: <RowJoinKey groupId="g1" name="Operations" call={callInChat(undefined, RUNNING)!} /> });
    await press("Join the call in Operations");
    expect(G.fns.joinGroup).toHaveBeenCalledWith("gc1", "g1");
    // While it rings here there is one way in, and that is Answer.
    act(() => G.set({ phase: "incoming", ring: RING, ringSecondsLeft: 50 }));
    expect(screen.queryByRole("button", { name: "Join the call in Operations" })).toBeNull();
    expect(screen.getAllByRole("button", { name: "Answer" })).toHaveLength(1);
  });

  it("on another call, only the button that says so ends it", async () => {
    G.set(onIt());
    show("another conversation", { more: (
      <>
        <GroupCallKey channel={{ group_id: "g9", name: "Finance", kind: "DEPARTMENT" }} running={{ ...RUNNING, call_id: "gc9" }} />
        <RowJoinKey groupId="g9" name="Finance" call={callInChat(undefined, { ...RUNNING, call_id: "gc9" })!} />
        <ThreadCallStrip groupId="g9" running={{ ...RUNNING, call_id: "gc9" }} />
      </>
    ) });
    await screen.findByRole("button", { name: "End and Join" });
    expect(screen.queryByRole("button", { name: /^Join/ })).toBeNull();
    await press("End and Join");
    expect(G.fns.endAndJoin).toHaveBeenCalledWith("gc9", "g9");
  });
});

describe("the phone at the top of the conversation", () => {
  const key = (running: typeof RUNNING | null = null, kind: "DEPARTMENT" | "CLIENT" = "DEPARTMENT") =>
    <GroupCallKey channel={{ group_id: "g1", name: "Operations", kind }} running={running} />;

  it("opens the panel with everybody ticked, me left out, and starts the call", async () => {
    show("another screen", { more: key() });
    await userEvent.click(await screen.findByRole("button", { name: "Start a group call" }));
    const panel = await screen.findByRole("dialog");
    expect(await within(panel).findByText("Amadou Diop")).toBeInTheDocument();
    expect(within(panel).queryByText("Paul")).toBeNull();
    await userEvent.click(within(panel).getByRole("button", { name: /Start Call/ }));
    expect(G.fns.startGroup).toHaveBeenCalledWith("g1", ["amadou", "berthe"], true);
    act(() => G.set({ ...onIt({ call: callOf({ me: "JOINED", amadou: "RINGING", berthe: "RINGING" }), elapsedS: null }) }));
    expect(screen.queryByRole("dialog", { name: /Start/ })).toBeNull();
    expect(usable().map((el) => el.dataset.callSurface)).toEqual(["screen"]);
  });

  it("says in the panel why it did not start, and a call somebody else began can be joined there", async () => {
    show();
    act(() => openGroupStart("g1", "Operations"));
    const panel = await screen.findByRole("dialog");
    act(() => G.set({ refused: { callId: null, groupId: "g1", text: "A call is already going on in this conversation. Join it.", running: "gc7" } }));
    expect(within(panel).getByText("A call is already going on in this conversation. Join it.")).toBeInTheDocument();
    expect(await within(panel).findByText("Amadou Diop and Berthe Ewane")).toBeInTheDocument();
    expect(within(panel).queryByRole("checkbox")).toBeNull();
    await userEvent.click(within(panel).getByRole("button", { name: /^Join/ }));
    expect(G.fns.joinGroup).toHaveBeenCalledWith("gc7", "g1");
  });

  it("offers to start one again when the call that was on is over", async () => {
    show();
    act(() => openGroupStart("g1", "Operations"));
    const panel = await screen.findByRole("dialog");
    act(() => G.set({ refused: { callId: null, groupId: "g1", text: "A call is already going on in this conversation. Join it.", running: "gc7" } }));
    await within(panel).findByText("Amadou Diop and Berthe Ewane");
    S.call = { ...S.call, status: "ENDED" };
    act(() => G.set({ progress: { g1: null } }));
    expect(await within(panel).findByRole("button", { name: "Start Call" })).toBeInTheDocument();
    // Its two people, and the recording.
    expect(within(panel).getAllByRole("checkbox")).toHaveLength(3);
  });

  it("closing it while the call is being started is leaving", async () => {
    show();
    act(() => openGroupStart("g1", "Operations"));
    await screen.findByRole("dialog");
    act(() => G.set({ phase: "starting" }));
    await press("Cancel");
    expect(G.fns.leaveGroup).toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("is the way into a call that is on, and back to its screen", async () => {
    show("another screen", { more: key(RUNNING) });
    await userEvent.click(await screen.findByRole("button", { name: "Join the group call" }));
    expect(G.fns.joinGroup).toHaveBeenCalledWith("gc1", "g1");
    act(() => G.set(onIt()));
    act(() => setCallView("bar"));
    // The bar has one as well; this one is the header's.
    await userEvent.click(screen.getAllByRole("button", { name: "Open the Call" })[0]);
    expect(usable().map((el) => el.dataset.callSurface)).toEqual(["screen"]);
  });

  it.each([
    ["the company has no group calls", { group: null }, "DEPARTMENT" as const],
    ["this person may not call", { can_dial: false }, "DEPARTMENT" as const],
    ["it is a client's conversation", {}, "CLIENT" as const],
  ])("is not there when %s", async (_why, caps, kind) => {
    Object.assign(S.caps, caps);
    show("another screen", { more: key(null, kind) });
    await act(async () => { await Promise.resolve(); });
    expect(screen.queryByRole("button", { name: "Start a group call" })).toBeNull();
  });
});

describe("Add Someone on a call of two", () => {
  const add = () => screen.findByRole("button", { name: "Add Someone" });

  it.each([
    ["the company has no group calls", { group: null }, {}],
    ["the call server is away", { group: { available: false, max_people: 8 } }, {}],
    ["the call is on hold", {}, { hold: { mine: true, sinceS: 3 } }],
    ["another call is on hold", {}, { parked: { call_id: "c2", peerName: "Chi Fon", since: 0 } }],
    ["it is not answered yet", {}, { phase: "outgoing" }],
  ])("is not offered when %s", async (_why, caps, over) => {
    Object.assign(S.caps, caps);
    D.state = onTwo(over);
    show();
    await act(async () => { await Promise.resolve(); });
    expect(screen.queryByRole("button", { name: "Add Someone" })).toBeNull();
  });

  it("shows who is being called beside the call, which goes on; whoever called can stop it", async () => {
    D.state = onTwo();
    show();
    expect(await add()).toBeInTheDocument();
    act(() => G.set({
      phase: "growing",
      call: callOf({ me: "WAITING", amadou: "WAITING", berthe: "RINGING" }, { status: "RINGING", from_call_id: "c1", group_id: null, host_id: "me" }),
    }));
    expect(usable().map((el) => el.dataset.callSurface)).toEqual(["screen"]);
    expect(screen.getByText("Ringing Berthe Ewane…")).toBeInTheDocument();
    await press("Stop Ringing");
    expect(G.fns.removeSomeone).toHaveBeenCalledWith("berthe");
    act(() => G.set({ ...idle(), notice: "Berthe Ewane did not answer" }));
    expect(screen.getByText("Berthe Ewane did not answer")).toBeInTheDocument();
  });

  it("the other of the two adds people while I choose: what still fits is said, and then that it is full", async () => {
    Object.assign(S.caps, { group: { available: true, max_people: 5 } });
    D.state = onTwo();
    show();
    await userEvent.click(await add());
    for (const name of ["Berthe Ewane", "Chi Fon", "Daniel Etoga"]) await userEvent.click(await screen.findByText(name));
    expect(screen.getByText("0 places left")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Call 3 People" })).toBeEnabled();
    const by = (states: Record<string, GroupPersonState>) => act(() => G.set({
      phase: "growing", problem: "This call is full (5 people).",
      call: callOf({ me: "WAITING", amadou: "WAITING", ...states }, { status: "RINGING", from_call_id: "c1", group_id: null, host_id: "amadou", max_people: 5 }),
    }));
    by({ x1: "RINGING", x2: "RINGING" });
    expect(screen.getByText("Only one place is left now. Choose one person.")).toBeInTheDocument();
    expect(screen.queryByText("This call is full (5 people).")).toBeNull();
    expect(screen.getByText("1 place left")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Call 3 People" })).toBeDisabled();
    // One of the three is called by the other: not called once more by me.
    by({ berthe: "RINGING", x2: "RINGING", x3: "RINGING" });
    expect(screen.getByText("This call is full (5 people).")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Call 2 People" })).toBeDisabled();
  });

  it("says that this device is still on its way in, when that takes longer than usual", () => {
    vi.useFakeTimers();
    try {
      D.state = onTwo();
      G.state = { ...idle(), phase: "growing", call: callOf({ me: "WAITING", amadou: "JOINED", berthe: "JOINED" }, { from_call_id: "c1", group_id: null }) };
      show();
      act(() => vi.advanceTimersByTime(1_000));
      expect(screen.queryByText("Connecting to the group call…")).toBeNull();
      act(() => vi.advanceTimersByTime(1_000));
      expect(screen.getByText("Connecting to the group call…")).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it("in the group already, the call of two that is closing shows nothing more", () => {
    D.state = onTwo();
    G.state = { ...idle(), ...onIt({ call: callOf({ me: "JOINED", amadou: "WAITING", berthe: "JOINED" }, { from_call_id: "c1", group_id: null }) }) };
    show("another conversation");
    expect(usable().map((el) => el.dataset.callSurface)).toEqual(["screen"]);
    expect(screen.getByRole("button", { name: "Leave" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "End Call" })).toBeNull();
  });

  it("this device could not come along: the call of two stays, with Join Again", async () => {
    D.state = onTwo();
    G.state = {
      ...idle(), phase: "growing", call: callOf({ me: "WAITING", amadou: "JOINED", berthe: "JOINED" }, { from_call_id: "c1", group_id: null }),
      cut: { callId: "gc1", groupId: null, text: "You could not join the group call", action: "join" },
    };
    show();
    expect(screen.getByText("You could not join the group call")).toBeInTheDocument();
    await press("Join Again");
    expect(G.fns.joinGroup).toHaveBeenCalledWith("gc1");
  });
});

describe("a group that calls while I am on another call", () => {
  const invite = { callId: "gc1", from: "Amadou Diop", chat: "Operations", recorded: false };
  it.each([["a call of two", true], ["a group", false]])("on %s: a quiet line with End and Join", async (_on, two) => {
    if (two) D.state = onTwo();
    G.state = { ...idle(), ...(two ? {} : onIt({ call: callOf({ me: "JOINED", berthe: "JOINED" }, { call_id: "gc9", group_id: "g9" }) })), invite };
    show();
    expect(screen.getByText("Amadou Diop is calling the group Operations")).toBeInTheDocument();
    await press("End and Join");
    expect(G.fns.endAndJoin).toHaveBeenCalledWith("gc1");
  });

  it("and once I am free, a card with Join", async () => {
    G.state = { ...idle(), invite };
    show();
    // Before anybody joins, whether it is recorded is said.
    expect(screen.getByText("This call is not recorded.")).toBeInTheDocument();
    await press("Join");
    expect(G.fns.joinGroup).toHaveBeenCalledWith("gc1");
  });
});

describe("cut, over, or on another device", () => {
  it("cut: the way back in; the call is gone: a new one from the same panel", async () => {
    G.state = { ...idle(), cut: { callId: "gc1", groupId: "g1", text: "You lost the connection to the group call", action: "join" } };
    show();
    // Above the message box, which says how high it reaches; on a phone, above the app's bar.
    const card = document.querySelector("[data-call-surface=cut]")!;
    expect(card.className).toContain("md:bottom-[max(1rem,var(--fab-floor,0px))]");
    expect(card.className).toContain("bottom-[max(calc(5rem+env(safe-area-inset-bottom)),var(--fab-floor,0px))]");
    await press("Join Again");
    expect(G.fns.joinGroup).toHaveBeenCalledWith("gc1", "g1");
    act(() => G.set({ cut: { callId: "gc1", groupId: "g1", text: "The group call was cut. Start it again.", action: "start" } }));
    await userEvent.click(await screen.findByRole("button", { name: "Start Again" }));
    expect(await screen.findByRole("dialog")).toHaveTextContent("Operations");
    expect(G.state.cut).toBeNull();
  });

  it("says how it ended, once, and not beside the card that says it was cut", async () => {
    show();
    act(() => G.set({ phase: "ended", ended: { callId: "gc1", reason: "ended_by_host", rang: false, title: "Operations" } }));
    expect(await screen.findByText("The host ended the call for everyone")).toBeInTheDocument();
    expect(G.state.ended).toBeNull();
    act(() => G.set({
      phase: "idle", ended: { callId: "gc2", reason: "call_server", rang: false, title: "Operations" },
      cut: { callId: "gc2", groupId: "g1", text: "The group call was cut. Start it again.", action: "start" },
    }));
    expect(screen.queryByText("The group call has ended")).toBeNull();
  });

  it.each([[false, 1], [true, 0]])("the call of two that became a group (cut off from it: %s)", async (cutOff, said) => {
    D.state = onTwo();
    show();
    act(() => {
      D.state = onTwo({ phase: "ended", endedReason: "became_group" });
      G.set({ phase: "idle", ...(cutOff ? { cut: { callId: "gc1", groupId: null, text: "You could not join the group call", action: "join" } } : {}) });
    });
    await act(async () => { await Promise.resolve(); });
    expect(screen.queryAllByText("The call goes on as a group call")).toHaveLength(said);
    expect(screen.queryAllByText("You could not join the group call")).toHaveLength(1 - said);
  });

  it("on another device: a line in the shell, with Continue Here and Leave", async () => {
    G.state = { ...idle(), elsewhere: { callId: "gc1", groupId: "g1", name: "Operations", people: 3, problem: null } };
    show();
    expect(screen.getByText("You are on the call in Operations, but not on this screen")).toBeInTheDocument();
    await press("Continue the call in Operations here");
    expect(G.fns.joinGroup).toHaveBeenCalledWith("gc1", "g1");
    await press("Leave");
    expect(G.fns.leaveElsewhere).toHaveBeenCalled();
    // Cut off from that very call: the card has the way back, and one is enough.
    act(() => G.set({ cut: { callId: "gc1", groupId: "g1", text: "You could not join the group call", action: "join" } }));
    expect(screen.queryByText(/not on this screen/)).toBeNull();
  });
});

describe("what goes on in a conversation", () => {
  it("nobody on it is no call, and a removed person has no way in", () => {
    expect(callInChat(undefined, null)).toBeNull();
    expect(callInChat(undefined, { ...RUNNING, people: 0 })).toBeNull();
    expect(callInChat(null, RUNNING)).toBeNull();
    expect(callInChat(undefined, { ...RUNNING, my_state: "REMOVED" })).toMatchObject({ callId: "gc1", mayJoin: false });
    // Another call than the one the list was read with: its refusal is not this one's.
    expect(callInChat({ ...RUNNING, call_id: "gc2", group_id: "g1", live: true }, { ...RUNNING, may_join: false })).toMatchObject({ callId: "gc2", mayJoin: true });
  });

  it("the voices keep the same object while nobody's step changes", () => {
    const quiet = nextVoices({}, { amadou: 0 });
    expect(nextVoices(quiet, { amadou: 0 })).toBe(quiet);
    expect(nextVoices(quiet, { amadou: 0.6 })).not.toBe(quiet);
  });
});
