/**
 * Several mailboxes in one column, and All Unread (year-end review, MLB-03 and
 * MLB-04), on the whole Mail page against a small server that remembers what was
 * read and moved.
 *
 * What it holds down, in the order somebody would meet it: every mailbox and
 * what waits in it is on screen without choosing one; what a person folds is
 * theirs and is remembered; All Unread holds the unread mail of all of them and
 * says which address each was sent to; an opened email stays under the reader's
 * hand; and a reply leaves from the address the client wrote to.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { axe } from "jest-axe";
import { choose, optionsOf } from "@/test/choose";
import { renderScreen } from "@/test/screen-harness";

type Body = Record<string, unknown>;
const net = vi.hoisted(() => ({
  asked: [] as string[],
  sent: [] as { path: string; method: string; body: Record<string, unknown> }[],
  live: {} as Record<string, () => void>,
}));

vi.mock("@/lib/api-client", async () => {
  const { apiClientMock } = await import("@/test/screen-harness");
  const mock = await apiClientMock();
  return {
    ...mock,
    tenant: async (path: string, opts?: { method?: string; body?: Record<string, unknown> }) => {
      if (opts?.method && opts.method !== "GET") {
        net.sent.push({ path, method: opts.method, body: opts.body ?? {} });
        answerWrite(path, opts.body ?? {});
      } else net.asked.push(path);
      return (mock.tenant as (p: string) => Promise<unknown>)(path);
    },
  };
});
vi.mock("@/lib/comms-socket", () => ({
  getCommsSocket: () => ({
    on: (name: string, fn: () => void) => { net.live[name] = fn; },
    off: () => {},
  }),
}));

import { InboxPage } from "./index";

/* ── The server ───────────────────────────────────────────────────────────── */

const AT = "2026-12-21T09:00:00.000Z";
const OWN = "00000000-0000-4000-8000-000000000001";
const SALES = "00000000-0000-4000-8000-000000000002";
const OPS = "00000000-0000-4000-8000-000000000003";
const ADDRESS: Record<string, string> = { [OWN]: "ada@example.org", [SALES]: "sales@example.org", [OPS]: "ops@example.org" };

const box = (id: string, over: Body = {}) => ({
  email_connection_id: id, email_address: ADDRESS[id], provider: "imap_smtp", kind: "SHARED",
  status: "CONNECTED", health: { level: "OK", reason: "" }, can_send: true, ...over,
});
const mail = (id: string, connection: string, subject: string, over: Body = {}) => ({
  email_thread_id: id, email_connection_id: connection, thread_key: `<${id}>`, subject,
  participants: ["client@example.com", ADDRESS[connection]], message_count: 1, has_attachment: false,
  stream: "HUMAN", is_vip: false, entity_ref: null, last_message_at: AT, mailbox_address: ADDRESS[connection],
  unread_count: 1, is_starred: false, preview: "Please confirm.", last_from: "client@example.com", folder: "INBOX", ...over,
});
type Mail = ReturnType<typeof mail>;
let store: Mail[] = [];
let mailboxes: Body[] = [];
let folded: Record<string, boolean> | null = null;
let drafts: Body[] = [];

const unreadIn = (id: string, stream: string) =>
  store.filter((t) => t.email_connection_id === id && t.folder === "INBOX" && t.stream === stream && t.unread_count > 0).length;

function answerWrite(path: string, body: Record<string, unknown>) {
  const [, id, verb] = path.match(/^\/mail\/threads\/([^/]+)\/(\w+)$/) ?? [];
  const t = store.find((x) => x.email_thread_id === id);
  if (t && verb === "read") t.unread_count = body.on === false ? 1 : 0;
  if (t && verb === "move") t.folder = String(body.folder);
}

const list = (path: string) => {
  const q = new URLSearchParams(path.split("?")[1] || "");
  return store.filter((t) =>
    (!q.get("connection_id") || t.email_connection_id === q.get("connection_id"))
    && t.folder === (q.get("folder") || "INBOX")
    && (!q.get("stream") || t.stream === q.get("stream"))
    && (q.get("unread") !== "true" || t.unread_count > 0));
};
const one = (path: string) => {
  const t = store.find((x) => path.startsWith(`/mail/threads/${x.email_thread_id}`));
  return t && {
    ...t,
    messages: [{
      email_message_id: `m-${t.email_thread_id}`, email_thread_id: t.email_thread_id, direction: "IN", is_read: true,
      from_address: "client@example.com", to_address: [t.mailbox_address], cc_address: [], subject: t.subject,
      received_at: AT, body_policy: 1, body_html: "<p>Please confirm the charges.</p>", body_text: "Please confirm the charges.",
    }],
  };
};

