/**
 * Owner decision O3: after a call, the caller's summary draft is pinned above
 * the composer of that conversation. Collapsed it says which call is waiting;
 * "Review & send" opens the full editor (the summary, key points, follow-ups,
 * EN/FR, send, discard). `?summary=` (the notification's link) opens it
 * expanded. Nothing is pinned when nothing is waiting.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { screen, fireEvent, waitFor } from "@testing-library/react";
import { axe } from "jest-axe";
import { renderScreen, apiClientMock, authContextMock, fixtures } from "@/test/screen-harness";
import type { PendingCallSummary } from "@/lib/smartcomm-api";

vi.mock("@/lib/api-client", async () => apiClientMock());
vi.mock("@/app/auth/auth-context", async () => authContextMock());

import { PinnedCallSummary } from "./pinned-call-summary";

const draft = (over: Partial<PendingCallSummary> = {}): PendingCallSummary => ({
  call_id: "c1",
  drafted_at: "2026-09-24T13:06:00.000Z",
  started_at: "2026-09-24T13:00:00.000Z",
  ended_at: "2026-09-24T13:10:12.000Z",
  duration_seconds: 612,
  provenance: "groq",
  transcription_state: "CERTIFIED",
  ...over,
});

const summaryView = {
  call_id: "c1",
  group_id: "g1",
  gaps: [{ side: "callee", from_s: 240, to_s: 360, parts: [3] }],
  transcription_state: "TRANSCRIPTION_FAILED",
  transcription_reason: null,
  recording_enabled: true,
  is_caller: true,
  summary: {
    summary_id: "s1",
    summary_text: "You agreed the Friday delivery.",
    key_points: [{ text: "Livraison vendredi", raised_by: "callee" }],
    follow_ups: [{ text: "Send the note", owner: "caller", due: null }],
    language: "en",
    provenance: "groq",
    draft_status: "PENDING_REVIEW",
    sent_message_id: null,
    update_available: false,
    update_message_id: null,
    regenerate_count: 0,
  },
};

beforeEach(() => localStorage.setItem("praxis.user", JSON.stringify({ user_id: "u1" })));
afterEach(() => localStorage.removeItem("praxis.user"));

describe("the draft pinned above the composer (O3)", () => {
  it("collapsed: which call, when, how long, and a Review & send that opens it", async () => {
    const onOpenChange = vi.fn();
    const { container } = renderScreen(
      <PinnedCallSummary drafts={[draft()]} openCallId={null} onOpenChange={onOpenChange} onChanged={() => {}} />,
    );
    const region = screen.getByRole("region", { name: "Call Summary: Review & Send" });
    expect(region.textContent).toMatch(/24 Sept? 2026/);
    expect(region.textContent).toContain("10 min 12 s");
    const open = screen.getByRole("button", { name: "Review & Send" });
    expect(open.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(open);
    expect(onOpenChange).toHaveBeenCalledWith("c1");
    expect(screen.queryByRole("button", { name: /Send to Conversation/ })).toBeNull();
    expect(await axe(container)).toHaveNoViolations();
  });

  it("expanded (the notification's ?summary=): the full editor, the missing minutes, and a way to the record", async () => {
    const { container } = renderScreen(
      <PinnedCallSummary drafts={[draft()]} openCallId="c1" onOpenChange={() => {}} onChanged={() => {}} />,
      { routes: { "/smartcomm/calls/c1/summary": summaryView } },
    );
    expect(await screen.findByDisplayValue("You agreed the Friday delivery.")).toBeTruthy();
    expect(screen.getByRole("textbox", { name: "Key point 1" })).toBeTruthy();
    expect(screen.getByRole("textbox", { name: "Follow-up 1" })).toBeTruthy();
    expect(screen.getByRole("radiogroup", { name: "Summary Language" })).toBeTruthy();
    expect(screen.getByText(/Not transcribed: 04:00 to 06:00 on their side/)).toBeTruthy();
    expect(screen.getByRole("button", { name: /Send to Conversation/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /^Discard$/ })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Open the Call Record" }).getAttribute("href")).toBe("/comms/calls/c1");
    expect(screen.getByRole("button", { name: "Hide" }).getAttribute("aria-expanded")).toBe("true");
    expect(await axe(container)).toHaveNoViolations();
  });

  it("several drafts: the newest is pinned, and the rest are counted with a link to the Calls list", () => {
    renderScreen(
      <PinnedCallSummary drafts={[draft(), draft({ call_id: "c0" }), draft({ call_id: "c-1" })]} openCallId={null} onOpenChange={() => {}} onChanged={() => {}} />,
    );
    expect(screen.getByText(/2 more waiting/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "All Calls" }).getAttribute("href")).toBe("/comms/calls");
  });

  it("PPL-12: Later puts the card away in one click, and says where the summary waits", async () => {
    const onChanged = vi.fn();
    const asked: string[] = [];
    renderScreen(
      <PinnedCallSummary drafts={[draft()]} openCallId={null} onOpenChange={() => {}} onChanged={onChanged} />,
      { routes: { "/smartcomm/calls/c1/summary/later": (p: string) => (asked.push(p), { call_id: "c1", put_away_at: "2026-09-24T14:00:00.000Z" }) } },
    );
    fireEvent.click(screen.getByRole("button", { name: "Later" }));
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    expect(asked).toHaveLength(1);
    expect(await screen.findByText("Put away. The summary is waiting for you in Calls.")).toBeInTheDocument();
  });

  it("PPL-12: a card put away stays away, and comes back when its caller opens it from Calls", () => {
    const away = draft({ put_away_at: "2026-09-24T14:00:00.000Z" });
    const { container, unmount } = renderScreen(
      <PinnedCallSummary drafts={[away]} openCallId={null} onOpenChange={() => {}} onChanged={() => {}} />,
    );
    expect(container.querySelector("section")).toBeNull();
    unmount();
    renderScreen(
      <PinnedCallSummary drafts={[away]} openCallId="c1" onOpenChange={() => {}} onChanged={() => {}} />,
      { routes: { "/smartcomm/calls/c1/summary": summaryView } },
    );
    expect(screen.getByRole("region", { name: "Call Summary: Review & Send" })).toBeInTheDocument();
  });

  it("PPL-12: Discard is on the card itself, and asks first", async () => {
    const onChanged = vi.fn();
    const asked: string[] = [];
    renderScreen(
      <PinnedCallSummary drafts={[draft()]} openCallId={null} onOpenChange={() => {}} onChanged={onChanged} />,
      { routes: { "/smartcomm/calls/c1/summary/discard": (p: string) => (asked.push(p), { call_id: "c1", draft_status: "DISCARDED" }) } },
    );
    fireEvent.click(screen.getByRole("button", { name: "Discard" }));
    expect(await screen.findByText("Discard this summary?")).toBeInTheDocument();
    expect(asked).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: "Discard Summary" }));
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    expect(asked).toHaveLength(1);
  });

  it("nothing waiting, nothing pinned", () => {
    const { container } = renderScreen(
      <PinnedCallSummary drafts={[]} openCallId="c1" onOpenChange={() => {}} onChanged={() => {}} />,
    );
    expect(container.querySelector("section")).toBeNull();
  });

  it("C8: switching to French queues the rewrite and shows it when the job has written it", async () => {
    const routes: Record<string, unknown> = {
      "/smartcomm/calls/c1/summary/regenerate": { call_id: "c1", language: "fr", queued: true },
      "/smartcomm/calls/c1/summary": summaryView,
    };
    renderScreen(
      <PinnedCallSummary drafts={[draft()]} openCallId="c1" onOpenChange={() => {}} onChanged={() => {}} />,
      { routes: routes as never },
    );
    expect(await screen.findByDisplayValue("You agreed the Friday delivery.")).toBeTruthy();
    fireEvent.click(screen.getByRole("radio", { name: "French" }));
    expect(await screen.findByText("Rewriting…")).toBeTruthy();
    // The job has not run yet: the English draft stays, still rewriting.
    await new Promise((r) => setTimeout(r, 2300));
    expect(screen.getByText("Rewriting…")).toBeTruthy();
    // The job writes the French draft; the next poll shows it.
    fixtures.current.routes!["/smartcomm/calls/c1/summary"] = {
      ...summaryView,
      summary: { ...summaryView.summary, language: "fr", summary_text: "Vous avez convenu de la livraison." },
    } as never;
    expect(await screen.findByDisplayValue("Vous avez convenu de la livraison.", {}, { timeout: 4000 })).toBeTruthy();
    await waitFor(() => expect(screen.queryByText("Rewriting…")).toBeNull());
  }, 10_000);
});
