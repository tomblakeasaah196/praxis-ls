/**
 * THE INBOX OPENS ON A MAILBOX, NOT ON NOTHING.
 *
 * ── THE DEFECT ──────────────────────────────────────────────────────────────
 *
 * The rail is mailbox-scoped: `listFolders` fails closed without a connection
 * id, and folders, their unread counts and the two stream totals all belong to
 * ONE connection. But the page opened with `{ folder: "INBOX", stream:
 * "HUMAN" }` and no mailbox, called `/mail/folders` with no `connection_id`,
 * got an empty list back, and drew:
 *
 *     FOLDERS
 *     No folders yet — sync the mailbox to discover them.
 *
 * over a mailbox that had synced perfectly well and was showing five
 * conversations three inches to the right. The only control that could set a
 * mailbox was the picker in the rail, and that picker renders only for people
 * with two or more — so someone with a single mailbox, which is most people,
 * could never leave that state. The two halves of the bug each hid the other:
 * the empty rail looked like a sync problem, and the sync was fine.
 *
 * ── WHAT IS PINNED HERE ─────────────────────────────────────────────────────
 *
 *   1. The first render already names a mailbox — the person's primary one —
 *      and the folder call carries it.
 *   2. With several mailboxes it is the DEFAULT one, and the others are on the
 *      column beside it (MLB-03; `mailboxes.test.tsx` has the rest of that).
 *   3. The conversation list follows the same mailbox as the rail, so the
 *      counts beside the folders describe the rows next to them.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderScreen } from "@/test/screen-harness";
import type { Folder, Mailbox } from "@/lib/mail-api";

/**
 * Every path the screen asked for. The fixture map matches on the path WITHOUT
 * its query string, so the fixtures alone cannot tell whether the request
 * carried a mailbox — which is the whole question here.
 *
 * `vi.hoisted` because `vi.mock` factories are lifted above the imports: a
 * plain `const` above would not exist yet when the factory runs.
 */
const { asked, sent } = vi.hoisted(() => ({
  asked: [] as string[],
  /** Every request that carried a body, with it: what a write actually said. */
  sent: [] as { path: string; body: unknown }[],
}));

vi.mock("@/lib/api-client", async () => {
  const { apiClientMock } = await import("@/test/screen-harness");
  const mock = await apiClientMock();
  return {
    ...mock,
    tenant: (path: string, ...rest: unknown[]) => {
      asked.push(path);
      const opts = rest[0] as { body?: unknown } | undefined;
      if (opts && opts.body !== undefined) sent.push({ path, body: opts.body });
      return (mock.tenant as (p: string, ...r: unknown[]) => unknown)(path, ...rest);
    },
  };
});

// The inbox subscribes to the tenant socket for `mail:new`; a silent stub keeps
// the test free of socket.io without touching the component under test.
vi.mock("@/lib/comms-socket", () => ({
  getCommsSocket: () => ({ on: () => {}, off: () => {} }),
}));

import { InboxPage } from "./index";

const mailbox = (over: Partial<Mailbox> = {}): Mailbox =>
  ({
    email_connection_id: "c1",
    email_address: "ops@company.cm",
    provider: "imap_smtp",
    kind: "PERSONAL",
    status: "CONNECTED",
    health: { level: "OK", reason: "Syncing normally" },
    ...over,
  }) as Mailbox;

const inboxFolder: Folder = {
  email_folder_id: "f1",
  email_connection_id: "c1",
  canonical: "INBOX",
  provider_path: "INBOX",
  display_name: "Inbox",
  is_syncable: true,
  total: 12,
  unread_count: 3,
};

function renderInbox(mailboxes: Mailbox[]) {
  return renderScreen(<InboxPage />, {
    routes: {
      "/mail/mailboxes/mine": mailboxes,
      "/mail/folders": { folders: [inboxFolder], streams: { HUMAN: 3, SYSTEM: 0 } },
      "/mail/threads": [],
    },
  });
}

/** The connection id on the last request to a given endpoint. */
const askedFor = (endpoint: string) => {
  const hit = [...asked].reverse().find((p) => p.startsWith(endpoint));
  return hit ? new URLSearchParams(hit.split("?")[1] || "").get("connection_id") : null;
};

/** Unfold a mailbox in the column, once what this person folds has been read. */
async function openMailbox(address: string) {
  await waitFor(() => expect(document.querySelector('nav [aria-expanded="true"]')).not.toBeNull());
  await userEvent.click(screen.getByRole("button", { name: address }));
}

beforeEach(() => {
  asked.length = 0;
  sent.length = 0;
});