function openMail() {
  return renderScreen(<InboxPage />, {
    path: "/comms/mail",
    routes: {
      "/mail/mailboxes/mine": mailboxes,
      "/mail/unread": () => ({
        all: mailboxes.reduce((n, m) => n + unreadIn(String(m.email_connection_id), "HUMAN"), 0),
        mailboxes: Object.fromEntries(mailboxes.map((m) => {
          const id = String(m.email_connection_id);
          return [id, { HUMAN: unreadIn(id, "HUMAN"), SYSTEM: unreadIn(id, "SYSTEM") }];
        })),
      }),
      "/mail/folders": (path: string) => {
        const id = new URLSearchParams(path.split("?")[1]).get("connection_id") as string;
        const folder = (canonical: string) => ({
          email_folder_id: `${canonical}-${id}`, email_connection_id: id, canonical, provider_path: canonical, unread_count: 0,
        });
        return { folders: ["INBOX", "SENT", "TRASH"].map(folder), streams: { HUMAN: unreadIn(id, "HUMAN"), SYSTEM: unreadIn(id, "SYSTEM") } };
      },
      "/mail/threads": list,
      "/mail/threads/": one,
      // As the server does: one with no mailbox is with the reader's own.
      "/mail/drafts": (path: string) => {
        const id = new URLSearchParams(path.split("?")[1]).get("connection_id");
        return drafts.filter((d) => (d.email_connection_id ?? OWN) === id);
      },
      "/me/preferences/mail": () => ({ arrange: null, folded }),
      "/mail/me": { can_view: true, mail_ai: false },
    },
  });
}

const column = () => screen.findByRole("navigation", { name: "Mail folders" });
const group = (address: string) => screen.findByRole("button", { name: new RegExp(`^${address}`) });
const allUnread = () => screen.findByRole("button", { name: /^All Unread/ });
/** The conversations on screen, by subject, top to bottom. */
const subjects = () => {
  const known = store.map((t) => t.subject);
  return screen.queryAllByRole("listitem").map((li) => known.find((s) => li.textContent?.includes(s))).filter(Boolean);
};
const asked = (start: string) => net.asked.filter((p) => p.startsWith(start));
/** New mail arrived: everything on screen is read again. */
const newMail = () => act(async () => { net.live["mail:new"](); await new Promise((r) => setTimeout(r, 0)); });

beforeEach(() => {
  net.asked.length = 0;
  net.sent.length = 0;
  folded = null;
  drafts = [];
  mailboxes = [box(OWN, { kind: "PERSONAL" }), box(SALES), box(OPS)];
  store = [
    mail("own-1", OWN, "Lunch on Friday"),
    mail("sales-1", SALES, "Quotation for Kribi"),
    mail("sales-2", SALES, "Rates to Douala"),
    mail("sales-3", SALES, "Already answered", { unread_count: 0 }),
    mail("ops-notice", OPS, "Arrival notice", { stream: "SYSTEM" }),
    mail("ops-spam", OPS, "You have won", { folder: "SPAM" }),
  ];
});
const realMatchMedia = window.matchMedia;
afterEach(() => { window.matchMedia = realMatchMedia; });

/* ── MLB-03 ───────────────────────────────────────────────────────────────── */

