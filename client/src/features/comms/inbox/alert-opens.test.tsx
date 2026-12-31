/**
 * An alert opens its email where the email is, and Drafts says how many there
 * are (owner, 31/12/2026), on the whole Mail page against a small server that
 * remembers what was read.
 *
 * Reported: pressing "Website message MSG-7E9KNTH3" opened Mail and left the
 * reader to go down to info@, open its Inbox and find the email. The next alert,
 * pressed with Mail already open, did nothing at all.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { Link, useLocation } from "react-router-dom";
import { renderScreen } from "@/test/screen-harness";
import { queryClient } from "@/lib/query-client";
import type { ThreadDetail } from "@/lib/mail-api";

type Body = Record<string, unknown>;
const net = vi.hoisted(() => ({ asked: [] as string[], sent: [] as { path: string; method: string; body: Record<string, unknown> }[] }));

vi.mock("@/lib/api-client", async () => {
  const { apiClientMock } = await import("@/test/screen-harness");
  const mock = await apiClientMock();
  return {
    ...mock,
    tenant: async (path: string, opts?: { method?: string; body?: Record<string, unknown> }) => {
      if (opts?.method && opts.method !== "GET") {
        net.sent.push({ path, method: opts.method, body: opts.body ?? {} });
        return write(path, opts.method, opts.body ?? {});
      }
      net.asked.push(path);
      return (mock.tenant as (p: string) => Promise<unknown>)(path);
    },
  };
});
vi.mock("@/lib/comms-socket", () => ({ getCommsSocket: () => ({ on: () => {}, off: () => {} }) }));
vi.mock("./thread-view", () => ({
  ThreadView: ({ thread, folder, followUp }: { thread: { subject: string } | null; folder: string; followUp: boolean }) =>
    (thread ? <h2>{`Open: ${thread.subject} in ${folder}${followUp ? ", with a follow-up" : ""}`}</h2> : null),
}));

import { InboxPage } from "./index";
import { askedIn, placeOf, withoutAsked } from "./arrive";
import { DRAFTS_EVENT } from "@/lib/drafts-changed";
import { saveDraft } from "@/lib/mail-api";

/* ── The server ───────────────────────────────────────────────────────────── */

const AT = "2026-12-31T09:00:00.000Z";
const SUPPORT = "c-support";
const INFO = "c-info";
const ADDRESS: Record<string, string> = { [SUPPORT]: "support@example.org", [INFO]: "info@example.org" };
const box = (id: string, over: Body = {}) => ({
  email_connection_id: id, email_address: ADDRESS[id], provider: "imap_smtp", kind: "SHARED",
  status: "CONNECTED", health: { level: "OK", reason: "" }, can_send: true, ...over,
});
const mail = (id: string, connection: string, subject: string, over: Body = {}) => ({
  email_thread_id: id, email_connection_id: connection, thread_key: `<${id}>`, subject,
  participants: ["client@example.com"], message_count: 1, has_attachment: false, stream: "HUMAN", is_vip: false,
  entity_ref: null, last_message_at: AT, mailbox_address: ADDRESS[connection], unread_count: 1, is_starred: false,
  preview: "Please confirm.", last_from: "client@example.com", folder: "INBOX", ...over,
});
let store: ReturnType<typeof mail>[] = [];
let mailboxes: Body[] = [];
let drafts: Body[] = [];
let outside: Body[] = [];
/** How many alerts about the email are waiting in the bell. */
let alerts = 0;

const find = (path: string) => store.find((x) => path.split("?")[0].startsWith(`/mail/threads/${x.email_thread_id}`));
async function write(path: string, method: string, body: Body): Promise<unknown> {
  const t = find(path);
  if (t && path.endsWith("/read")) {
    const messages = t.unread_count;
    t.unread_count = body.on === false ? 1 : 0;
    return { email_thread_id: t.email_thread_id, messages, is_read: body.on !== false, alerts };
  }
  if (path === "/mail/drafts") {
    const saved = { email_draft_id: `d${drafts.length + 1}`, email_connection_id: SUPPORT, subject: "", to_address: [], updated_at: AT, ...body };
    if (!body.email_draft_id) drafts.push(saved);
    return saved;
  }
  if (method === "DELETE") drafts = drafts.filter((d) => !path.endsWith(`/${d.email_draft_id}`));
  return {};
}
const ask = (path: string) => new URLSearchParams(path.split("?")[1] || "");
const list = (path: string) => {
  const q = ask(path);
  return store
    .filter((t) =>
      (!q.get("connection_id") || t.email_connection_id === q.get("connection_id"))
      && (!q.get("thread_id") || t.email_thread_id === q.get("thread_id"))
      && t.folder === (q.get("folder") || "INBOX")
      && (!q.get("stream") || t.stream === q.get("stream"))
      && (q.get("unread") !== "true" || t.unread_count > 0)
      && (!q.get("q") || t.subject.toLowerCase().includes(String(q.get("q")).toLowerCase())))
    .slice(0, Number(q.get("limit") || 50));
};
const one = (path: string) => {
  const t = find(path);
  return t && {
    ...t,
    messages: [{
      email_message_id: `m-${t.email_thread_id}`, email_thread_id: t.email_thread_id, direction: "IN", folder: t.folder,
      is_read: t.unread_count === 0, from_address: "client@example.com", to_address: [], cc_address: [], subject: t.subject, received_at: AT,
    }],
  };
};
const of = (rows: Body[], path: string) => rows.filter((d) => d.email_connection_id === ask(path).get("connection_id"));

