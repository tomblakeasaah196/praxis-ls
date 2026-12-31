/**
 * Request Documents follows the one rule of every email window (owner and CEO,
 * 26/12/2026; MAIL-1): From, then the conversation, which gives its people and
 * its subject.
 *
 * It is also "Request from Client" on a client's Documents tab (31/12/2026): any
 * document type, one described, by a date; and it never says a request was sent
 * that nobody was told of.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderScreen } from "@/test/screen-harness";
import { dateFmt } from "@/lib/format";
import { RequestDocumentsDialog } from "./compliance-request-dialog";

const h = vi.hoisted(() => ({ posted: [] as Record<string, unknown>[], to: [] as string[], portal: true }));
vi.mock("@/lib/route-access", async (original) => ({
  ...(await original<typeof import("@/lib/route-access")>()),
  useCan: () => (_action: string, moduleKey?: string) => moduleKey !== "MOD-29" || h.portal,
  useCanUseModule: (moduleKey: string) => moduleKey !== "MOD-29" || h.portal,
}));
vi.mock("@/lib/api-client", async () => {
  const { apiClientMock } = await import("@/test/screen-harness");
  const mock = await apiClientMock();
  return {
    ...mock,
    tenant: (path: string, opts?: { method?: string; body?: Record<string, unknown> }) => {
      if (opts?.method === "POST") {
        h.posted.push(opts.body ?? {});
        h.to.push(path);
      }
      return mock.tenant(path);
    },
  };
});

const BOX = "00000000-0000-4000-8000-0000000000b1";
const TALK = "00000000-0000-4000-8000-0000000000c1";
const TYPE = "00000000-0000-4000-8000-0000000000d1";
const CARD = "00000000-0000-4000-8000-0000000000d2";
const ASKED = "00000000-0000-4000-8000-0000000000d3";
const OPTIONS = {
  party: { kind: "client", party_id: "p1", name: "A client" }, language: "en",
  documents: [
    { document_type_id: TYPE, name: "Trade licence", problem: "Missing", requested: false, in_question: true, on_file: null },
    { document_type_id: CARD, name: "Taxpayer card", problem: null, requested: false, in_question: false, on_file: { until: "2030-12-31", verified: true } },
    { document_type_id: ASKED, name: "Bank details", problem: null, requested: true, in_question: false, on_file: null },
  ],
  portal_people: [] as { name: string | null; email: string }[],
  contacts: [{ contact_id: null, name: "Ama", title: null, email: "ama@client.test", is_primary: true }],
  mailboxes: [{ email_connection_id: BOX, email_address: "ops@company.test", display_name: null, kind: "PERSONAL", is_default: true }],
  defaults: { en: { subject: "Documents needed", intro: "" }, fr: { subject: "Documents requis", intro: "" } },
};
const talk = {
  conversation_id: TALK, subject: "Opening the account", reply_subject: "Re: Opening the account", connection_id: BOX, mailbox: "ops@company.test",
  with: "Ama", participants: ["ama@client.test"], to: ["ama@client.test"], cc: ["kofi@client.test"], preview: null, last_message_at: "2026-12-20T09:00:00Z",
};
const posted = () => h.posted;
const open = (options: Partial<typeof OPTIONS> = {}, onSent = () => {}) => renderScreen(<RequestDocumentsDialog kind="client" partyId="p1" onClose={() => {}} onSent={onSent} />, {
  routes: { "/compliance/parties/client/p1/request-options": { ...OPTIONS, ...options }, "/compliance/parties/client/p1/requests": { request_id: "r1" }, "/mail/conversations": [talk] },
});

describe("Request Documents", () => {
  beforeEach(() => { h.posted.length = 0; h.to.length = 0; h.portal = true; });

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

  it("every document type of the client, where each stands, and one described, by a date", async () => {
    open();
    const missing = await screen.findByRole("checkbox", { name: "Trade licence" });
    // What is in question is ticked; the rest is there to pick.
    expect(missing).toBeChecked();
    expect(screen.getByRole("checkbox", { name: "Taxpayer card" })).not.toBeChecked();
    expect(screen.getByText(`On file · valid until ${dateFmt("2030-12-31")}`)).toBeInTheDocument();
    expect(screen.getByText("Already requested")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("checkbox", { name: "Taxpayer card" }));
    await userEvent.click(screen.getByRole("checkbox", { name: "Other: describe it" }));
    await userEvent.click(screen.getByRole("button", { name: "Request 3 Documents" }));
    expect(await screen.findByText("Describe the document you need.")).toBeInTheDocument();
    expect(posted()).toHaveLength(0);

    await userEvent.type(screen.getByLabelText(/^What You Need/), "Lease of the warehouse");
    await userEvent.type(screen.getByLabelText(/^Due by/), "15/01/2031");
    await userEvent.click(screen.getByRole("button", { name: "Request 3 Documents" }));
    await waitFor(() => expect(posted()).toHaveLength(1));
    expect(posted()[0]).toMatchObject({ document_type_ids: [TYPE, CARD], others: ["Lease of the warehouse"], due_on: "2031-01-15", connection_id: BOX });
  });

  it("nobody on file: it says so, and is not sent without an address", async () => {
    open({ contacts: [] });
    expect(await screen.findByText("No email on file for them yet: write the address here.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Send Request" }));
    expect(await screen.findByText("Add at least one recipient.")).toBeInTheDocument();
    expect(posted()).toHaveLength(0);
  });

  it("no mailbox and nobody on the portal: nobody can be told, and there is nothing to send", async () => {
    open({ mailboxes: [] });
    expect(await screen.findByText(/^Nobody can be told: you have no mailbox to send from/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^(Send Request|Request)/ })).toBeNull();
  });

  it("no mailbox, and somebody on the portal: asked there, naming who is told", async () => {
    const onSent = vi.fn();
    open({ mailboxes: [], portal_people: [{ name: "Ama", email: "ama@client.test" }] }, onSent);
    expect(await screen.findByText(/These people are told by the portal: Ama\.$/)).toBeInTheDocument();
    // The portal keeps one request per document: what it has already is not offered again.
    expect(screen.queryByRole("checkbox", { name: "Bank details" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Send Request" }));
    await waitFor(() => expect(posted()).toHaveLength(1));
    expect(h.to[0]).toBe("/portal/clients/p1/document-requests");
    expect(posted()[0]).toMatchObject({ items: [{ document_type_id: TYPE }] });
    await waitFor(() => expect(onSent).toHaveBeenCalled());
  });

  it("no mailbox, and no right to the portal: the portal is not offered", async () => {
    h.portal = false;
    open({ mailboxes: [], portal_people: [{ name: "Ama", email: "ama@client.test" }] });
    expect(await screen.findByText(/^Nobody can be told/)).toBeInTheDocument();
  });
});
