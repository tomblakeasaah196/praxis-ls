/**
 * The call inside its own conversation (calls audit PR-6; O4): the ring banner
 * replaces the card there, so there is one Answer button, and it becomes the
 * live strip once answered. CommsLive then shows no card and no bar for it.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";

const S = vi.hoisted(() => ({
  state: {
    phase: "incoming", call: { call_id: "c1", group_id: "g1", caller_id: "them", callee_id: "me" },
    peerName: "Aïcha", ringSecondsLeft: 50, elapsedS: 0, muted: false, warning: false,
    recordingEnabled: true, recordingLost: 0, endedReason: null, lastError: null, summaryNotice: null,
    noise: { enabled: false, status: "off", reason: null }, quality: { state: "good" }, recovering: false,
    audioBlocked: false, redial: null, elsewhere: null, callsAvailable: true,
  } as Record<string, unknown>,
  caps: { calls: true, can_dial: true, recording: true, settings_admin: false } as Record<string, unknown>,
  card: { user_id: "them", full_name: "Aïcha", avatar_ref: "/media/a.webp", last_seen_at: null } as Record<string, unknown>,
  answer: vi.fn(async (..._o: unknown[]) => {}), chooseRecording: vi.fn(async (_on: boolean) => {}), decline: vi.fn(async () => {}), hangup: vi.fn(async () => {}), setMuted: vi.fn(),
}));

vi.mock("./call-session", () => ({
  useCall: () => S.state, callNow: () => S.state, onCallChange: () => () => {},
  answer: (...o: unknown[]) => S.answer(...o),
  chooseRecording: (on: boolean) => S.chooseRecording(on),
  decline: () => S.decline(),
  hangup: () => S.hangup(),
  setMuted: (m: boolean) => S.setMuted(m),
  wireCallSocket: () => {},
  myUserId: () => "me",
  clearSummaryNotice: () => {},
  initCallDeepLink: () => {},
  redial: async () => {},
  dismissRedial: () => {},
  resumeAudio: async () => {},
  endElsewhere: async () => {},
  endCallAndSettle: async () => {},
  setNoise: async () => {},
  readCallVoice: async () => ({ me: 0, peer: 0 }),
}));
vi.mock("@/lib/smartcomm-api", async (orig) => ({
  ...(await orig<typeof import("@/lib/smartcomm-api")>()),
  fetchCallCapabilities: async () => S.caps,
  fetchPersonCard: async () => S.card,
}));
vi.mock("@/app/auth/auth-context", () => ({ useAuth: () => ({ status: "authed", user: { id: "me" } }) }));
vi.mock("@/lib/comms-socket", () => ({
  getCommsSocket: () => ({ connected: true, on: vi.fn(), off: vi.fn(), emit: vi.fn() }),
  disconnectCommsSocket: () => {}, onCommsSocketClosed: () => {},
}));
vi.mock("./call-ring-prompt", () => ({ CallRingPrompt: () => null }));

import { ThreadCallStrip } from "./thread-call-strip";
import { CommsLive } from "../comms-live";
import { ToastProvider } from "@/components/ui/toast";
import { TooltipProvider } from "@/components/ui/tooltip";
import { setCallView } from "./call-view";
import { resetCallCapabilities } from "./call-capabilities";

beforeEach(() => {
  S.state.phase = "incoming";
  S.answer.mockClear();
  S.chooseRecording.mockClear();
  Object.assign(S.state, { recordingEnabled: true, recordingChoice: false, recordingStarted: false, recordingBusy: false, recordingProblem: null });
  setCallView("auto");
  resetCallCapabilities();
  delete S.caps.call_screen;
});

describe("the thread strip", () => {
  it("rings in its own conversation and says whether the call is recorded, with one way to answer (G0)", async () => {
    const view = render(<ThreadCallStrip groupId="g1" />);
    expect(screen.getByText(/is calling/)).toBeInTheDocument();
    expect(screen.getByText("This call is recorded.")).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: /answer/i })).toHaveLength(1);
    await userEvent.click(screen.getByRole("button", { name: "Answer" }));
    expect(S.answer).toHaveBeenCalledWith();
    S.state.recordingEnabled = false;
    view.rerender(<ThreadCallStrip groupId="g1" />);
    expect(screen.getByText("This call is not recorded.")).toBeInTheDocument();
  });

  // A caller who dials from the open conversation has only this strip.
  it("the caller has the tick while it rings, and the button during the call", async () => {
    Object.assign(S.state, { phase: "outgoing", recordingChoice: true });
    const view = render(<ThreadCallStrip groupId="g1" />);
    const tick = screen.getByRole("checkbox", { name: "Record This Call" });
    expect(tick).toBeChecked();
    await userEvent.click(tick);
    expect(S.chooseRecording).toHaveBeenLastCalledWith(false);
    Object.assign(S.state, { phase: "in_call", recordingEnabled: false });
    view.rerender(<ThreadCallStrip groupId="g1" />);
    expect(screen.getByText("This call is not recorded.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Record This Call" }));
    expect(S.chooseRecording).toHaveBeenLastCalledWith(true);
    S.state.recordingEnabled = true;
    view.rerender(<ThreadCallStrip groupId="g1" />);
    expect(screen.queryByRole("button", { name: "Record This Call" })).toBeNull();
  });

  it("shows nothing in another conversation", () => {
    const { container } = render(<ThreadCallStrip groupId="other" />);
    expect(container).toBeEmptyDOMElement();
  });

  it("becomes the live strip once answered", async () => {
    S.state.phase = "in_call";
    S.state.elapsedS = 75;
    render(<ThreadCallStrip groupId="g1" />);
    expect(screen.getByText("1:15")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "End Call" }));
    expect(S.hangup).toHaveBeenCalled();
  });

  it("says when the other side's microphone is muted, in a live region under the row", () => {
    S.state.phase = "in_call";
    S.state.peerMuted = false;
    const view = render(<ThreadCallStrip groupId="g1" />);
    const region = view.container.querySelector("[data-call-peer-muted]") as HTMLElement;
    expect(region.getAttribute("aria-live")).toBe("polite");
    expect(region).toBeEmptyDOMElement();

    S.state.peerMuted = true;
    view.rerender(<ThreadCallStrip groupId="g1" />);
    expect(view.container.querySelector("[data-call-peer-muted]")).toBe(region);
    expect(screen.getByText("Their microphone is muted")).toBeInTheDocument();
    // In the strip's flow, not floated over the thread.
    expect(view.container.innerHTML).not.toMatch(/absolute/);

    // Not while the call is still connecting, whatever a stale flag says.
    S.state.phase = "connecting";
    view.rerender(<ThreadCallStrip groupId="g1" />);
    expect(screen.queryByText("Their microphone is muted")).not.toBeInTheDocument();
    S.state.peerMuted = false;
  });
});

const live = (path: string) => render(
  <ToastProvider><TooltipProvider><MemoryRouter initialEntries={[path]}><CommsLive /></MemoryRouter></TooltipProvider></ToastProvider>,
);

describe("CommsLive places the call once (O4)", () => {
  it("a ring shows the card on any other screen", () => {
    live("/billing/invoices");
    expect(document.querySelector("[data-call-surface='ring']")).not.toBeNull();
  });

  it("the company's design is the one that rings: Route until an administrator chooses", async () => {
    live("/billing/invoices");
    await waitFor(() => expect(document.querySelector("[data-call-design]")!.getAttribute("data-call-design")).toBe("route"));
    cleanup();
    resetCallCapabilities();
    S.caps.call_screen = "portrait";
    live("/billing/invoices");
    await waitFor(() => expect(document.querySelector("[data-call-design]")!.getAttribute("data-call-design")).toBe("portrait"));
  });

  it("shows the caller's photo once their card answers", async () => {
    live("/billing/invoices");
    await waitFor(() => expect(document.querySelector("[data-call-surface='ring'] img")!.getAttribute("src")).toContain("/media/a.webp"));
  });

  it("in the caller's conversation the card steps aside for the thread banner", () => {
    render(
      <ToastProvider>
        <MemoryRouter initialEntries={["/comms?channel=g1"]}>
          <ThreadCallStrip groupId="g1" />
          <CommsLive />
        </MemoryRouter>
      </ToastProvider>,
    );
    expect(document.querySelector("[data-call-surface='thread-ring']")).not.toBeNull();
    expect(document.querySelector("[data-call-surface='ring']")).toBeNull();
  });

  it("an active call opens full, minimises to one button, and expands again from its bar", async () => {
    S.state.phase = "in_call";
    live("/wms");
    expect(document.querySelector("[data-call-surface='screen']")).not.toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Minimise Call" }));
    expect(document.querySelector("[data-call-surface='screen']")).toBeNull();
    expect(document.querySelector("[data-call-surface='bar']")).not.toBeNull();
    // One round button first; its bar has the way back to the call's screen.
    await userEvent.click(screen.getByRole("button", { name: /Show the Call Controls/ }));
    await userEvent.click(screen.getAllByRole("button", { name: "Open the Call" })[0]);
    expect(document.querySelector("[data-call-surface='screen']")).not.toBeNull();
  });

  it("in the call's conversation a live call is the strip alone; Open the call shows the screen and the strip steps aside", async () => {
    S.state.phase = "in_call";
    render(
      <ToastProvider>
        <MemoryRouter initialEntries={["/comms?channel=g1"]}>
          <ThreadCallStrip groupId="g1" />
          <CommsLive />
        </MemoryRouter>
      </ToastProvider>,
    );
    expect(document.querySelector("[data-call-surface='thread-live']")).not.toBeNull();
    expect(document.querySelector("[data-call-surface='screen']")).toBeNull();
    expect(document.querySelector("[data-call-surface='bar']")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Open the Call" }));
    expect(document.querySelector("[data-call-surface='screen']")).not.toBeNull();
    expect(document.querySelector("[data-call-surface='thread-live']")).toBeNull();
    expect(screen.getAllByRole("button", { name: "End Call" })).toHaveLength(1);
    // Minimised again: back to the strip, and no docked bar in the thread.
    await userEvent.click(screen.getByRole("button", { name: "Minimise Call" }));
    expect(document.querySelector("[data-call-surface='thread-live']")).not.toBeNull();
    expect(document.querySelector("[data-call-surface='bar']")).toBeNull();
  });
});
