/**
 * What is on the screen is what is sent (MLB-02).
 *
 * Send took a copy of the text that only typing brought up to date. A text the
 * app had prepared was refused with "Write something before you send", so was a
 * draft reopened and sent as it was, and a text the assistant had rewritten
 * left with the words from before. The editor here is the real one: a stand-in
 * that answers what it is told would have passed all along.
 */
import * as React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import Composer from "./index";

const { saveDraft, sendMessage, draftAttachments } = vi.hoisted(() => ({
  saveDraft: vi.fn(),
  sendMessage: vi.fn(),
  draftAttachments: vi.fn(),
}));

vi.mock("@/lib/mail-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/mail-api")>()),
  saveDraft,
  sendMessage,
  draftAttachments,
  listCommands: vi.fn().mockResolvedValue([]),
}));
vi.mock("@/lib/use-resource", () => ({ useResource: () => ({ data: [], loading: false, error: null }) }));
vi.mock("./editor", () => ({ EditorSurface: () => null }));
vi.mock("./toolbar", () => ({ ComposerToolbar: () => null, FontNote: () => null }));
vi.mock("./slash-menu", () => ({ SlashMenu: () => null }));
vi.mock("./attachment-tray", () => ({
  MAIL_ATTACHMENT_ACCEPT: "application/pdf",
  AttachmentTray: () => null,
  AttachButton: () => null,
}));
vi.mock("./use-from-mailbox", () => ({ useFromMailbox: (initial: string) => React.useState(initial) }));
vi.mock("./offline-queue", () => ({ newIdempotencyKey: () => "key-1", rememberSend: vi.fn(), forgetSend: vi.fn() }));
vi.mock("@/components/ui/use-confirm", () => ({ useConfirm: () => [vi.fn().mockResolvedValue(false), null] }));
vi.mock("../use-mail-ai", () => ({ useMailAi: () => true }));
vi.mock("../work/assist", () => ({
  AssistToolbar: ({ setText }: { setText: (t: string) => void }) => (
    <button type="button" onClick={() => setText("Rewritten by the assistant.")}>probe rewrite</button>
  ),
}));
vi.mock("../work/guardrails", () => ({ GuardrailBar: () => null }));
vi.mock("../work/use-guardrails", () => ({ useGuardrails: () => ({ warnings: [], blocks: [] }) }));
vi.mock("../work/use-thread-lock", () => ({ useThreadLock: () => ({ heldByOther: null }) }));
vi.mock("../work/use-recipient-health", () => ({ useRecipientHealth: () => ({ hard: [], soft: [] }) }));
vi.mock("../work/schedule", () => ({ SchedulePicker: () => null }));
vi.mock("../work/schedule-payload", () => ({ schedulePayload: () => ({}) }));

const doc = (text: string) => ({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text }] }] });
const sent = () => JSON.stringify((sendMessage.mock.calls[0][0] as { body_json: unknown }).body_json);
const pressSend = async () => {
  const button = screen.getByRole("button", { name: "Send" });
  await waitFor(() => expect(button).toBeEnabled());
  await userEvent.click(button);
  await waitFor(() => expect(sendMessage).toHaveBeenCalledTimes(1));
};

describe("Send hands over the text on the screen", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    saveDraft.mockResolvedValue({ email_draft_id: "draft-1" });
    draftAttachments.mockResolvedValue({ attachments: [], total_bytes: 0 });
    sendMessage.mockResolvedValue({
      email_send_queue_id: "q-1", status: "HELD", release_at: new Date().toISOString(), undo_seconds: 0, warnings: [],
    });
  });

  it("a text the app prepared, with nobody typing", async () => {
    render(<Composer connectionId="c-1" initialTo={["client@acme.test"]} initialBodyText={"Good morning,\n\nPlease find the order."} />);
    await pressSend();
    expect(sent()).toContain("Please find the order.");
    // And the draft kept beside it holds the same words.
    const saved = saveDraft.mock.calls.map(([d]) => JSON.stringify((d as { body_json?: unknown }).body_json || null));
    expect(saved.some((s) => s.includes("Please find the order."))).toBe(true);
  });

  it("a draft reopened and sent as it was", async () => {
    render(
      <Composer
        connectionId="c-1"
        draft={{ email_draft_id: "d-9", to_address: ["client@acme.test"], subject: "Order", body_json: doc("Written yesterday.") } as never}
      />,
    );
    await pressSend();
    expect(sent()).toContain("Written yesterday.");
  });

  it("the assistant's rewrite, not the words it replaced", async () => {
    render(<Composer connectionId="c-1" initialTo={["client@acme.test"]} initialBodyHtml="<p>My first words.</p>" draftAs={"FORMAL" as never} />);
    await userEvent.click(await screen.findByText("probe rewrite"));
    await pressSend();
    expect(sent()).toContain("Rewritten by the assistant.");
    expect(sent()).not.toContain("My first words.");
  });
});