const Address = () => <output data-testid="address">{useLocation().pathname + useLocation().search}</output>;
function openMail(path = "/comms/mail") {
  return renderScreen(
    <>
      <Link to="/comms/mail?thread=msg">The website message</Link>
      <Link to="/comms/mail?thread=southy">Southy</Link>
      <Link to={`/comms/mail?mailbox=${INFO}`}>12 more new messages</Link>
      <Address />
      <InboxPage />
    </>,
    {
      path,
      routes: {
        "/mail/mailboxes/mine": () => mailboxes,
        "/mail/unread": () => ({ all: 0, mailboxes: {} }),
        "/mail/folders": (p: string) => ({
          folders: ["INBOX", "SENT", "ARCHIVE", "TRASH"].map((canonical) => ({
            email_folder_id: `${canonical}-${ask(p).get("connection_id")}`, canonical, provider_path: canonical, unread_count: 0,
          })),
          streams: { HUMAN: 0, SYSTEM: 0 },
          drafts: of(drafts, p).length + of(outside, p).length,
        }),
        "/mail/threads": list,
        "/mail/threads/": one,
        "/mail/drafts": (p: string) => of(drafts, p),
        "/mail/server-drafts": (p: string) => of(outside, p),
        "/me/preferences/mail": { arrange: null, folded: null },
        "/mail/me": { can_view: true, mail_ai: false },
      },
    },
  );
}

const press = (name: string) => fireEvent.click(screen.getByRole("link", { name }));
const opened = (subject: string) => screen.findByRole("heading", { name: new RegExp(`^Open: ${subject}`) });
const column = () => screen.findByRole("navigation", { name: "Mail folders" });
/** The one row of the column that is open, and the mailbox it is under. */
const place = async () => {
  const [row, ...more] = within(await column()).queryAllByRole("button", { current: true });
  expect(more).toHaveLength(0);
  const group = row?.closest("div")?.previousElementSibling?.textContent ?? "";
  return `${group} ${row?.textContent ?? "nothing"}`.trim();
};
const listed = () => screen.queryAllByRole("listitem").filter((li) => store.some((t) => li.textContent?.includes(t.subject)));
const highlighted = () => listed().filter((li) => li.querySelector("[aria-current=true]") || li.matches("[aria-current=true]"));
const wasRead = (id: string) => net.sent.filter((s) => s.path === `/mail/threads/${id}/read` && s.body.on === true).length;

beforeEach(() => {
  net.asked.length = 0;
  net.sent.length = 0;
  alerts = 1;
  drafts = [];
  outside = [];
  mailboxes = [box(SUPPORT, { kind: "PERSONAL" }), box(INFO)];
  store = [
    mail("lunch", SUPPORT, "Lunch on Friday"),
    mail("msg", INFO, "Website message"),
    mail("southy", INFO, "Rates to Douala"),
  ];
});
const realMatchMedia = window.matchMedia;
afterEach(() => { window.matchMedia = realMatchMedia; vi.restoreAllMocks(); });

/* ── The alert ────────────────────────────────────────────────────────────── */

