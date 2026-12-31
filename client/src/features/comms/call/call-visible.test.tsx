/**
 * THE RULE (owner, 29/12/2026): while this device holds a call, it is on screen,
 * with a way to end it. The full call screen, the docked bar (the strip, inside
 * the call's own conversation) or the bar on the lock screen; one of them,
 * always, and never two. And while the server says I am on a call that this
 * device does not hold, a line says so and offers End Call.
 *
 * Every phase in which a device holds a call, by every way of showing it, on
 * every kind of screen, locked and not.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";

const S = vi.hoisted(() => ({
  state: {} as Record<string, unknown>,
  auth: { status: "authed", user: { id: "me", user_id: "me", email: "p@x.cm", display_name: "Paul" }, lockReason: null, unlockedElsewhere: 0, abandonLock: vi.fn() } as Record<string, unknown>,
  hangup: vi.fn(async () => {}), setMuted: vi.fn(), endElsewhere: vi.fn(async () => {}), endCallAndSettle: vi.fn(async () => {}),
  holdAndAnswer: vi.fn(async () => {}), switchCalls: vi.fn(async () => {}), continueHere: vi.fn(async () => {}), takeMicrophoneBack: vi.fn(async () => {}),
}));

vi.mock("./call-session", () => ({
  useCall: () => S.state, callNow: () => S.state, onCallChange: () => () => {},
  answer: async () => {}, decline: async () => {}, hangup: () => S.hangup(), setMuted: (m: boolean) => S.setMuted(m),
  endElsewhere: () => S.endElsewhere(), endCallAndSettle: () => S.endCallAndSettle(),
  holdAndAnswer: () => S.holdAndAnswer(), switchCalls: () => S.switchCalls(), continueHere: () => S.continueHere(),
  takeMicrophoneBack: () => S.takeMicrophoneBack(), clearNotice: () => { S.state.notice = null; }, clearOtherEnded: () => { S.state.otherEnded = null; },
  wireCallSocket: () => {}, myUserId: () => "me", clearSummaryNotice: () => {}, clearTranscriptionIssue: () => {}, initCallDeepLink: () => {},
  redial: async () => {}, dismissRedial: () => {}, resumeAudio: async () => {}, setNoise: async () => {},
  setAudioRoute: async () => {}, setAudioOutput: async () => {}, readCallVoice: async () => ({ me: 0, peer: 0 }),
}));
vi.mock("@/lib/smartcomm-api", async (orig) => ({
  ...(await orig<typeof import("@/lib/smartcomm-api")>()),
  fetchCallCapabilities: async () => ({ calls: true, can_dial: true, recording: true, settings_admin: false }),
  fetchPersonCard: async () => ({ user_id: "them", full_name: "Aïcha", avatar_ref: null, last_seen_at: null }),
}));
vi.mock("@/app/auth/auth-context", () => ({ useAuth: () => S.auth }));
vi.mock("@/app/branding/branding-context", () => ({ useBranding: () => ({ branding: { name: "Acme", logoUrl: null } }) }));
vi.mock("@/features/auth/sign-in-panel", () => ({
  SignInPanel: ({ onSwitchAccount }: { onSwitchAccount: () => void }) => <button onClick={onSwitchAccount}>Not you?</button>,
}));
vi.mock("@/lib/comms-socket", () => ({
  getCommsSocket: () => ({ connected: true, on: vi.fn(), off: vi.fn(), emit: vi.fn() }),
  disconnectCommsSocket: () => {}, onCommsSocketClosed: () => {},
}));
vi.mock("./call-ring-prompt", () => ({ CallRingPrompt: () => null }));
vi.mock("../drawer/comms-drawer", () => ({ CommsDrawer: () => null }));

import { ThreadCallStrip } from "./thread-call-strip";
import { CallElsewhereLine } from "./call-elsewhere-line";
import { CommsLive } from "../comms-live";
import { LockLayer } from "@/features/auth/lock-screen";
import { ToastProvider } from "@/components/ui/toast";
import { TooltipProvider } from "@/components/ui/tooltip";
import { setCallView, type CallView } from "./call-view";
import { registerLiveCall } from "@/lib/live-call";

const PHASES = ["dialing", "outgoing", "connecting", "in_call"] as const;
const VIEWS: CallView[] = ["auto", "full", "bar"];
/** What is on screen beside the shell. The address of the last two names the
 *  call's conversation, and the conversation is not there: still loading, or
 *  refused. That left a call with no screen at all. */
const PLACES = {
  "another screen": { path: "/billing/invoices", strips: [] },
  "another conversation": { path: "/comms?channel=g2", strips: ["g2"] },
  "the call's conversation": { path: "/comms?channel=g1", strips: ["g1"] },
  "the call's conversation, in the drawer": { path: "/wms", strips: ["g1"] },
  "the call's conversation, not drawn yet": { path: "/comms?channel=g1", strips: [] },
} as const;