describe("every mailbox is a group in the left column", () => {
  it("shows them all with what is unread in each, their own open and the others folded", async () => {
    openMail();
    await waitFor(async () => expect(await group(ADDRESS[OWN])).toHaveAttribute("aria-expanded", "true"));
    expect(screen.queryByLabelText("Mailbox")).not.toBeInTheDocument();
    const sales = await group(ADDRESS[SALES]);
    expect(sales).toHaveAttribute("aria-expanded", "false");
    await waitFor(() => expect(sales).toHaveTextContent("2"));
    expect(sales).toHaveAccessibleName(`${ADDRESS[SALES]}, 2 unread`);
    // Notices are not counted beside the address: they are not somebody waiting.
    expect(await group(ADDRESS[OPS])).toHaveAccessibleName(ADDRESS[OPS]);
  });

  it("counts them in ONE request, and asks for a mailbox's folders only when it is opened", async () => {
    openMail();
    await within(await column()).findByRole("button", { name: /^Sent/ });
    expect(asked("/mail/unread")).toHaveLength(1);
    expect(asked("/mail/folders")).toEqual([`/mail/folders?connection_id=${OWN}`]);
    fireEvent.click(await group(ADDRESS[SALES]));
    await waitFor(() => expect(asked("/mail/folders")).toContain(`/mail/folders?connection_id=${SALES}`));
    expect(asked("/mail/folders").join()).not.toContain(OPS);
  });

  it("opens a list of the mailbox it is under", async () => {
    openMail();
    fireEvent.click(await group(ADDRESS[SALES]));
    const sales = document.getElementById((await group(ADDRESS[SALES])).getAttribute("aria-controls") as string) as HTMLElement;
    fireEvent.click(within(sales).getByRole("button", { name: /^Inbox/ }));
    await waitFor(() => expect(subjects()).toEqual(["Quotation for Kribi", "Rates to Douala", "Already answered"]));
    expect(within(sales).getByRole("button", { name: /^Inbox/ })).toHaveAttribute("aria-current", "true");
    // One place is open, and it is not the Inbox of the other group as well.
    expect(within(await column()).getAllByRole("button", { current: true })).toHaveLength(1);
  });

  it("remembers what they fold, for them", async () => {
    openMail();
    await waitFor(async () => expect(await group(ADDRESS[OWN])).toHaveAttribute("aria-expanded", "true"));
    fireEvent.click(await group(ADDRESS[OWN]));
    expect(await group(ADDRESS[OWN])).toHaveAttribute("aria-expanded", "false");
    await waitFor(() => expect(net.sent).toContainEqual({ path: "/me/preferences/mail", method: "PUT", body: { folded: { [OWN]: true } } }));
  });

  it("opens as they left it", async () => {
    folded = { [OWN]: true, [OPS]: false };
    openMail();
    await waitFor(async () => expect(await group(ADDRESS[OPS])).toHaveAttribute("aria-expanded", "true"));
    expect(await group(ADDRESS[OWN])).toHaveAttribute("aria-expanded", "false");
    expect(asked("/mail/folders").join()).not.toContain(OWN);
  });

  it("shows under each mailbox its own drafts, and one with no mailbox under their own", async () => {
    const draft = (id: string, subject: string, connection: string | null) => ({
      email_draft_id: id, subject, email_connection_id: connection, to_address: [], updated_at: AT,
    });
    drafts = [draft("d1", "For a client", SALES), draft("d2", "For a friend", OWN), draft("d3", "Not decided yet", null)];
    openMail();
    fireEvent.click(await within(await column()).findByRole("button", { name: "Drafts" }));
    expect(await screen.findByText("For a friend")).toBeInTheDocument();
    expect(screen.getByText("Not decided yet")).toBeInTheDocument();
    expect(screen.queryByText("For a client")).not.toBeInTheDocument();
  });

  it("draws nothing until it knows how many there are, so no row is swapped under a press", () => {
    openMail();
    expect(within(screen.getByRole("navigation", { name: "Mail folders" })).queryAllByRole("button")).toHaveLength(0);
  });

  it("with one mailbox there is no group, no All Unread and no extra request", async () => {
    mailboxes = [box(OWN, { kind: "PERSONAL" })];
    openMail();
    const nav = await column();
    await within(nav).findByRole("button", { name: /^Sent/ });
    expect(nav.querySelector("[aria-expanded]")).toBeNull();
    expect(screen.queryByRole("button", { name: /^All Unread/ })).not.toBeInTheDocument();
    expect(asked("/mail/unread")).toHaveLength(0);
  });

  it("has no accessibility violations", async () => {
    openMail();
    await within(await column()).findByRole("button", { name: /^Sent/ });
    expect(await axe(await column())).toHaveNoViolations();
  });
});

/* ── MLB-04 ───────────────────────────────────────────────────────────────── */