describe("an alert opens its email where the email is", () => {
  it("from anywhere: its mailbox is opened, its folder and its row are marked, and it is read", async () => {
    openMail("/comms/mail?thread=msg");
    expect(await opened("Website message")).toHaveTextContent("in INBOX");
    await waitFor(async () => expect(await place()).toBe("info@example.org Inbox"));
    await waitFor(() => expect(highlighted()).toHaveLength(1));
    expect(highlighted()[0]).toHaveTextContent("Website message");
    expect(wasRead("msg")).toBe(1);
    // Off the address, so a reload or Back does not open it again.
    expect(screen.getByTestId("address")).toHaveTextContent(/^\/comms\/mail$/);
    // The mailbox was opened for this email. Which ones they keep open is theirs to choose.
    expect(net.sent.filter((s) => s.path.startsWith("/me/preferences"))).toEqual([]);
  });

  it("with Mail already open, one after another, and the same one again", async () => {
    openMail();
    await waitFor(() => expect(listed()).toHaveLength(1));
    press("The website message");
    expect(await opened("Website message")).toBeInTheDocument();
    await waitFor(() => expect(highlighted()[0]).toHaveTextContent("Website message"));
    press("Southy");
    expect(await opened("Rates to Douala")).toBeInTheDocument();
    await waitFor(() => expect(highlighted()[0]).toHaveTextContent("Rates to Douala"));
    expect(highlighted()).toHaveLength(1);

    // Gone somewhere else since: the same alert goes back to it.
    fireEvent.click(within(await column()).getAllByRole("button", { name: /^Sent/ })[0]);
    await waitFor(() => expect(screen.queryByRole("heading", { name: /^Open:/ })).not.toBeInTheDocument());
    press("Southy");
    expect(await opened("Rates to Douala")).toHaveTextContent("in INBOX");
    await waitFor(async () => expect(await place()).toBe("info@example.org Inbox"));
  });

  it("a search or a filter that was on is taken off", async () => {
    openMail();
    await waitFor(() => expect(listed()).toHaveLength(1));
    const search = screen.getByRole("searchbox", { name: "Search mail" });
    fireEvent.change(search, { target: { value: "lunch" } });
    fireEvent.submit(screen.getByRole("search"));
    await waitFor(() => expect(net.asked.some((p) => ask(p).get("q") === "lunch")).toBe(true));
    press("The website message");
    await waitFor(() => expect(highlighted()).toHaveLength(1));
    expect(search).toHaveValue("");
    expect(listed().map((li) => li.textContent)).toHaveLength(2);
  });

  it("goes to the folder it is in now, and to Notices for an automatic one", async () => {
    store[1].folder = "ARCHIVE";
    store[2].stream = "SYSTEM";
    openMail("/comms/mail?thread=msg");
    expect(await opened("Website message")).toBeInTheDocument();
    await waitFor(async () => expect(await place()).toBe("info@example.org Archive"));
    press("Southy");
    await waitFor(async () => expect(await place()).toBe("info@example.org Notices"));
    await waitFor(() => expect(highlighted()[0]).toHaveTextContent("Rates to Douala"));
  });

  it("its row is in the list even when it is further down than the page that was read", async () => {
    store = [...Array.from({ length: 60 }, (_, i) => mail(`n${i}`, INFO, `Newer ${i}.`)), ...store];
    openMail("/comms/mail?thread=msg");
    await waitFor(() => expect(highlighted()).toHaveLength(1));
    expect(listed()).toHaveLength(51);
    expect(highlighted()[0]).toBe(listed()[50]);
    // Loading more reaches it: it is there once.
    fireEvent.click(screen.getByRole("button", { name: "Load Older" }));
    await waitFor(() => expect(listed().length).toBeGreaterThan(60));
    expect(listed().filter((li) => li.textContent?.includes("Website message"))).toHaveLength(1);
  });

  it("the alerts about it leave the bell with it, and the badge is asked for again", async () => {
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");
    openMail();
    fireEvent.click(await screen.findByText("Lunch on Friday"));
    await waitFor(() => expect(wasRead("lunch")).toBe(1));
    await waitFor(() => expect(invalidate).toHaveBeenCalledWith({ queryKey: ["tenant", "unread-counts"] }));
    // Read before, and handed over by a colleague since: that alert goes too.
    invalidate.mockClear();
    fireEvent.click(await screen.findByText("Lunch on Friday"));
    await waitFor(() => expect(wasRead("lunch")).toBe(2));
    await waitFor(() => expect(invalidate).toHaveBeenCalled());
    alerts = 0;
    invalidate.mockClear();
    fireEvent.click(await screen.findByText("Lunch on Friday"));
    await waitFor(() => expect(wasRead("lunch")).toBe(3));
    expect(invalidate).not.toHaveBeenCalled();
  });

  it("a reminder still opens it with the follow-up started, and a count opens the mailbox it counts", async () => {
    openMail("/comms/mail?thread=msg&followup=1");
    expect(await opened("Website message")).toHaveTextContent("with a follow-up");
    fireEvent.click(within(await column()).getAllByRole("button", { name: /^Sent/ })[0]);
    press("12 more new messages");
    await waitFor(async () => expect(await place()).toBe("info@example.org Inbox"));
    expect(screen.queryByRole("heading", { name: /^Open:/ })).not.toBeInTheDocument();
  });

  it("one shared from a mailbox the reader is not in opens over the list they were on", async () => {
    store.push(mail("shared", "c-payroll", "Shared with you"));
    openMail("/comms/mail?thread=shared");
    expect(await opened("Shared with you")).toBeInTheDocument();
    await waitFor(() => expect(wasRead("shared")).toBe(1));
    await waitFor(async () => expect(await place()).toBe("support@example.org Inbox"));
    expect(listed()).toHaveLength(1);
  });

  it("on a phone the two dropdowns say where it is", async () => {
    window.matchMedia = ((query: string) => ({ matches: false, media: query, addEventListener: () => {}, removeEventListener: () => {} })) as never;
    openMail("/comms/mail?thread=msg");
    await waitFor(() => expect(wasRead("msg")).toBe(1));
    await waitFor(() => expect(document.querySelector('[aria-label="Mailbox"]')).toHaveTextContent("info@example.org"));
  });
});