const SURFACES = "[data-call-surface='screen'], [data-call-surface='bar'], [data-call-surface='thread-live'], [data-call-surface='lock']";
/** Surfaces a person can use: not sealed behind the lock. */
const onScreen = () => [...document.querySelectorAll<HTMLElement>(SURFACES)].filter((el) => !el.closest(".praxis-locked"));
/** What is on screen, once a minimised call's round button has been pressed (docked-call.test.tsx has the button itself). */
const usable = () => {
  const seen = onScreen();
  if (seen.length !== 1 || !seen[0].matches("[data-call-button]")) return seen;
  act(() => seen[0].click());
  return onScreen();
};

const show = (place: keyof typeof PLACES) => render(
  <ToastProvider>
    <TooltipProvider>
      <MemoryRouter initialEntries={[PLACES[place].path]}>
        {/* The shell's own row (app-shell.tsx). */}
        <CallElsewhereLine />
        {PLACES[place].strips.map((g) => <ThreadCallStrip key={g} groupId={g} />)}
        <CommsLive />
        <LockLayer />
      </MemoryRouter>
    </TooltipProvider>
  </ToastProvider>,
);

beforeEach(() => {
  S.auth.status = "authed";
  S.state = {
    phase: "in_call", call: { call_id: "c1", group_id: "g1", caller_id: "me", callee_id: "them" },
    peerName: "Aïcha Ndongo", ringSecondsLeft: 50, elapsedS: 75, muted: false, peerMuted: false, warning: false,
    recordingEnabled: true, recordingChoice: false, recordingStarted: false, recordingBusy: false, recordingProblem: null,
    recordingLost: 0, endedReason: null, lastError: null, answerError: null, calledMeanwhile: null,
    summaryNotice: null, transcriptionIssue: null, noise: { enabled: false, status: "off", reason: null }, quality: { state: "good" },
    recovering: false, audioBlocked: false, audio: { kind: "none" }, redial: null, elsewhere: null, callsAvailable: true,
    waitingCaller: null, peerBusy: false, hold: null, micNeedsTap: false, parked: null, switching: false, otherEnded: null, notice: null,
  };
  setCallView("auto");
  [S.hangup, S.setMuted, S.endElsewhere, S.endCallAndSettle, S.holdAndAnswer, S.switchCalls, S.continueHere, S.takeMicrophoneBack].forEach((f) => f.mockClear());
  (S.auth.abandonLock as ReturnType<typeof vi.fn>).mockClear();
});

describe("a call this device holds is on screen, once, with End Call", () => {
  const all = PHASES.flatMap((phase) => VIEWS.flatMap((view) => (Object.keys(PLACES) as Array<keyof typeof PLACES>)
    .flatMap((place) => [false, true].map((locked) => ({ phase, view, place, locked })))));

  it.each(all)("$phase, shown $view, on $place, locked: $locked", ({ phase, view, place, locked }) => {
    S.state.phase = phase;
    if (locked) S.auth.status = "locked";
    show(place);
    act(() => setCallView(view));
    const seen = usable();
    expect(seen).toHaveLength(1);
    expect(seen[0].querySelector("button[class*='destructive']")).not.toBeNull();
    if (locked) {
      expect(seen[0].dataset.callSurface).toBe("lock");
      expect(document.getElementById("praxis-lock-root")!.textContent).not.toMatch(/Aïcha|Ndongo/);
    }
  });

  // Everyone reads whether the call is recorded, during the whole call, on
  // whichever surface shows it (G0; owner, 29/12/2026).
  it.each(all.filter((c) => c.phase !== "dialing"))("$phase, shown $view, on $place, locked: $locked: says whether it is recorded", ({ phase, view, place, locked }) => {
    S.state.phase = phase;
    if (locked) S.auth.status = "locked";
    for (const recorded of [true, false]) {
      S.state.recordingEnabled = recorded;
      const shown = show(place);
      act(() => setCallView(view));
      const [surface] = usable();
      expect(surface.querySelector("[data-call-recorded] [role='status']")!.textContent)
        .toBe(recorded ? "This call is recorded." : "This call is not recorded.");
      shown.unmount();
    }
  });

  it("no longer holding one, nothing is left", () => {
    for (const phase of ["idle", "ended", "incoming"]) {
      S.state.phase = phase;
      const { unmount } = show("another screen");
      expect(usable()).toHaveLength(0);
      unmount();
    }
  });

  it("nobody signed in any more, or a page a stranger reads: the call ends", () => {
    show("another screen").unmount();
    expect(S.endCallAndSettle).toHaveBeenCalledTimes(1);
  });

  it("locking does not end it", () => {
    const view = show("another screen");
    S.auth.status = "locked";
    view.rerender(<ToastProvider><MemoryRouter><CommsLive /><LockLayer /></MemoryRouter></ToastProvider>);
    expect(S.hangup).not.toHaveBeenCalled();
  });
});

