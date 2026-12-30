/**
 * Comms → Calls and a call's own page (calls audit A6, E14): the summary a
 * notification points at can be opened, a draft the sweep made is findable by
 * its badge, a call with no recording says so, and the destructive action asks
 * first. Rendered through the shared screen harness with fixture API answers.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { screen, waitFor, fireEvent } from "@testing-library/react";
import { axe } from "jest-axe";
import { renderScreen, apiClientMock, authContextMock, apiError } from "@/test/screen-harness";
import { ShellContext } from "@/app/layout/shell-context";
import { EMPTY_SHELL_PREFS } from "@/lib/preferences";

vi.mock("@/lib/api-client", async () => apiClientMock());
vi.mock("@/app/auth/auth-context", async () => authContextMock());

const W = vi.hoisted(() => ({ dial: vi.fn(async () => {}) }));
vi.mock("./call-session", async (orig) => ({ ...(await orig<typeof import("./call-session")>()), dial: W.dial }));

import { resetCallCapabilities } from "./call-capabilities";
import { CallsListPage } from "./calls-list";
import { CallRecordPage, CallRecordModal } from "./call-record";

const ME = "11111111-1111-1111-1111-111111111111";
const THEM = "22222222-2222-2222-2222-222222222222";

const row = (over: Record<string, unknown>) => ({
  call_id: "c1", group_id: "g1", caller_id: ME, callee_id: THEM,
  caller_name: "Awa Diallo", callee_name: "Bruno Kamga",
  status: "ENDED", end_reason: "hangup",
  started_at: "2026-09-24T13:00:00.000Z", ended_at: "2026-09-24T13:05:12.000Z",
  duration_seconds: 312, transcription_state: "CERTIFIED",
  draft_status: null, notified_at: null, summary_update_available: false,
  ...over,
});

const summaryView = (over: Record<string, unknown> = {}) => ({
  call_id: "c1",
  transcription_state: "CERTIFIED",
  transcription_reason: null,
  recording_enabled: true,
  is_caller: true,
  summary: {
    summary_id: "s1",
    summary_text: "You confirmed the delivery for Friday.",
    key_points: [{ text: "Livraison confirmée", raised_by: "callee" }],
    follow_ups: [{ text: "Send the delivery note", owner: "caller", due: "2026-09-30" }],
    language: "en",
    provenance: "gemini",
    draft_status: "PENDING_REVIEW",
    sent_message_id: null,
    update_available: false,
    update_message_id: null,
    regenerate_count: 0,
    ...over,
  },
});

beforeEach(() => {
  localStorage.setItem("praxis.user", JSON.stringify({ user_id: ME }));
  resetCallCapabilities();
  W.dial.mockClear();
});
afterEach(() => {
  localStorage.removeItem("praxis.user");
});

describe("the Calls list", () => {
  it("lists calls with who, a day-first time, the duration, and what is waiting", async () => {
    const { container } = renderScreen(<CallsListPage />, {
      routes: {
        "/smartcomm/calls": [
          row({ call_id: "c1", draft_status: "PENDING_REVIEW" }),
          row({ call_id: "c2", caller_id: THEM, callee_id: ME, status: "NO_ANSWER", end_reason: "no_answer", duration_seconds: 0, transcription_state: "NO_RECORDING" }),
          row({ call_id: "c3", transcription_state: "TRANSCRIPTION_FAILED" }),
        ],
      },
    });
    // Each row can render in more than one layout, hence getAll.
    expect((await screen.findAllByText("Summary to Review")).length).toBeGreaterThan(0);
    expect(screen.getAllByText("Bruno Kamga").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Awa Diallo").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Not Recorded").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Transcript Failed").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Missed").length).toBeGreaterThan(0);
    expect(screen.getAllByText("5 min 12 s").length).toBeGreaterThan(0);
    // Day first ("24 Sep 2026", or "24 Sept 2026" on newer ICU), never "Sep 24".
    expect(screen.getAllByText(/^24 Sept? 2026/).length).toBeGreaterThan(0);
    expect(await axe(container)).toHaveNoViolations();
  });

  it("offers Call Back on a missed and on a lost call, as an icon that says whom it calls", async () => {
    const { container } = renderScreen(<CallsListPage />, {
      routes: {
        "/smartcomm/calls/capabilities": { calls: true, can_dial: true, recording: true, settings_admin: false },
        "/smartcomm/calls": [
          row({ call_id: "c1" }),
          row({ call_id: "c2", caller_id: THEM, callee_id: ME, status: "BUSY", end_reason: "busy", duration_seconds: null }),
          row({ call_id: "c3", status: "FAILED", end_reason: "ice_failed", connected_at: "2026-09-24T13:00:10.000Z" }),
        ],
      },
    });
    expect((await screen.findAllByText("Connection lost")).length).toBeGreaterThan(0);
    // Missed: called by Awa. Lost: my own call to Bruno. The first call ended well.
    expect((await screen.findAllByRole("button", { name: "Call Awa Diallo back" })).length).toBeGreaterThan(0);
    const lost = screen.getAllByRole("button", { name: "Call Bruno Kamga back" });
    expect(lost.length).toBeGreaterThan(0);
    expect(await axe(container)).toHaveNoViolations();
    fireEvent.click(lost[0]);
    expect(W.dial).toHaveBeenCalledWith("g1", "Bruno Kamga", null);
  });

  it("offers no Call Back to a person who may not start a call", async () => {
    renderScreen(<CallsListPage />, {
      routes: {
        "/smartcomm/calls/capabilities": { calls: true, can_dial: false, recording: true, settings_admin: false },
        "/smartcomm/calls": [row({ call_id: "c2", caller_id: THEM, callee_id: ME, status: "NO_ANSWER", end_reason: "no_answer" })],
      },
    });
    expect((await screen.findAllByText("Missed")).length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: /back$/ })).toBeNull();
  });

  it("says what to do when there are no calls", async () => {
    renderScreen(<CallsListPage />, { routes: { "/smartcomm/calls": [] } });
    expect(await screen.findByText("No calls yet")).toBeTruthy();
  });
});

describe("a call's page", () => {
  const at = { path: "/comms/calls/c1", pattern: "/comms/calls/:callId" };

  it("opens the caller's draft inline, labelled with where its words came from", async () => {
    const { container } = renderScreen(<CallRecordPage />, {
      ...at,
      routes: {
        "/smartcomm/calls/c1/summary": summaryView(),
        "/smartcomm/calls/c1": row({ recording_enabled: true }),
      },
    });
    expect(await screen.findByRole("heading", { name: "Call with Bruno Kamga" })).toBeTruthy();
    expect(await screen.findByDisplayValue("You confirmed the delivery for Friday.")).toBeTruthy();
    expect(screen.getByText("Transcribed from the call recording")).toBeTruthy();
    // Day-first, not the ISO the API sends, and editable (O3).
    expect(screen.getByDisplayValue("30/09/2026")).toBeTruthy();
    expect(screen.getByRole("textbox", { name: "Key point 1" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Remove follow-up 1" })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Send to Conversation/ })).toBeTruthy();
    expect(await axe(container)).toHaveNoViolations();
  });

  it("asks before discarding, and discards nothing when the answer is no", async () => {
    renderScreen(<CallRecordPage />, {
      ...at,
      routes: {
        "/smartcomm/calls/c1/summary/discard": { call_id: "c1", draft_status: "DISCARDED" },
        "/smartcomm/calls/c1/summary": summaryView(),
        "/smartcomm/calls/c1": row({ recording_enabled: true }),
      },
    });
    fireEvent.click(await screen.findByRole("button", { name: /^Discard$/ }));
    expect(await screen.findByText("Discard this summary?")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Keep It" }));
    await waitFor(() => expect(screen.queryByText("Discard this summary?")).toBeNull());
    expect(screen.getByDisplayValue("You confirmed the delivery for Friday.")).toBeTruthy();
  });

  it("the callee reads that the caller sends it, and gets no editor", async () => {
    renderScreen(<CallRecordPage />, {
      ...at,
      routes: {
        "/smartcomm/calls/c1/summary": summaryView(),
        "/smartcomm/calls/c1": row({ caller_id: THEM, callee_id: ME, recording_enabled: true }),
      },
    });
    expect(await screen.findByRole("heading", { name: "Call with Awa Diallo" })).toBeTruthy();
    expect(screen.getByText(/The caller reviews and sends the summary/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Send to Conversation/ })).toBeNull();
  });

  it("an old call now marked NO_RECORDING still opens the draft it has", async () => {
    renderScreen(<CallRecordPage />, {
      ...at,
      routes: {
        "/smartcomm/calls/c1/summary": summaryView({ provenance: "browser-live" }),
        "/smartcomm/calls/c1": row({ transcription_state: "NO_RECORDING", draft_status: "PENDING_REVIEW", recording_enabled: true }),
      },
    });
    expect(await screen.findByDisplayValue("You confirmed the delivery for Friday.")).toBeTruthy();
    expect(screen.getByText("Generated from the in-call browser capture (unverified)")).toBeTruthy();
    expect(screen.queryByText("This call was not recorded, so there is no summary.")).toBeNull();
  });

  it("a failed call with no draft says so, and no longer promises a daily retry (O1)", async () => {
    renderScreen(<CallRecordPage />, {
      ...at,
      routes: { "/smartcomm/calls/c1": row({ transcription_state: "TRANSCRIPTION_FAILED", draft_status: null, recording_enabled: true }) },
    });
    expect(await screen.findByText("The transcript could not be produced, so there is no summary.")).toBeTruthy();
    expect(screen.queryByText(/retried once a day/)).toBeNull();
    expect(screen.queryByText("Transcribing the call…")).toBeNull();
  });

  it("links back to the conversation, with the caller's pending draft opened there (O3)", async () => {
    renderScreen(<CallRecordPage />, {
      ...at,
      routes: {
        "/smartcomm/calls/c1/summary": summaryView(),
        "/smartcomm/calls/c1": row({ recording_enabled: true, draft_status: "PENDING_REVIEW" }),
      },
    });
    const link = await screen.findByRole("link", { name: "Open the Conversation" });
    expect(link.getAttribute("href")).toBe("/comms?channel=g1&summary=c1");
  });

  it("names the minutes with no transcript, and offers an administrator the re-run of a failed part", async () => {
    renderScreen(<CallRecordPage />, {
      ...at,
      routes: {
        "/smartcomm/calls/c1/transcript": {
          call_id: "c1", state: "TRANSCRIPTION_FAILED", reason: null, certified: true, provenance: "groq",
          text: "Caller:\n[en] hello", parts: [],
          sides: [
            { side: "caller", label: "Caller", name: "Awa Diallo", provider: "groq", certified: true, text: "[en] hello",
              parts: [{ part_index: 1, text: "hello", language: "en", provider: "groq", certified: true }] },
            { side: "callee", label: "Callee", name: null, provider: null, certified: false, text: null, parts: [] },
          ],
          recording: [
            { side: "caller", part_index: 1, status: "OK", duration_seconds: 120, provider: "groq", purged: false },
            { side: "caller", part_index: 2, status: "FAILED", duration_seconds: 120, provider: null, purged: false },
          ],
          gaps: [{ side: "caller", from_s: 120, to_s: 240, parts: [2] }],
        },
        "/smartcomm/calls/c1/summary": summaryView({ transcription_state: "TRANSCRIPTION_FAILED" }),
        "/smartcomm/calls/c1": row({ recording_enabled: true, transcription_state: "TRANSCRIPTION_FAILED", draft_status: "PENDING_REVIEW" }),
      },
    });
    fireEvent.click(await screen.findByRole("button", { name: "Show Transcript" }));
    expect(await screen.findByText("Some minutes of this call could not be transcribed:")).toBeTruthy();
    expect(screen.getByText(/Caller · 02:00–04:00/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Re-run Part 2" })).toBeTruthy();
  });

  it("a call with no recording says so, and offers no transcript", async () => {
    renderScreen(<CallRecordPage />, {
      ...at,
      routes: { "/smartcomm/calls/c1": row({ transcription_state: "NO_RECORDING", recording_enabled: true }) },
    });
    expect(await screen.findByText("This call was not recorded, so there is no summary.")).toBeTruthy();
    expect(screen.getAllByText("Not Recorded").length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: "Show Transcript" })).toBeNull();
  });

  it("a call answered without recording says that, not just 'not recorded' (PR-6, F7)", async () => {
    renderScreen(<CallRecordPage />, {
      ...at,
      routes: {
        "/smartcomm/calls/c1": row({
          transcription_state: "NO_RECORDING", recording_enabled: false, recording_declined_at: "2026-09-25T08:00:00Z",
        }),
      },
    });
    expect(await screen.findByText("This call was answered without recording, so there is no summary.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Show Transcript" })).toBeNull();
  });
  it("a call nobody answered says so once, with no transcript and nothing transcribing (C1)", async () => {
    renderScreen(<CallRecordPage />, {
      ...at,
      routes: {
        // Were the editor drawn, this empty view would read "Transcribing the call…".
        "/smartcomm/calls/c1/summary": { ...summaryView(), summary: null, transcription_state: "PENDING" },
        "/smartcomm/calls/c1": row({
          status: "NO_ANSWER", end_reason: "no_answer", connected_at: null, duration_seconds: 0,
          transcription_state: null, recording_enabled: true,
        }),
      },
    });
    expect(await screen.findByText("Nobody answered, so nothing was recorded.")).toBeTruthy();
    expect(screen.queryByText("Transcribing the call…")).toBeNull();
    expect(screen.queryByText("Transcript")).toBeNull();
    expect(screen.queryByRole("button", { name: "Show Transcript" })).toBeNull();
  });

  it("a declined call reads as declined to the person who declined it (C1)", async () => {
    renderScreen(<CallRecordPage />, {
      ...at,
      routes: {
        "/smartcomm/calls/c1": row({
          caller_id: THEM, callee_id: ME, status: "DECLINED", end_reason: "declined", connected_at: null,
          duration_seconds: 0, transcription_state: null, recording_enabled: true,
        }),
      },
    });
    expect(await screen.findByText("You declined this call, so nothing was recorded.")).toBeTruthy();
    expect(screen.queryByText(/The caller reviews and sends/)).toBeNull();
  });

  it("the person called reads that the summary was sent, once it was (C8)", async () => {
    renderScreen(<CallRecordPage />, {
      ...at,
      routes: {
        "/smartcomm/calls/c1": row({ caller_id: THEM, callee_id: ME, recording_enabled: true, draft_status: "SENT" }),
      },
    });
    expect(await screen.findByText("The summary was sent to your conversation.")).toBeTruthy();
    expect(screen.queryByText(/The caller reviews and sends/)).toBeNull();
  });

  it("on a phone the sheet carries the date, the length and the outcome (C8)", async () => {
    renderScreen(<CallRecordModal id="c1" title="Bruno Kamga" onClose={() => {}} />, {
      routes: {
        "/smartcomm/calls/c1/summary": summaryView(),
        "/smartcomm/calls/c1": row({ recording_enabled: true }),
      },
    });
    expect(await screen.findByText(/24 Sept? 2026.*5 min 12 s · Ended · You called/)).toBeTruthy();
  });

  it("a summary that cannot be read says so instead of transcribing for ever (C6)", async () => {
    renderScreen(<CallRecordPage />, {
      ...at,
      routes: {
        "/smartcomm/calls/c1/summary": apiError(403, "You were not on this call."),
        "/smartcomm/calls/c1": row({ recording_enabled: true }),
      },
    });
    expect(await screen.findByText("You were not on this call.")).toBeTruthy();
    expect(screen.queryByText("Transcribing the call…")).toBeNull();
    expect(screen.getByRole("button", { name: "Try Again" })).toBeTruthy();
    // No draft, so no line about where its words came from.
    expect(screen.queryByText("Transcribed from the call recording")).toBeNull();
  });

  it("no draft yet: no provenance line over an empty panel (C6)", async () => {
    renderScreen(<CallRecordPage />, {
      ...at,
      routes: {
        "/smartcomm/calls/c1/summary": { ...summaryView(), summary: null, transcription_state: "PROCESSING" },
        "/smartcomm/calls/c1": row({ recording_enabled: true, transcription_state: "PROCESSING" }),
      },
    });
    expect(await screen.findByText("Transcribing the call…")).toBeTruthy();
    expect(screen.queryByText("Transcribed from the call recording")).toBeNull();
  });

  it("a failed send shows the server's reason, not a generic retry (C4)", async () => {
    renderScreen(<CallRecordPage />, {
      ...at,
      routes: {
        "/smartcomm/calls/c1/summary/send": apiError(409, "This summary has already been sent."),
        "/smartcomm/calls/c1/summary": summaryView(),
        "/smartcomm/calls/c1": row({ recording_enabled: true }),
      },
    });
    fireEvent.click(await screen.findByRole("button", { name: /Send to Conversation/ }));
    expect(await screen.findByText("This summary has already been sent.")).toBeTruthy();
    expect(screen.queryByText(/Try again/)).toBeNull();
  });

  it("an emptied key point is left out rather than greying Send (C5)", async () => {
    renderScreen(<CallRecordPage />, {
      ...at,
      routes: {
        "/smartcomm/calls/c1/summary": summaryView(),
        "/smartcomm/calls/c1": row({ recording_enabled: true }),
      },
    });
    const point = await screen.findByRole("textbox", { name: "Key point 1" });
    fireEvent.change(point, { target: { value: "" } });
    expect((screen.getByRole("button", { name: /Send to Conversation/ }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("switching language with unsent edits asks first, and keeps them on no (C3)", async () => {
    renderScreen(<CallRecordPage />, {
      ...at,
      routes: {
        "/smartcomm/calls/c1/summary/regenerate": { call_id: "c1", language: "fr", queued: true },
        "/smartcomm/calls/c1/summary": summaryView(),
        "/smartcomm/calls/c1": row({ recording_enabled: true }),
      },
    });
    const text = await screen.findByDisplayValue("You confirmed the delivery for Friday.");
    fireEvent.change(text, { target: { value: "My own words." } });
    fireEvent.click(screen.getByRole("radio", { name: "French" }));
    expect(await screen.findByText("Rewrite the summary in French?")).toBeTruthy();
    expect(screen.getByText("Your changes to this draft are replaced.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Keep My Changes" }));
    await waitFor(() => expect(screen.queryByText("Rewrite the summary in French?")).toBeNull());
    expect(screen.getByDisplayValue("My own words.")).toBeTruthy();
    expect(screen.queryByText("Rewriting…")).toBeNull();

    fireEvent.click(screen.getByRole("radio", { name: "French" }));
    fireEvent.click(await screen.findByRole("button", { name: "Rewrite It" }));
    expect(await screen.findByText("Rewriting…")).toBeTruthy();
  });

  it("a clean draft switches language without asking (C3)", async () => {
    renderScreen(<CallRecordPage />, {
      ...at,
      routes: {
        "/smartcomm/calls/c1/summary/regenerate": { call_id: "c1", language: "fr", queued: true },
        "/smartcomm/calls/c1/summary": summaryView(),
        "/smartcomm/calls/c1": row({ recording_enabled: true }),
      },
    });
    await screen.findByDisplayValue("You confirmed the delivery for Friday.");
    fireEvent.click(screen.getByRole("radio", { name: "French" }));
    expect(await screen.findByText("Rewriting…")).toBeTruthy();
    expect(screen.queryByText("Rewrite the summary in French?")).toBeNull();
  });
});

describe("re-running a failed part (C2)", () => {
  const at = { path: "/comms/calls/c1", pattern: "/comms/calls/:callId" };
  const transcript = {
    call_id: "c1", state: "TRANSCRIPTION_FAILED", reason: null, certified: true, provenance: "groq",
    text: "", parts: [],
    sides: [
      { side: "caller", label: "Caller", name: "Awa Diallo", provider: "groq", certified: true, text: "[en] hello",
        parts: [{ part_index: 1, text: "hello", language: "en", provider: "groq", certified: true }] },
      { side: "callee", label: "Callee", name: null, provider: null, certified: false, text: null, parts: [] },
    ],
    recording: [{ side: "caller", part_index: 2, status: "FAILED", duration_seconds: 120, provider: null, purged: false }],
    gaps: [{ side: "caller", from_s: 120, to_s: 240, parts: [2] }],
  };
  const routes = {
    "/smartcomm/calls/c1/transcript": transcript,
    "/smartcomm/calls/c1/summary": summaryView(),
    "/smartcomm/calls/c1": row({ recording_enabled: true, transcription_state: "TRANSCRIPTION_FAILED" }),
  };
  const withGrants = (actions: Record<string, string[]>) => (
    <ShellContext.Provider
      value={{
        access: { modules: ["MOD-64V", "MOD-70"], groups: [], byGroup: {}, isCeo: false, version: "v", actions },
        ready: true,
        resolved: true,
        prefs: EMPTY_SHELL_PREFS,
        setPrefs: () => {},
        grantNotice: null,
        dismissGrantNotice: () => {},
      }}
    >
      <CallRecordPage />
    </ShellContext.Provider>
  );

  it("is not offered to a role that only reads Settings", async () => {
    renderScreen(withGrants({ "MOD-70": ["view"] }), { ...at, routes });
    fireEvent.click(await screen.findByRole("button", { name: "Show Transcript" }));
    expect(await screen.findByText("Some minutes of this call could not be transcribed:")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Re-run Part 2" })).toBeNull();
  });

  it("is offered to a settings editor who was on the call", async () => {
    renderScreen(withGrants({ "MOD-70": ["view", "edit"] }), { ...at, routes });
    fireEvent.click(await screen.findByRole("button", { name: "Show Transcript" }));
    expect(await screen.findByRole("button", { name: "Re-run Part 2" })).toBeTruthy();
  });
});
