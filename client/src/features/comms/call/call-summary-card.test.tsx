/**
 * A posted call summary shows who does each follow-up (audit C14): the owner
 * was chosen in the draft and never shown.
 */
import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { CallSummaryCardView } from "./call-summary-card";
import type { CallCard } from "@/lib/smartcomm-api";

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
});
