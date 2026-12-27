/**
 * Choosing the sender of a reply (MAI-14): an email to info@ answered from hr@.
 *
 * It starts on the mailbox that received the email. Changing it says that the
 * conversation keeps a copy, and takes the new sender out of the copied people.
 *
 * Mocks follow index.sign-as.test.tsx: TipTap does not mount in jsdom.
 */
import * as React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Mailbox } from "@/lib/mail-api";
import { choose } from "@/test/choose";
import Composer from "./index";

const { saveDraft, uploadAttachment, draftAttachments, sendMessage } = vi.hoisted(() => ({
  saveDraft: vi.fn(),
  uploadAttachment: vi.fn(),
  draftAttachments: vi.fn(),
  sendMessage: vi.fn(),
}));

vi.mock("@/lib/mail-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/mail-api")>()),
  saveDraft,
  uploadAttachment,
  draftAttachments,
  sendMessage,
  listCommands: vi.fn().mockResolvedValue([]),
}));

vi.mock("@/lib/use-resource", () => ({
  useResource: () => ({ data: [], loading: false, error: null }),
}));

vi.mock("./use-editor", () => ({
  useComposerEditor: () => ({
    getText: () => "Hello",
    getHTML: () => "<p>Hello</p>",
    getJSON: () => ({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "Hello" }] }] }),
    isEmpty: false,
    commands: {
      setContent: vi.fn(),
      focus: vi.fn(),
    },
    chain: () => ({
      focus: () => ({
        deleteRange: () => ({ insertContent: () => ({ run: vi.fn() }) }),
        insertContent: () => ({ run: vi.fn() }),
      }),
    }),
    view: { dom: document.createElement("div") },
    on: vi.fn(),
    off: vi.fn(),
  }),
}));

vi.mock("./editor", () => ({
  EditorSurface: () => <div data-testid="editor-surface" />,
}));

vi.mock("./toolbar", () => ({
  ComposerToolbar: () => <div data-testid="composer-toolbar" />,
  FontNote: () => <div data-testid="font-note" />,
}));

vi.mock("./slash-menu", () => ({
  SlashMenu: () => null,
}));

vi.mock("./attachment-tray", () => ({
  MAIL_ATTACHMENT_ACCEPT:
    "application/pdf,image/*,.doc,.docx,.xls,.xlsx,text/plain,text/csv",
  AttachmentTray: () => null,
  AttachButton: () => <div data-testid="attach-button" />,
}));

vi.mock("./recipient-field", () => ({
  RecipientField: ({
    id,
    value,
    onChange,
  }: {
    id: string;
    value: string;
    onChange: (value: string) => void;
  }) => (
    <input
      id={id}
      aria-label={id}
      value={value}
      onChange={(e) => onChange(e.target.value)}
    />
  ),
}));

vi.mock("./use-from-mailbox", () => ({
  useFromMailbox: (initial: string) => React.useState(initial),
}));

vi.mock("./offline-queue", () => ({
  newIdempotencyKey: () => "mail-key-1",
  rememberSend: vi.fn(),
  forgetSend: vi.fn(),
}));

vi.mock("@/components/ui/use-confirm", () => ({
  useConfirm: () => [vi.fn().mockResolvedValue(false), null],
}));

vi.mock("../work/assist", () => ({ AssistToolbar: () => null }));
vi.mock("../work/guardrails", () => ({ GuardrailBar: () => null }));
vi.mock("../work/use-guardrails", () => ({
  useGuardrails: () => ({ warnings: [], blocks: [] }),
}));
vi.mock("../work/use-thread-lock", () => ({
  useThreadLock: () => ({ heldByOther: null }),
}));
vi.mock("../work/use-recipient-health", () => ({
  useRecipientHealth: () => ({ hard: [], soft: [] }),
}));
vi.mock("../work/schedule", () => ({ SchedulePicker: () => null }));
vi.mock("../work/schedule-payload", () => ({
  schedulePayload: () => ({}),
}));

const sentBody = () => sendMessage.mock.calls[0][0] as Record<string, unknown>;

const box = (id: string, email: string) =>
  ({ email_connection_id: id, email_address: email, kind: "SHARED", status: "CONNECTED", access_role: "MEMBER" }) as unknown as Mailbox;
const BOXES = [box("conn-info", "info@acme.cm"), box("conn-hr", "hr@acme.cm")];
const reply = (mailboxes: Mailbox[]) => render(
  <Composer
    connectionId="conn-info"
    mailboxes={mailboxes}
    mailboxKind="SHARED"
    kind="REPLY_ALL"
    threadId="thr-1"
    replyToMessageId="msg-1"
    initialTo={["candidate@mail.cm"]}
    initialCc={["HR@acme.cm", "boss@acme.cm"]}
  />,
);

describe("mail composer: the sender of a reply", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    saveDraft.mockResolvedValue({ email_draft_id: "draft-1" });
    draftAttachments.mockResolvedValue({
      attachments: [], total_bytes: 0, limit_bytes: 25 * 1024 * 1024, offer_secure_link: false,
    });
    sendMessage.mockResolvedValue({
      email_send_queue_id: "q-1", status: "HELD", release_at: new Date().toISOString(), undo_seconds: 0, warnings: [],
    });
  });

  it("leaves from the mailbox that received the email unless it is changed", async () => {
    reply(BOXES);
    expect(screen.queryByText(/keeps a copy/)).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(sendMessage).toHaveBeenCalledTimes(1));
    expect(sentBody()).toMatchObject({ connectionId: "conn-info", cc: ["HR@acme.cm", "boss@acme.cm"] });
  });

  it("answers from another mailbox, says a copy is kept, and does not copy the new sender", async () => {
    reply(BOXES);
    choose(screen.getByRole("combobox", { name: /From/ }), "hr@acme.cm");
    expect(screen.getByText("This conversation keeps a copy, for everyone who reads info@acme.cm.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(sendMessage).toHaveBeenCalledTimes(1));
    expect(sentBody()).toMatchObject({
      connectionId: "conn-hr", email_thread_id: "thr-1", reply_to_message_id: "msg-1", cc: ["boss@acme.cm"],
    });
  });

  it("somebody with one mailbox sees no choice", () => {
    reply(BOXES.slice(0, 1));
    expect(screen.queryByText("From")).not.toBeInTheDocument();
  });
});