describe("the bar on the lock screen", () => {
  beforeEach(() => { S.auth.status = "locked"; });

  it("has the time, Mute and End Call, and they work", async () => {
    show("another screen");
    const [bar] = usable();
    expect(bar.textContent).toContain("1:15");
    await userEvent.click(screen.getByRole("button", { name: "Mute" }));
    expect(S.setMuted).toHaveBeenCalledWith(true);
    await userEvent.click(screen.getByRole("button", { name: "End Call" }));
    expect(S.hangup).toHaveBeenCalled();
  });

  it("another account asks first, ends the call, and only then leaves", async () => {
    let on = true;
    registerLiveCall({ on: () => on, end: async () => { on = false; } });
    show("another screen");
    await userEvent.click(screen.getByRole("button", { name: "Not you?" }));
    expect(await screen.findByText("A call is still on. Signing in as someone else ends it.")).toBeInTheDocument();
    expect(S.auth.abandonLock).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Keep Talking" }));
    expect(on).toBe(true);
    expect(usable()).toHaveLength(1);
    await userEvent.click(screen.getByRole("button", { name: "Not you?" }));
    await userEvent.click(await screen.findByRole("button", { name: "End Call" }));
    expect(on).toBe(false);
    expect(S.auth.abandonLock).toHaveBeenCalledTimes(1);
  });
});

describe("a call I am on that this device does not hold", () => {
  it.each(["idle", "incoming", ...PHASES, "ended"])("while this tab is %s: a line says so, with End Call", async (phase) => {
    S.state.phase = phase;
    S.state.elsewhere = { callId: "c9", peerName: "Bruno", status: "in_call" };
    show("another screen");
    const lines = document.querySelectorAll<HTMLElement>("[data-call-surface='elsewhere']");
    expect(lines).toHaveLength(1);
    const line = lines[0];
    // A row of the page, not a card over it, unless this device's own call
    // screen covers the page: it lay on the message box and on Save.
    expect(line.classList.contains("fixed")).toBe((PHASES as readonly string[]).includes(phase));
    expect(line.textContent).toContain("You are on a call with Bruno, but not on this screen");
    await userEvent.click(line.querySelector("button[class*='destructive']")!);
    expect(S.endElsewhere).toHaveBeenCalledTimes(1);
  });

  it("Continue Here is an icon with a spoken label and a tooltip, one tap", async () => {
    S.state.phase = "idle";
    S.state.elsewhere = { callId: "c9", peerName: "Bruno", status: "in_call", problem: "Microphone blocked" };
    show("another screen");
    const button = screen.getByRole("button", { name: "Continue the call with Bruno here" });
    expect(button.textContent).toBe("");
    await userEvent.hover(button);
    expect((await screen.findAllByText("Continue Here")).length).toBeGreaterThan(0);
    await userEvent.click(button);
    expect(S.continueHere).toHaveBeenCalledTimes(1);
    // Why this device could not take it up by itself.
    expect(screen.getByText("Microphone blocked")).toBeInTheDocument();
  });

  it("a call that is only ringing there has nothing to continue", () => {
    S.state.phase = "idle";
    S.state.elsewhere = { callId: "c9", peerName: "Bruno", status: "ringing" };
    show("another screen");
    expect(screen.queryByRole("button", { name: /Continue/ })).toBeNull();
  });
});

const ON_EVERY_SURFACE = [
  ["the call screen", "auto", "another screen"],
  ["the docked bar", "bar", "another screen"],
  ["the strip", "auto", "the call's conversation"],
] as const;
const on = (view: CallView, place: keyof typeof PLACES) => {
  show(place);
  act(() => setCallView(view));
  return usable()[0];
};

describe("a call that lost its connection says so", () => {
  it.each(ON_EVERY_SURFACE)("on %s", (_where, view, place) => {
    S.state.recovering = true;
    expect(on(view, place).textContent).toContain("Reconnecting…");
  });
  it("on the lock screen", () => {
    S.auth.status = "locked";
    S.state.recovering = true;
    show("another screen");
    expect(document.getElementById("praxis-lock-root")!.textContent).toContain("Reconnecting…");
  });
});

