/**
 * Request Documents follows the one rule of every email window (owner and CEO,
 * 26/12/2026; MAIL-1): From, then the conversation, which gives its people and
 * its subject.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderScreen } from "@/test/screen-harness";
import { RequestDocumentsDialog } from "./compliance-request-dialog";

const h = vi.hoisted(() => ({ posted: [] as Record<string, unknown>[] }));
vi.mock("@/lib/api-client", async () => {
  const { apiClientMock } = await import("@/test/screen-harness");
  const mock = await apiClientMock();
  return {
    ...mock,
    tenant: (path: string, opts?: { method?: string; body?: Record<string, unknown> }) => {
      if (opts?.method === "POST") h.posted.push(opts.body ?? {});
      return mock.tenant(path);
    },
  };
});

const BOX = "00000000-0000-4000-8000-0000000000b1";
const TALK = "00000000-0000-4000-8000-0000000000c1";
const TYPE = "00000000-0000-4000-8000-0000000000d1";
const OPTIONS = {
  party: { kind: "client", party_id: "p1", name: "A client" }, language: "en",
  documents: [{ document_type_id: TYPE, name: "Trade licence", problem: null, requested: false }],
  contacts: [{ contact_id: null, name: "Ama", title: null, email: "ama@client.test", is_primary: true }],
  mailboxes: [{ email_connection_id: BOX, email_address: "ops@company.test", display_name: null, kind: "PERSONAL", is_default: true }],
  defaults: { en: { subject: "Documents needed", intro: "" }, fr: { subject: "Documents requis", intro: "" } },
};
const talk = {
  conversation_id: TALK, subject: "Opening the account", reply_subject: "Re: Opening the account", connection_id: BOX, mailbox: "ops@company.test",
  with: "Ama", participants: ["ama@client.test"], to: ["ama@client.test"], cc: ["kofi@client.test"], preview: null, last_message_at: "2026-12-20T09:00:00Z",
};
const posted = () => h.posted;
const open = () => renderScreen(<RequestDocumentsDialog kind="client" partyId="p1" onClose={() => {}} onSent={() => {}} />, {
  routes: { "/compliance/parties/client/p1/request-options": OPTIONS, "/compliance/parties/client/p1/requests": { request_id: "r1" }, "/mail/conversations": [talk] },
});

describe("Request Documents", () => {
  beforeEach(() => { h.posted.length = 0; });

  it("a new email: its own subject, no conversation", async () => {
    open();
    expect(await screen.findByLabelText("From")).toHaveValue("ops@company.test");
    await userEvent.click(screen.getByRole("button", { name: "Send Request" }));
    await waitFor(() => expect(posted()).toHaveLength(1));
    expect(posted()[0]).toMatchObject({ connection_id: BOX, to: ["ama@client.test"], subject: "Documents needed" });
    expect(posted()[0]).not.toHaveProperty("conversation_id");
  });

  it("in a conversation: its people, its subject locked; ticked with none chosen, it is not sent", async () => {
    open();
    await userEvent.click(await screen.findByRole("checkbox", { name: "Attach to an Existing Conversation" }));
    await userEvent.click(screen.getByRole("button", { name: "Send Request" }));
    expect(await screen.findByText("Choose a conversation, or untick the box to send a new email.")).toBeInTheDocument();
    expect(posted()).toHaveLength(0);

    await userEvent.click(screen.getByLabelText(/^Conversation/));
    await userEvent.click(await screen.findByText("Opening the account"));
    expect(screen.getByLabelText(/^Subject/)).toHaveValue("Re: Opening the account");
    expect(screen.getByLabelText(/^Subject/)).toHaveAttribute("readonly");
    await userEvent.click(screen.getByRole("button", { name: "Send Request" }));
    await waitFor(() => expect(posted()).toHaveLength(1));
    expect(posted()[0]).toMatchObject({ conversation_id: TALK, to: ["ama@client.test"], cc: ["kofi@client.test"] });
    expect(posted()[0].subject).toBeUndefined();
  });
});