describe("All Unread", () => {
  const openAllUnread = async () => {
    openMail();
    fireEvent.click(await allUnread());
    await waitFor(() => expect(subjects()).toEqual(["Lunch on Friday", "Quotation for Kribi", "Rates to Douala"]));
  };

  it("lists what people sent to every address, unread, and says to which", async () => {
    await openAllUnread();
    const query = new URLSearchParams(asked("/mail/threads?").at(-1)?.split("?")[1]);
    expect(Object.fromEntries(query)).toMatchObject({ folder: "INBOX", stream: "HUMAN", unread: "true" });
    expect(query.has("connection_id")).toBe(false);
    expect(screen.getAllByText(`To: ${ADDRESS[SALES]}`)).toHaveLength(2);
    expect(screen.getByText(`To: ${ADDRESS[OWN]}`)).toBeInTheDocument();
    expect(await allUnread()).toHaveAttribute("aria-current", "true");
  });

  it("the number on the button is the number of rows", async () => {
    await openAllUnread();
    expect((await allUnread()).textContent).toBe("All Unread3");
    expect(subjects()).toHaveLength(3);
  });

  it("an opened email stays in its place while mail arrives, and goes when the list is opened again", async () => {
    await openAllUnread();
    fireEvent.click(screen.getByText("Quotation for Kribi"));
    await waitFor(() => expect(net.sent.some((s) => s.path === "/mail/threads/sales-1/read")).toBe(true));
    store.unshift(mail("ops-1", OPS, "Truck is late"));
    await newMail();
    await waitFor(() => expect(subjects()).toEqual(["Truck is late", "Lunch on Friday", "Quotation for Kribi", "Rates to Douala"]));
    // Three are still to read: the one kept for its reader is not counted.
    await waitFor(async () => expect(await allUnread()).toHaveTextContent("3"));
    fireEvent.click(await allUnread());
    await waitFor(() => expect(subjects()).toEqual(["Truck is late", "Lunch on Friday", "Rates to Douala"]));
  });

  it("an email moved away leaves the list, opened or not", async () => {
    await openAllUnread();
    fireEvent.click(screen.getByText("Rates to Douala"));
    fireEvent.click(await screen.findByRole("button", { name: "Archive" }));
    await waitFor(() => expect(subjects()).toEqual(["Lunch on Friday", "Quotation for Kribi"]));
  });

  it.each([
    ["Quotation for Kribi", SALES],
    ["Lunch on Friday", OWN],
  ])("A REPLY LEAVES FROM THE ADDRESS IT WAS SENT TO (%s)", async (subject, from) => {
    await openAllUnread();
    // Another address's email first, with a reply begun and left: nothing of it follows.
    const other = subject === "Lunch on Friday" ? "Quotation for Kribi" : "Lunch on Friday";
    fireEvent.click(screen.getByText(other));
    fireEvent.click(await screen.findByRole("button", { name: "Reply" }));
    await screen.findByRole("button", { name: "Send" }, { timeout: 15_000 });

    fireEvent.click(screen.getByText(subject, { selector: "li *" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Send" })).not.toBeInTheDocument());
    fireEvent.click(await screen.findByRole("button", { name: "Reply" }));
    const send = await screen.findByRole("button", { name: "Send" }, { timeout: 15_000 });
    await waitFor(() => expect(send).toBeEnabled());
    fireEvent.click(send);
    await waitFor(() => expect(net.sent.filter((s) => s.path === "/mail/send")).toHaveLength(1));
    expect(net.sent.find((s) => s.path === "/mail/send")?.body).toMatchObject({ connectionId: from, to: ["client@example.com"] });
  }, 40_000);

  it("is the first choice of the phone's list of mailboxes", async () => {
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: false, media: query, addEventListener: vi.fn(), removeEventListener: vi.fn(), addListener: vi.fn(), removeListener: vi.fn(),
    })) as unknown as typeof window.matchMedia;
    openMail();
    const picker = await screen.findByLabelText("Mailbox");
    await waitFor(() => expect(optionsOf(picker)[0]).toBe("All Unread · 3"));
    expect(optionsOf(picker).slice(1)).toEqual([ADDRESS[OWN], ADDRESS[SALES], ADDRESS[OPS]]);
    choose(picker, "ALL_UNREAD");
    await waitFor(() => expect(subjects()).toEqual(["Lunch on Friday", "Quotation for Kribi", "Rates to Douala"]));
    expect(screen.queryByLabelText("Folder")).not.toBeInTheDocument();
    choose(screen.getByLabelText("Mailbox"), SALES);
    await waitFor(() => expect(subjects()).toContain("Already answered"));
    expect(screen.getByLabelText("Folder")).toBeInTheDocument();
  });
});