describe("the inbox is always pointed at a mailbox", () => {
  it("asks for the folders of the person's own mailbox, without being told to", async () => {
    renderInbox([mailbox()]);
    await waitFor(() => expect(askedFor("/mail/folders")).toBe("c1"));
  });

  it("SHOWS THE FOLDERS. The empty rail was the bug, not the mailbox", async () => {
    renderInbox([mailbox()]);
    const nav = await screen.findByRole("navigation", { name: "Mail folders" });
    // Both halves, in one test, because the fixture map answers `/mail/folders`
    // whatever the query says — so "a folder is drawn" alone would pass on the
    // broken screen, which asked for no mailbox and was answered with nothing.
    // What the user saw was the empty state; what caused it was the missing id.
    await waitFor(() => expect(askedFor("/mail/folders")).toBe("c1"));
    expect(await within(nav).findByRole("button", { name: /Inbox/ })).toBeInTheDocument();
    expect(
      screen.queryByText("No folders yet — sync the mailbox to discover them."),
    ).not.toBeInTheDocument();
  });

  it("does not ask someone with one mailbox to choose it", async () => {
    renderInbox([mailbox()]);
    await screen.findByRole("navigation", { name: "Mail folders" });
    expect(screen.queryByLabelText("Mailbox")).not.toBeInTheDocument();
  });

  it("opens on the DEFAULT mailbox when there are several, and keeps the rest reachable", async () => {
    renderInbox([
      mailbox({ email_connection_id: "c1", email_address: "ops@company.cm", kind: "SHARED" }),
      mailbox({
        email_connection_id: "c2",
        email_address: "me@company.cm",
        kind: "SHARED",
        is_default: true,
      }),
    ]);
    await waitFor(() => expect(askedFor("/mail/folders")).toBe("c2"));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "me@company.cm" })).toHaveAttribute("aria-expanded", "true"),
    );
    expect(screen.getByRole("button", { name: "ops@company.cm" })).toHaveAttribute("aria-expanded", "false");
    expect(askedFor("/mail/threads")).toBe("c2");
  });

  it("says nothing about folders while it is still finding out which mailbox", async () => {
    // "No folders yet — sync the mailbox to discover them" is a claim about a
    // particular mailbox. Before the mailbox list lands there is no mailbox to
    // make it about, and flashing it for half a second on every load is the
    // same wrong sentence the bug showed permanently.
    renderScreen(<InboxPage />, { pending: true });
    expect(
      screen.queryByText("No folders yet — sync the mailbox to discover them."),
    ).not.toBeInTheDocument();
  });

  it("follows the person to the mailbox they pick", async () => {
    renderInbox([
      mailbox({ email_connection_id: "c1", email_address: "ops@company.cm", is_default: true }),
      mailbox({ email_connection_id: "c2", email_address: "billing@company.cm", kind: "SHARED" }),
    ]);
    await openMailbox("billing@company.cm");
    await waitFor(() => expect(askedFor("/mail/folders")).toBe("c2"));
    await userEvent.click(screen.getAllByRole("button", { name: /^Inbox/ }).at(-1) as HTMLElement);
    await waitFor(() => expect(askedFor("/mail/threads")).toBe("c2"));
  });

  it("lists the conversations OF THAT MAILBOX — the rail's counts describe the rows beside them", async () => {
    renderInbox([mailbox()]);
    await waitFor(() => expect(askedFor("/mail/threads")).toBe("c1"));
  });
});

/* ── Empty Trash empties the mailbox on screen (Smart Comms audit M1) ──────────
 *
 * The request carried only `{ folder }`, and the server emptied that folder in
 * every mailbox the person could open, shared ones too, while the screen showed
 * one. The question now names the mailbox and the request carries it. */
describe("Empty Trash", () => {
  const trashFolder: Folder = { ...inboxFolder, email_folder_id: "f9", canonical: "TRASH", provider_path: "Trash", display_name: "Trash" };
  const trashed = {
    email_thread_id: "t1", email_connection_id: "c2", thread_key: "<r>", subject: "Old", participants: ["a@b.cm"],
    message_count: 1, has_attachment: false, stream: "HUMAN", is_vip: false, entity_ref: null,
    last_message_at: new Date().toISOString(), mailbox_address: "billing@company.cm", unread_count: 0, is_starred: false,
  };

  it("names the mailbox in the question and sends it with the request", async () => {
    renderScreen(<InboxPage />, {
      routes: {
        "/mail/mailboxes/mine": [
          mailbox({ email_connection_id: "c1", email_address: "ops@company.cm", is_default: true }),
          mailbox({ email_connection_id: "c2", email_address: "billing@company.cm", kind: "SHARED" }),
        ],
        "/mail/folders": { folders: [inboxFolder, trashFolder], streams: { HUMAN: 0, SYSTEM: 0 } },
        "/mail/threads": [trashed],
        "/mail/folders/empty": { folder: "TRASH", connection_id: "c2", threads: 1, threads_deleted: 1, deleted: 1, retained_archived: 0, failed: [] },
      },
    });
    await openMailbox("billing@company.cm");
    await waitFor(() => expect(screen.getAllByRole("button", { name: /^Trash/ })).toHaveLength(2));
    await userEvent.click(screen.getAllByRole("button", { name: /^Trash/ })[1]);
    await userEvent.click(await screen.findByRole("button", { name: "Empty Trash" }));
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent("Empty Trash for billing@company.cm?");
    await userEvent.click(within(dialog).getByRole("button", { name: "Empty Trash" }));
    await waitFor(() =>
      expect(sent.find((r) => r.path === "/mail/folders/empty")?.body).toEqual({ folder: "TRASH", connection_id: "c2" }),
    );
    expect(await screen.findByText("1 conversation deleted.")).toBeInTheDocument();
  });
});
