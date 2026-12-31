/**
 * A posted call summary shows who does each follow-up (audit C14): the owner
 * was chosen in the draft and never shown.
 */
import { afterEach, describe, it, expect, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { CallSummaryCardView } from "./call-summary-card";
import * as api from "@/lib/smartcomm-api";
import type { CallCard, CallTranscriptView } from "@/lib/smartcomm-api";

const card: CallCard = {
  call_id: "c1",
  summary_text: "Delivery confirmed for Friday.",
  key_points: [],
  follow_ups: [
    { text: "Send the delivery note", owner: "caller", due: "2026-09-30" },
    { text: "Confirm the dock", owner: "callee", due: null },
  ],
  language: "en",
  provenance: "groq",
  draft_status: "SENT",
  update_available: false,
  duration_seconds: 312,
  ended_at: "2026-09-24T13:05:12.000Z",
  call_status: "ENDED",
  transcription_state: "CERTIFIED",
  caller_name: "Awa Diallo",
  callee_name: "Bruno Kamga",
};

describe("the call summary card", () => {
  it("names who does each follow-up, then its day-first due date", () => {
    render(<CallSummaryCardView card={card} />);
    expect(screen.getByText(/Send the delivery note · Awa Diallo · 30\/09\/2026/)).toBeTruthy();
    expect(screen.getByText(/Confirm the dock · Bruno Kamga/)).toBeTruthy();
    expect(screen.getByText("Call Summary")).toBeTruthy();
  });

  it("falls back to the side when a name is missing", () => {
    render(<CallSummaryCardView card={{ ...card, callee_name: null }} />);
    expect(screen.getByText(/Confirm the dock · Person Called/)).toBeTruthy();
  });

  it("shows when the call started and how long it lasted, with units (CALL-05)", () => {
    // Built in the test machine's own zone, so it reads 23:11 wherever it runs.
    const started = new Date(2026, 11, 16, 23, 11, 0).toISOString();
    render(<CallSummaryCardView card={{ ...card, started_at: started, duration_seconds: 1053 }} />);
    expect(screen.getByText("16/12/2026, 23:11 · 17 min 33 s")).toBeTruthy();
    expect(screen.queryByText(/17:33/)).toBeNull();
  });

  it("never breaks the start and the length across lines; in a narrow drawer the line moves under the title whole", () => {
    const started = new Date(2026, 11, 16, 23, 11, 0).toISOString();
    render(<CallSummaryCardView card={{ ...card, started_at: started, duration_seconds: 1053 }} />);
    const meta = screen.getByText("16/12/2026, 23:11 · 17 min 33 s");
    expect(meta.className).toContain("whitespace-nowrap");
    expect(meta.parentElement?.className).toContain("flex-wrap");
  });

  it("keeps the end day when an older server sends no start time", () => {
    render(<CallSummaryCardView card={{ ...card, started_at: undefined }} />);
    expect(screen.getByText(/^\d\d\/\d\d\/2026 · 5 min 12 s$/)).toBeTruthy();
  });

  describe("its transcript", () => {
    afterEach(() => vi.restoreAllMocks());
    const side = (name: "caller" | "callee", text: string | null, certified: boolean) => ({
      side: name, label: name, name: null, provider: null, certified, text,
      parts: text ? [{ part_index: 1, text, language: "en", provider: "groq", certified }] : [],
    });
    const open = async (sides: ReturnType<typeof side>[], certified: boolean) => {
      vi.spyOn(api, "getCallTranscript").mockResolvedValue({
        call_id: "c1", state: "CERTIFIED", certified, provenance: "groq", text: "", sides, parts: [], recording: [], gaps: [],
      } as unknown as CallTranscriptView);
      render(<CallSummaryCardView card={card} />);
      fireEvent.click(screen.getByRole("button", { name: /transcript/i }));
      await vi.waitFor(() => expect(screen.queryByText("Loading…")).toBeNull());
    };

    it("says so when nobody said a word, and doubts nothing about it", async () => {
      await open([side("caller", null, false), side("callee", null, false)], false);
      expect(screen.getByText("No words were transcribed for this call.")).toBeTruthy();
      expect(screen.queryByText(/unverified/)).toBeNull();
    });

    it("still marks words that only a browser heard", async () => {
      await open([side("caller", "Hello.", false), side("callee", null, false)], false);
      expect(screen.getByText(/from the browser capture, unverified/)).toBeTruthy();
      expect(screen.queryByText("No words were transcribed for this call.")).toBeNull();
    });
  });
});
