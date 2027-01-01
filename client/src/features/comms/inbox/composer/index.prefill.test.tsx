/**
 * A prefilled email is never blank (22/12/2026). On a slow first mount tiptap
 * destroys its first editor and hands over another; the message was written
 * into the destroyed one, a silent no-op, and never into the one on screen.
 */
import * as React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import Composer from "./index";

const { saveDraft, uploadAttachment, draftAttachments } = vi.hoisted(() => ({
  saveDraft: vi.fn(),
  uploadAttachment: vi.fn(),
  draftAttachments: vi.fn(),
}));

vi.mock("@/lib/mail-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/mail-api")>()),
  saveDraft,
  uploadAttachment,
  draftAttachments,
  listCommands: vi.fn().mockResolvedValue([]),
}));

vi.mock("@/lib/use-resource", () => ({
  useResource: () => ({ data: [], loading: false, error: null }),
}));

const editors = vi.hoisted(() => ({ current: null as unknown }));
vi.mock("./use-editor", () => ({ useComposerEditor: () => editors.current }));

function editor(isDestroyed: boolean) {
  return {
    isDestroyed,
    getText: () => "",
    getHTML: () => "<p></p>",
    isEmpty: true,
    commands: { setContent: vi.fn(), focus: vi.fn() },
    view: { dom: document.createElement("div") },
    on: vi.fn(),
    off: vi.fn(),
  };
}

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

describe("a prefilled email", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    saveDraft.mockResolvedValue({ email_draft_id: "draft-1" });
    draftAttachments.mockResolvedValue({ attachments: [], total_bytes: 0 });
  });

  it("puts the message in the editor that stays, not the one tiptap threw away", async () => {
    const thrownAway = editor(true);
    const kept = editor(false);
    editors.current = thrownAway;
    const view = render(<Composer connectionId="conn-1" initialBodyHtml="<p>Dear candidate</p>" />);
    expect(thrownAway.commands.setContent).not.toHaveBeenCalled();

    editors.current = kept;
    view.rerender(<Composer connectionId="conn-1" initialBodyHtml="<p>Dear candidate</p>" />);
    expect(kept.commands.setContent).toHaveBeenCalledTimes(1);
    expect(kept.commands.setContent).toHaveBeenCalledWith("<p>Dear candidate</p>", true);

    // Once only: what the person types afterwards is theirs.
    view.rerender(<Composer connectionId="conn-1" initialBodyHtml="<p>Dear candidate</p>" />);
    expect(kept.commands.setContent).toHaveBeenCalledTimes(1);
  });

  it("says beside Cc, once Cc is open, what people in copy can do with a link that is not theirs (MAI-43)", () => {
    editors.current = editor(false);
    const hint = "People in copy open the same link and can send papers too.";
    render(<Composer connectionId="conn-1" initialTo={["ada@client.example"]} copiesHint={hint} />);
    expect(screen.queryByText(hint)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Cc" }));
    expect(screen.getByText(hint)).toBeVisible();
  });

  it("keeps the recipients the app filled in when it is saved as a draft", async () => {
    // A reply closed and reopened from Drafts was addressed to nobody: only
    // what somebody typed was saved, and a filled-in recipient never was.
    editors.current = editor(false);
    render(
      <Composer
        connectionId="conn-1"
        initialTo={["ada@client.example"]}
        initialCc={["bo@client.example"]}
        subjectPrefix="SLAS-SQ-2026-0004: "
      />,
    );
    expect(saveDraft).not.toHaveBeenCalled();
    const subject = screen.getByLabelText("Subject");
    fireEvent.change(subject, { target: { value: "SLAS-SQ-2026-0004: Packing list" } });
    await waitFor(() => expect(saveDraft).toHaveBeenCalledTimes(1), { timeout: 3000 });
    expect(saveDraft.mock.calls[0][0]).toMatchObject({
      to_address: ["ada@client.example"],
      cc_address: ["bo@client.example"],
      subject: "SLAS-SQ-2026-0004: Packing list",
    });

    // The first save only: after it, a save carries what changed and nothing else.
    fireEvent.change(subject, { target: { value: "SLAS-SQ-2026-0004: Packing list, please" } });
    await waitFor(() => expect(saveDraft).toHaveBeenCalledTimes(2), { timeout: 3000 });
    expect(saveDraft.mock.calls[1][0]).not.toHaveProperty("to_address");
  });

  it("closed before the pause that saves, it is saved all the same", async () => {
    editors.current = editor(false);
    const view = render(<Composer connectionId="conn-1" initialTo={["ada@client.example"]} />);
    fireEvent.change(screen.getByLabelText("Subject"), { target: { value: "Packing" } });
    view.unmount();
    await waitFor(() => expect(saveDraft).toHaveBeenCalledTimes(1), { timeout: 500 });
    expect(saveDraft.mock.calls[0][0]).toMatchObject({ to_address: ["ada@client.example"], subject: "Packing" });
  });

  it("opened and closed untouched, it leaves no draft behind", async () => {
    editors.current = editor(false);
    render(<Composer connectionId="conn-1" />).unmount();
    await new Promise((r) => setTimeout(r, 20));
    expect(saveDraft).not.toHaveBeenCalled();
  });
});
