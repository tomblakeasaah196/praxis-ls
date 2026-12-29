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
}));

vi.mock("./call-session", () => ({
  useCall: () => S.state,
  answer: async () => {}, decline: async () => {}, hangup: () => S.hangup(), setMuted: (m: boolean) => S.setMuted(m),
  endElsewhere: () => S.endElsewhere(), endCallAndSettle: () => S.endCallAndSettle(),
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
  disconnectCommsSocket: () => {},
}));
vi.mock("./call-ring-prompt", () => ({ CallRingPrompt: () => null }));
vi.mock("../drawer/comms-drawer", () => ({ CommsDrawer: () => null }));

import { ThreadCallStrip } from "./thread-call-strip";
import { CallElsewhereLine } from "./call-elsewhere-line";
import { CommsLive } from "../comms-live";
import { LockLayer } from "@/features/auth/lock-screen";
import { ToastProvider } from "@/components/ui/toast";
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
const usable = () => [...document.querySelectorAll<HTMLElement>(SURFACES)].filter((el) => !el.closest(".praxis-locked"));

const show = (place: keyof typeof PLACES) => render(
  <ToastProvider>
    <MemoryRouter initialEntries={[PLACES[place].path]}>
      {/* The shell's own row (app-shell.tsx). */}
      <CallElsewhereLine />
      {PLACES[place].strips.map((g) => <ThreadCallStrip key={g} groupId={g} />)}
      <CommsLive />
      <LockLayer />
    </MemoryRouter>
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
  };
  setCallView("auto");
  [S.hangup, S.setMuted, S.endElsewhere, S.endCallAndSettle].forEach((f) => f.mockClear());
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
    await userEvent.click(line.querySelector("button")!);
    expect(S.endElsewhere).toHaveBeenCalledTimes(1);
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
