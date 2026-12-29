/**
 * Finishing, in Praxis, a draft begun in Outlook (MAI-33).
 *
 * It opens on its own text and pictures, and what leaves is that text with the
 * picture still attached at its own width. Somebody who sent it already, or a
 * newer save in Outlook, is said before a second copy goes out.
 */
import * as React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type * as api from "@/lib/mail-api";
import Composer from "./index";
import { widthOf } from "./mail-image";

const { saveDraft, sendMessage, draftAttachments, continueServerDraft, confirm } = vi.hoisted(() => ({
  continueServerDraft: vi.fn(),
  confirm: vi.fn(),
  saveDraft: vi.fn(),
  sendMessage: vi.fn(),
  draftAttachments: vi.fn(),
}));

vi.mock("@/lib/mail-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/mail-api")>()),
  saveDraft,
  sendMessage,
  draftAttachments,
  continueServerDraft,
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
vi.mock("@/components/ui/use-confirm", () => ({ useConfirm: () => [confirm, null] }));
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

const draft = (over: Partial<api.Draft> = {}, continues: Partial<api.DraftContinues> = {}): api.Draft => ({
  email_draft_id: "d1", user_id: "u1", email_connection_id: "c1", email_thread_id: null, kind: "NEW",
  to_address: ["client@example.com"], cc_address: [], bcc_address: [], subject: "RE: Container", body_json: null,
  body_html: '<p>It leaves on Monday.</p><img src="cid:logo@x" width="120" alt="Our logo"><img src="https://example.com/seen.gif" alt="Far away">',
  continues: {
    email_server_draft_id: "s1", written_in: "Outlook", status: "LIVE", changed: false, sent_at: null, sent_by_name: null,
    own_signature: false, ...continues,
  },
  ...over,
});
const from: api.ContinuedDraft = {
  draft: draft(), pictures: { "logo@x": "data:image/png;base64,AAAA" }, files_missing: 0, missing_names: [],
};
const refusal = (code: string, message: string) => Object.assign(new Error(message), { code, status: 409 });
const show = (props: Partial<React.ComponentProps<typeof Composer>> = {}) =>
  render(<Composer connectionId="c1" mailboxKind="SHARED" draft={draft()} begunOutside={from} {...props} />);
const pressSend = async () => {
  const button = screen.getByRole("button", { name: "Send" });
  await waitFor(() => expect(button).toBeEnabled());
  await userEvent.click(button);
};
const body = (n = 0) => sendMessage.mock.calls[n][0] as Parameters<typeof api.sendMessage>[0];

beforeEach(() => {
  vi.clearAllMocks();
  saveDraft.mockImplementation(async (d: object) => ({ email_draft_id: "d1", updated_at: "2026-12-29T10:00:00Z", ...d }));
  draftAttachments.mockResolvedValue({ attachments: [], total_bytes: 0, limit_bytes: 1, offer_secure_link: false });
  sendMessage.mockResolvedValue({ email_send_queue_id: "q1", release_at: "2026-12-29T10:00:10Z", undo_seconds: 10, status: "HELD" });
  confirm.mockResolvedValue(false);
});

describe("a draft begun in Outlook", () => {
  it("is sent with the text and the picture it came with, at its width", async () => {
    show();
    expect(screen.getByText(/This draft was begun in Outlook\./)).toBeInTheDocument();
    await pressSend();
    await waitFor(() => expect(sendMessage).toHaveBeenCalledTimes(1));
    const sent = JSON.stringify(body().body_json);
    expect(sent).toContain("It leaves on Monday.");
    expect(sent).toContain('"src":"cid:logo@x"');
    expect(sent).toContain('"width":120');
    expect(sent).not.toContain("data:");
    expect(body()).toMatchObject({ email_draft_id: "d1", to: ["client@example.com"] });
    expect(body().send_anyway).toBeUndefined();
  });

  it("offers no second signature when the text has one", () => {
    show({ draft: draft({}, { own_signature: true }) });
    expect(screen.queryByRole("group", { name: "Sign As" })).toBeNull();
    expect(screen.queryByText("Team + Me")).toBeNull();
  });

  it("keeps somebody put in Bcc in Outlook, in a conversation too", async () => {
    const conversation = {
      conversation_id: "t1", subject: "Container", reply_subject: "RE: Container", connection_id: "c1", mailbox: "sales@example.org",
      with: null, participants: [], to: ["client@example.com"], cc: [], preview: null, last_message_at: "",
    };
    show({ draft: draft({ email_thread_id: "t1", bcc_address: ["boss@example.org"] }), attach: { on: true, conversation } });
    expect(screen.getByLabelText("Bcc")).toBeInTheDocument();
    await pressSend();
    await waitFor(() => expect(sendMessage).toHaveBeenCalledTimes(1));
    expect(body()).toMatchObject({ bcc: ["boss@example.org"], email_thread_id: "t1" });
  });

  it("already sent by a colleague: nothing goes until the person says so, then under the same key", async () => {
    sendMessage.mockRejectedValueOnce(refusal("SERVER_DRAFT_SENT", "Ann already sent this email from Praxis."));
    show();
    await pressSend();
    await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1));
    expect(String(confirm.mock.calls[0][0].body)).toContain("Ann already sent this email");
    expect(sendMessage).toHaveBeenCalledTimes(1);

    sendMessage.mockRejectedValueOnce(refusal("SERVER_DRAFT_SENT", "Ann already sent this email from Praxis."));
    confirm.mockResolvedValue(true);
    await pressSend();
    await waitFor(() => expect(sendMessage).toHaveBeenCalledTimes(3));
    expect(body(2)).toMatchObject({ send_anyway: true, idempotency_key: body(1).idempotency_key });
  });

  it("saved again in Outlook: said, with the way to the newer version", async () => {
    const newer = { ...from, draft: draft({ email_draft_id: "d2" }) };
    continueServerDraft.mockResolvedValue(newer);
    const onReopened = vi.fn();
    show({ draft: draft({}, { changed: true }), onReopened });
    confirm.mockResolvedValue(true);
    await userEvent.click(screen.getByRole("button", { name: "Open Newer Version" }));
    await waitFor(() => expect(onReopened).toHaveBeenCalledWith(newer));
    expect(continueServerDraft).toHaveBeenCalledWith("s1", { fresh: true, anyway: true });
  });

  it("names a file that could not come along", () => {
    show({ begunOutside: { ...from, files_missing: 1, missing_names: ["Packing list.pdf"] } });
    expect(screen.getByText(/Not attached: Packing list\.pdf\./)).toBeInTheDocument();
  });
});

describe("the width a picture asks for", () => {
  const img = (html: string) => new DOMParser().parseFromString(html, "text/html").querySelector("img") as HTMLElement;
  it("is read from the attribute or the style, and nothing else is a width", () => {
    expect(widthOf(img('<img width="120">'))).toBe(120);
    expect(widthOf(img('<img style="width:88.4px">'))).toBe(88);
    expect(widthOf(img('<img width="50%">'))).toBeNull();
    expect(widthOf(img("<img>"))).toBeNull();
  });
});
