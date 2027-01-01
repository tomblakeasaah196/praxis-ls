/**
 * Chase Again (MAI-40, MAI-41; tenant test of 31/12/2026): the window of every
 * other email, opened on the request's own conversation, and once a day.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderScreen } from "@/test/screen-harness";
import { dateTimeFmt } from "@/lib/format";
import type { BoardCard } from "@/lib/compliance-api";
import { ComplianceCard } from "./compliance-card";

const h = vi.hoisted(() => ({ posted: [] as Record<string, unknown>[], mail: true }));
vi.mock("@/lib/route-access", async (original) => ({
  ...(await original<typeof import("@/lib/route-access")>()),
  useCan: (moduleKey?: string) => () => moduleKey !== "MOD-72" || h.mail,
}));
vi.mock("@/lib/api-client", async () => {
  const mock = await (await import("@/test/screen-harness")).apiClientMock();
  return {
    ...mock,
    tenant: (path: string, opts?: { method?: string; body?: Record<string, unknown> }) => {
      if (opts?.method !== "POST") return mock.tenant(path);
      h.posted.push(opts.body ?? {});
      return Promise.resolve({ release_at: "", undo_seconds: 0, test_mode: false });
    },
  };
});

const BOX = "00000000-0000-4000-8000-0000000000b1";
const TALK = {
  conversation_id: "00000000-0000-4000-8000-0000000000c1", subject: "Documents needed", reply_subject: "Re: Documents needed", connection_id: BOX, mailbox: "ops@company.test",
  with: "Ama", participants: ["ama@client.test", "kofi@client.test"], to: ["ama@client.test"], cc: ["kofi@client.test"], preview: null, last_message_at: "2026-12-20T09:00:00Z",
};
const OPTIONS = {
  request_id: "r1", party: { kind: "client", party_id: "p1" },
  to: ["ama@client.test"], cc: ["kofi@client.test"], contacts: [{ contact_id: null, name: "Ama", title: null, email: "ama@client.test", is_primary: true }],
  mailboxes: [{ email_connection_id: BOX, email_address: "ops@company.test", display_name: null, kind: "PERSONAL", is_default: true }], mailbox: BOX,
  conversation: TALK, subject: "Re: Documents needed", message: "Dear Sir or Madam,\n\nWe are still waiting for:\n\n- Trade licence\n- Bank details\n\nThank you.",
};
const request = {
  request_id: "r1", status: "OPEN", from_address: "ops@company.test", to_addresses: ["ama@client.test"], document_type_ids: [], other_documents: [], due_on: null,
  chase_count: 0, last_sent_at: "2026-12-20T09:00:00Z", chase_from: null as string | null, last_reply_at: null, created_at: "2026-12-20T09:00:00Z",
};
const card = (over = {}) => ({
  entity_ref: "client:p1", kind: "client", name: "A client", sub: null, url: "/customers/p1", party_kind: "client", party_id: "p1",
  worst_severity: "WARN", flag_count: 0, flags: [], requests: [{ ...request, ...over }], received: [], portal_submitted: 0,
}) as unknown as BoardCard;
const show = (over = {}, options = {}, onChanged = () => {}) => renderScreen(
  <ComplianceCard card={card(over)} documentTypes={[]} may={{ edit: true, upload: false }} onChanged={onChanged} onRequest={() => {}} onUpload={() => {}} />,
  { routes: { "/compliance/requests/r1/chase": { ...OPTIONS, ...options }, "/mail/conversations": [TALK] } },
);
const open = async (options = {}, onChanged = () => {}) => {
  const user = userEvent.setup();
  show({}, options, onChanged);
  await user.click(screen.getByRole("button", { name: "Chase Again" }));
  await screen.findByRole("textbox", { name: /^Message/ });
  return { user, box: screen.getByRole("dialog", { name: "Chase Again" }) };
};

describe("Chase Again", () => {
  beforeEach(() => { h.posted.length = 0; h.mail = true; });

  it("opens in the request's conversation, written and ready to send", async () => {
    const changed = vi.fn();
    const { user, box } = await open({}, changed);
    expect(within(box).getByRole("checkbox", { name: "Attach to an Existing Conversation" })).toBeChecked();
    expect(within(box).getByRole("textbox", { name: /^Subject/ })).toHaveAttribute("readonly");
    expect(within(box).getByRole("textbox", { name: /^Message/ })).toHaveValue(OPTIONS.message);
    await user.click(within(box).getByRole("button", { name: "Send Reminder" }));
    await waitFor(() => expect(changed).toHaveBeenCalled());
    expect(h.posted).toEqual([{ connection_id: BOX, to: ["ama@client.test"], cc: ["kofi@client.test"], conversation_id: TALK.conversation_id, message: OPTIONS.message }]);
    expect(await screen.findByText("Reminder sent to ama@client.test.")).toBeInTheDocument();
  });

  it("sends the text as it was left: a line typed at the end stays at the end", async () => {
    const { user, box } = await open();
    await user.type(within(box).getByRole("textbox", { name: /^Message/ }), "{Enter}Ama");
    await user.click(within(box).getByRole("button", { name: "Send Reminder" }));
    await waitFor(() => expect(h.posted).toHaveLength(1));
    expect(h.posted[0]).toMatchObject({ message: `${OPTIONS.message}\nAma` });
  });

  it("unticked, it is a new email under its own subject", async () => {
    const { user, box } = await open();
    await user.click(within(box).getByRole("checkbox"));
    const subject = within(box).getByRole("textbox", { name: /^Subject/ });
    await user.clear(subject);
    await user.type(subject, "Your documents");
    await user.click(within(box).getByRole("button", { name: "Send Reminder" }));
    await waitFor(() => expect(h.posted).toHaveLength(1));
    expect(h.posted[0]).toMatchObject({ subject: "Your documents", to: ["ama@client.test"], cc: ["kofi@client.test"] });
    expect(h.posted[0]).not.toHaveProperty("conversation_id");
  });

  it("with no conversation to offer, it still answers the request: no subject of its own is sent", async () => {
    h.mail = false;
    const { user, box } = await open();
    expect(within(box).queryByRole("checkbox")).toBeNull();
    await user.click(within(box).getByRole("button", { name: "Send Reminder" }));
    await waitFor(() => expect(h.posted).toHaveLength(1));
    expect(h.posted[0]).not.toHaveProperty("subject");
    expect(h.posted[0]).not.toHaveProperty("conversation_id");
  });

  it("once a day: the button is grey, with the day it can be used again", () => {
    const from = new Date(Date.now() + 3600000).toISOString();
    show({ chase_from: from });
    expect(screen.getByRole("button", { name: "Chase Again" })).toBeDisabled();
    expect(screen.getByText(`Again from ${dateTimeFmt(from)}`)).toBeInTheDocument();
  });
});