describe("where an email is", () => {
  const thread = (...messages: [string, string, string][]) => ({
    email_connection_id: "c1", stream: "HUMAN",
    messages: messages.map(([direction, folder, received_at]) => ({ direction, folder, received_at })),
  }) as unknown as ThreadDetail;

  it("is where the newest one written to us is, not our own answer or a draft", () => {
    expect(placeOf(thread(["IN", "ARCHIVE", "2026-12-01"], ["IN", "INBOX", "2026-12-30"], ["OUT", "SENT", "2026-12-31"], ["OUT", "DRAFTS", "2026-12-31"])))
      .toEqual({ connectionId: "c1", folder: "INBOX", stream: "HUMAN" });
    expect(placeOf(thread(["OUT", "SENT", "2026-12-31"], ["OUT", "DRAFTS", "2026-12-31"]))).toEqual({ connectionId: "c1", folder: "SENT" });
    expect(placeOf(thread())).toEqual({ connectionId: "c1", folder: "INBOX", stream: "HUMAN" });
  });

  it("leaves the rest of the address alone", () => {
    expect(askedIn("?tab=x")).toBeNull();
    expect(askedIn("?mailbox=c1&followup=1")).toEqual({ thread: null, mailbox: "c1", followUp: false });
    expect(withoutAsked("?tab=x&thread=t1&followup=1")).toBe("tab=x");
  });
});

/* ── The number beside Drafts ─────────────────────────────────────────────── */

describe("Drafts says how many there are", () => {
  const draft = (id: string, connection: string) => ({ email_draft_id: id, subject: `Draft ${id}`, email_connection_id: connection, to_address: [], updated_at: AT });
  const begunOutside = (id: string, connection: string) => ({
    email_server_draft_id: id, subject: `Outlook ${id}`, email_connection_id: connection, to_address: [], cc_address: [], attachment_names: [],
    written_in: "Outlook", saved_at: AT, status: "LIVE", continued_by: [], versions: 1, may_send: true,
  });
  const row = async () => within(await column()).findByRole("button", { name: /^Drafts/ });

  it("the ones written here and the ones written in Outlook, as many as opening it shows", async () => {
    drafts = [draft("a", SUPPORT), draft("b", INFO)];
    outside = [begunOutside("o", SUPPORT)];
    openMail();
    await waitFor(async () => expect(await row()).toHaveTextContent("Drafts2"));
    fireEvent.click(await row());
    expect(await screen.findByText("2 drafts")).toBeInTheDocument();
    expect(screen.getByText("Draft a")).toBeInTheDocument();
    expect(screen.getByText("Outlook o")).toBeInTheDocument();
    expect(screen.queryByText("Draft b")).not.toBeInTheDocument();
  });

  it("says nothing when there is none, and follows one being started and thrown away", async () => {
    openMail();
    await waitFor(async () => expect(await row()).toHaveTextContent(/^Drafts$/));
    await act(async () => { await saveDraft({ subject: "New" }); });
    await waitFor(async () => expect(await row()).toHaveTextContent("Drafts1"));
    // The saves after the first are the same draft: nothing is counted again.
    const heard = vi.fn();
    window.addEventListener(DRAFTS_EVENT, heard);
    await act(async () => { await saveDraft({ email_draft_id: "d1", subject: "New, longer" }); });
    window.removeEventListener(DRAFTS_EVENT, heard);
    expect(heard).not.toHaveBeenCalled();

    fireEvent.click(await row());
    fireEvent.click(await screen.findByRole("button", { name: "Discard" }));
    fireEvent.click(await screen.findByRole("button", { name: "Discard Draft" }));
    await waitFor(async () => expect(await row()).toHaveTextContent(/^Drafts$/));
    expect(await screen.findByText("No drafts")).toBeInTheDocument();
  });

  it("with one mailbox, and on a phone, it is the same number", async () => {
    mailboxes = [box(SUPPORT, { kind: "PERSONAL" })];
    drafts = [draft("a", SUPPORT)];
    openMail();
    await waitFor(async () => expect(await row()).toHaveTextContent("Drafts1"));
  });
});
