/**
 * Mail in the Chat and Mail drawer keeps its place: one click on the page
 * shrinks the drawer, so the email being read has to be there on the way back.
 */
import { describe, expect, it, vi } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useLocation } from "react-router-dom";
import { renderScreen } from "@/test/screen-harness";
import type { Folder, Mailbox, Thread } from "@/lib/mail-api";

vi.mock("@/lib/api-client", async () => (await import("@/test/screen-harness")).apiClientMock());
vi.mock("@/lib/comms-socket", () => ({ getCommsSocket: () => ({ on: () => {}, off: () => {} }) }));
vi.mock("./thread-view", () => ({
  ThreadView: ({ thread }: { thread: { subject: string } | null }) => (thread ? <h2>Open: {thread.subject}</h2> : null),
}));

import { InboxPage } from "./index";
import { CommsSurfaceProvider } from "../drawer/comms-surface";
import { IsolatedRouter } from "../drawer/isolated-router";

const mailbox = { email_connection_id: "c1", email_address: "ops@company.cm", provider: "imap_smtp", kind: "PERSONAL", status: "CONNECTED", health: { level: "OK", reason: "" } } as Mailbox;
const inbox: Folder = { email_folder_id: "f1", email_connection_id: "c1", canonical: "INBOX", provider_path: "INBOX", display_name: "Inbox", is_syncable: true, total: 1, unread_count: 0 };
const thread = {
  email_thread_id: "t1", email_connection_id: "c1", subject: "Kribi to Douala", participants: ["buyer@kribi.cm"], last_message_at: "2026-12-22T10:00:00Z",
  message_count: 1, folder: "INBOX", stream: "HUMAN", unread_count: 0, is_starred: false, preview: "Please quote.", last_from: "buyer@kribi.cm",
  thread_key: "k1", has_attachment: false, is_vip: false,
} as Thread;

const SURFACE = { compact: true, inDrawer: true };
const PageAddress = () => <output data-testid="page">{useLocation().search}</output>;

function drawMail(entry: string, onEntry = vi.fn()) {
  renderScreen(
    <>
      <PageAddress />
      <CommsSurfaceProvider value={SURFACE}>
        <IsolatedRouter tab="mail" entry={entry} onEntry={onEntry} onSwitch={vi.fn()} onLeave={vi.fn()}>
          <InboxPage />
        </IsolatedRouter>
      </CommsSurfaceProvider>
    </>,
    {
      routes: {
        "/mail/mailboxes/mine": [mailbox],
        "/mail/folders": { folders: [inbox], streams: { HUMAN: 0, SYSTEM: 0 } },
        "/mail/threads/t1": { ...thread, messages: [] },
        "/mail/threads": [thread],
        "/me/preferences/mail": { arrange: null },
      },
    },
  );
  return onEntry;
}

describe("mail in the drawer", () => {
  it("notes the open email in the drawer's own address, not the page's", async () => {
    const onEntry = drawMail("/comms/mail");
    await userEvent.click(await screen.findByText("Kribi to Douala"));
    await waitFor(() => expect(onEntry).toHaveBeenLastCalledWith("/comms/mail?thread=t1"));
    expect(screen.getByTestId("page")).toBeEmptyDOMElement();
  });

  it("opens again on that email", async () => {
    drawMail("/comms/mail?thread=t1");
    expect(await screen.findByRole("heading", { name: "Open: Kribi to Douala" })).toBeInTheDocument();
  });
});
