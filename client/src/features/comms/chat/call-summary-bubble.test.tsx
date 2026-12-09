/**
 * A posted call summary reads once.
 *
 * The message that posts a summary carries the summary twice: as its card, and
 * as its plain body, which the chat list, search and notifications read. The
 * bubble printed both, so the summary showed in the card and again under it
 * (met while filming Smart Comms part 1, 09/12/2026).
 */
import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { MessageBubble } from "./message-bubble";
import type { CommMessage } from "@/lib/smartcomm-api";

vi.mock("@/components/ui/toast", () => ({
  useToast: () => ({ success: vi.fn(), error: vi.fn(), info: vi.fn() }),
}));

const SUMMARY = "The telex release has arrived. A truck is booked for Thursday at 07:00.";

const message = (attachments: unknown[]) => ({
  message_id: "m1",
  body: SUMMARY,
  sender_type: "USER",
  sender_id: "u1",
  sender_name: "Brice Mbarga",
  created_at: "2026-12-09T08:00:00.000Z",
  edited_at: null,
  deleted_at: null,
  delivery_id: null,
  delivery_state: null,
  delivery_error: null,
  erp_card: null,
  source: "COMPOSED",
  link_urls: [],
  reactions: [],
  attachments,
  reply_to: null,
  me: { read_at: null, starred: false, pinned: false, reaction: null, self: true },
}) as unknown as CommMessage;

const card = {
  call_id: "c1",
  summary_text: SUMMARY,
  key_points: [],
  follow_ups: [],
  language: "en",
  provenance: "groq",
  draft_status: "SENT",
  update_available: false,
  duration_seconds: 252,
  ended_at: "2026-12-09T07:16:00.000Z",
  call_status: "ENDED",
  transcription_state: "CERTIFIED",
  caller_name: "Brice Mbarga",
  callee_name: "Nadège Tchouameni",
};

function draw(m: CommMessage) {
  render(
    <MemoryRouter>
      <MessageBubble message={m} mine meId="u1" onReply={() => undefined} onForward={() => undefined} onChanged={() => undefined} />
    </MemoryRouter>,
  );
}

describe("a posted call summary", () => {
  it("shows its summary once, in the card", () => {
    draw(message([{ attachment_id: "a1", attachment_kind: "CALL", call_id: "c1", call_card: card }]));
    expect(screen.getAllByText(SUMMARY)).toHaveLength(1);
  });

  it("still shows the words when the card is no longer available", () => {
    draw(message([{ attachment_id: "a1", attachment_kind: "CALL", call_id: "c1", call_card: null }]));
    expect(screen.getAllByText(SUMMARY)).toHaveLength(1);
  });
});