describe("a call on hold", () => {
  const since = () => Date.now() - 65_000;

  it.each(ON_EVERY_SURFACE)("they are away: who, how long, and End Call: on %s", (_where, view, place) => {
    S.state.hold = { me: false, them: true, since: since() };
    S.state.recovering = true;
    const surface = on(view, place);
    expect(surface.textContent).toContain("Aïcha Ndongo is busy");
    expect(screen.getByRole("timer", { name: "Time on hold" }).textContent).toBe("1:05");
    expect(surface.querySelector("button[class*='destructive']")).not.toBeNull();
    // A hold is not a lost connection, and has no quality to show.
    expect(surface.textContent).not.toMatch(/Reconnecting|connection/);
  });

  it.each(ON_EVERY_SURFACE)("this device lost its microphone: said, with a button only when a tap is needed: on %s", async (_where, view, place) => {
    S.state.hold = { me: true, them: false, since: since() };
    const { unmount } = (() => { const v = show(place); act(() => setCallView(view)); return v; })();
    expect(usable()[0].textContent).toContain("On hold: this device has stopped the microphone");
    expect(screen.queryByRole("button", { name: "Turn the Microphone On" })).toBeNull();
    unmount();
    S.state.micNeedsTap = true;
    on(view, place);
    await userEvent.click(screen.getByRole("button", { name: "Turn the Microphone On" }));
    expect(S.takeMicrophoneBack).toHaveBeenCalledTimes(1);
  });

  it("on the lock screen: the hold and its time, and no name", () => {
    S.auth.status = "locked";
    S.state.hold = { me: false, them: true, since: since() };
    S.state.parked = { callId: "c2", groupId: "g2", name: "Bruno" };
    show("another screen");
    const lock = document.getElementById("praxis-lock-root")!.textContent;
    expect(lock).toContain("On hold1:05");
    expect(lock).not.toMatch(/Aïcha|Bruno/);
  });
});

describe("two calls", () => {
  it.each(ON_EVERY_SURFACE)("somebody waits: their name, with Hold and Answer: on %s", async (_where, view, place) => {
    S.state.waitingCaller = { callId: "c2", groupId: "g2", name: "Bruno", recorded: true };
    expect(on(view, place).textContent).toContain("Bruno is calling");
    await userEvent.click(screen.getByRole("button", { name: "Hold and Answer" }));
    expect(S.holdAndAnswer).toHaveBeenCalledTimes(1);
  });

  it.each(ON_EVERY_SURFACE)("whether the call of the one who waits is recorded, apart from the words about mine: on %s", (_where, view, place) => {
    S.state.recordingEnabled = true;
    S.state.waitingCaller = { callId: "c2", groupId: "g2", name: "Bruno", recorded: false };
    const { textContent } = on(view, place);
    expect(textContent).toContain("Their call is not recorded.");
    expect(textContent).toContain("This call is recorded.");
  });

  it.each(ON_EVERY_SURFACE)("one is on hold: the switch is an icon with a spoken label: on %s", async (_where, view, place) => {
    S.state.parked = { callId: "c2", groupId: "g2", name: "Bruno" };
    expect(on(view, place).textContent).toContain("Bruno is on hold");
    await userEvent.click(screen.getByRole("button", { name: "Switch to Bruno" }));
    expect(S.switchCalls).toHaveBeenCalledTimes(1);
  });

  it.each(ON_EVERY_SURFACE)("the one who waits reads it: on %s", (_where, view, place) => {
    S.state.phase = "outgoing";
    S.state.peerBusy = true;
    expect(on(view, place).textContent).toMatch(/On another call/);
  });

  it("the end of the other one is said with its name, and so is what did not work", async () => {
    S.state.otherEnded = { call: { call_id: "c2" }, reason: "hold_timeout", name: "Bruno" };
    S.state.notice = "This call cannot go on hold";
    show("another screen");
    expect(await screen.findByText("Your call with Bruno ended after 5 minutes on hold")).toBeInTheDocument();
    expect(await screen.findByText("This call cannot go on hold")).toBeInTheDocument();
    expect(S.state).toMatchObject({ otherEnded: null, notice: null });
  });
});

describe("what is said quietly on the call", () => {
  it.each([
    ["the call screen", "auto", "another screen"],
    ["the docked bar", "bar", "another screen"],
    ["the strip", "auto", "the call's conversation"],
  ] as const)("somebody called meanwhile: on %s", (_where, view, place) => {
    S.state.calledMeanwhile = { callId: "c2", groupId: "g2", name: "Bruno" };
    show(place);
    act(() => setCallView(view));
    expect(usable()[0].textContent).toContain("Bruno called");
  });

  it("never on the lock screen, where it would be a name", () => {
    S.auth.status = "locked";
    S.state.calledMeanwhile = { callId: "c2", groupId: "g2", name: "Bruno" };
    show("another screen");
    expect(document.getElementById("praxis-lock-root")!.textContent).not.toContain("Bruno");
  });

  it.each(["another screen", "the call's conversation"] as const)("why Answer did not take, on the ring: %s", (place) => {
    S.state.phase = "incoming";
    S.state.answerError = "Microphone blocked. Allow it for this site to make and take calls";
    show(place);
    expect(screen.getAllByText(/Microphone blocked/)).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Answer" })).toBeEnabled();
  });
});
