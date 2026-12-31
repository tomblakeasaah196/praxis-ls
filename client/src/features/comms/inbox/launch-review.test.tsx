/**
 * The mail screen as agreed with the tenant on 22/12/2026: Outlook's five
 * filters (MAI-02), a list that can be arranged and jumped through by letter
 * (MAI-03), who else received an email (MAI-01), the summary that is there when
 * a long conversation opens (MAI-11), an assistant that starts from what was
 * typed (MAI-08), and the subject that opens on the request's number (LED-05).
 */
import * as React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { axe } from "jest-axe";
import { renderScreen } from "@/test/screen-harness";
import { choose } from "@/test/choose";
import type { Folder, Mailbox, Message, Thread, ThreadDetail } from "@/lib/mail-api";

const { asked, sent } = vi.hoisted(() => ({
  asked: [] as string[],
  sent: [] as { path: string; body: Record<string, unknown> }[],
}));
const { tenantDownload } = vi.hoisted(() => ({ tenantDownload: vi.fn(async (_path: string, _name: string) => {}) }));

vi.mock("@/lib/api-client", async () => {
  const mock = await (await import("@/test/screen-harness")).apiClientMock();
  return {
    ...mock,
    tenantDownload,
    tenant: (path: string, ...rest: unknown[]) => {
      asked.push(path);
      const init = rest[0] as { method?: string; body?: Record<string, unknown> } | undefined;
      if (init?.body) sent.push({ path, body: init.body });
      return (mock.tenant as (p: string, ...r: unknown[]) => unknown)(path, ...rest);
    },
  };
});
vi.mock("@/lib/comms-socket", () => ({ getCommsSocket: () => ({ on: () => {}, off: () => {} }) }));

import { InboxPage } from "./index";
import { ThreadView } from "./thread-view";
import { ThreadList } from "./thread-list";
import { AssistToolbar } from "./work/assist";
import { forgetMailAi } from "./use-mail-ai";

const mailbox = { email_connection_id: "c1", email_address: "ops@company.cm", provider: "imap_smtp", kind: "PERSONAL", status: "CONNECTED", health: { level: "OK", reason: "" } } as Mailbox;
const inbox: Folder = { email_folder_id: "f1", email_connection_id: "c1", canonical: "INBOX", provider_path: "INBOX", display_name: "Inbox", is_syncable: true, total: 2, unread_count: 0 };

const thread = (over: Partial<Thread> = {}): Thread => ({
  email_thread_id: "t1", email_connection_id: "c1", subject: "Kribi to Douala", participants: ["buyer@kribi.cm"], last_message_at: "2026-12-22T10:00:00Z",
  message_count: 1, folder: "INBOX", stream: "HUMAN", unread_count: 0, is_starred: false, preview: "Please quote.", last_from: "buyer@kribi.cm", ...over,
}) as Thread;

const message = (over: Partial<Message> = {}): Message => ({
  email_message_id: "m1", email_thread_id: "t1", email_connection_id: "c1", direction: "IN", folder: "INBOX", from_address: "buyer@kribi.cm", from_name: "Estelle Bikai",
  to_address: ["ops@company.cm"], cc_address: [], subject: "Kribi to Douala", body_text: "Please quote.", received_at: "2026-12-22T10:00:00Z", is_read: true, ...over,
}) as Message;

const detail = (messages: Message[], over: Partial<ThreadDetail> = {}): ThreadDetail => ({ ...thread(), messages, ...over }) as ThreadDetail;

beforeEach(() => {
  asked.length = 0;
  sent.length = 0;
  forgetMailAi();
});

/** The last conversation-list request, as its query. */
const listQuery = () => {
  const hit = [...asked].reverse().find((p) => /^\/mail\/threads(\?|$)/.test(p));
  return new URLSearchParams(hit?.split("?")[1] || "");
};

describe("the conversation list, arranged", () => {
  const page = (routes: Record<string, unknown> = {}) =>
    renderScreen(<InboxPage />, {
      routes: {
        "/mail/mailboxes/mine": [mailbox],
        "/mail/folders": { folders: [inbox], streams: { HUMAN: 0, SYSTEM: 0 } },
        "/mail/threads": [thread()],
        "/me/preferences/mail": { arrange: null },
        ...routes,
      },
    });

  it("starts newest first, asking for no order at all", async () => {
    page();
    await screen.findByRole("button", { name: /By Date/ });
    await waitFor(() => expect(listQuery().get("folder")).toBe("INBOX"));
    expect(listQuery().get("sort")).toBeNull();
    expect(screen.queryByRole("combobox", { name: "Go to a Letter" })).toBeNull();
  });

  it("BY FROM asks the server for the whole folder A to Z, and remembers it for this folder", async () => {
    page();
    await userEvent.click(await screen.findByRole("button", { name: /By Date/ }));
    await userEvent.click(await screen.findByRole("menuitemradio", { name: "From" }));
    await waitFor(() => expect(listQuery().get("sort")).toBe("from"));
    expect(listQuery().get("dir")).toBe("asc");
    expect(sent.find((r) => r.path === "/me/preferences/mail")?.body).toEqual({ arrange: { INBOX: { sort: "from", dir: "asc" } } });
  });

  it("PRESS B AND IT GOES TO B, and the menu does the same for a finger", async () => {
    page({ "/me/preferences/mail": { arrange: { INBOX: { sort: "from", dir: "asc" } } } });
    const letters = await screen.findByRole("combobox", { name: "Go to a Letter" });
    await userEvent.click(document.body);
    await userEvent.keyboard("b");
    await waitFor(() => expect(listQuery().get("starts_at")).toBe("B"));
    expect(letters).toHaveValue("B");
    choose(letters, "M");
    await waitFor(() => expect(listQuery().get("starts_at")).toBe("M"));
  });

  it("a letter typed into the search is a letter, not a jump", async () => {
    page({ "/me/preferences/mail": { arrange: { INBOX: { sort: "from", dir: "asc" } } } });
    await screen.findByRole("combobox", { name: "Go to a Letter" });
    const search = screen.getAllByRole("searchbox")[0];
    await userEvent.type(search, "b");
    expect(search).toHaveValue("b");
    expect(listQuery().get("starts_at")).toBeNull();
  });

  it("OFFERS OUTLOOK'S FIVE, and Mentioned asks for the reader's own name", async () => {
    page();
    await userEvent.click(await screen.findByRole("button", { name: "Filter" }));
    const menu = await screen.findByRole("menu");
    expect(within(menu).getAllByRole("menuitemradio").map((i) => i.textContent)).toEqual(["All Mail", "Unread", "Flagged", "Mentioned", "With Attachments"]);
    await userEvent.click(within(menu).getByRole("menuitemradio", { name: "Mentioned" }));
    await waitFor(() => expect(listQuery().get("mentioned")).toBe("true"));
    // The folder is still the folder: a filter narrows it, it does not leave it.
    expect(listQuery().get("folder")).toBe("INBOX");
  });
});

describe("the name on a row", () => {
  const row = (sort: "from" | "to" | undefined, over: Partial<Thread>) =>
    render(
      <ThreadList
        threads={[thread(over)]} loading={false} activeId={null} selected={new Set()} onSelectedChange={vi.fn()} onOpen={vi.fn()} onStar={vi.fn()} onBulk={vi.fn()}
        bulkBusy={false} bulkFailures={[]} onLoadMore={vi.fn()} hasMore={false} emptyHint="" sort={sort}
      />,
    );

  it("is the one the list is arranged by, or the order reads as a fault", () => {
    const mine = { last_direction: "OUT" as const, last_sender_is_me: true, last_sender_name: "Ada Mbarga", last_from: "ops@company.cm" };
    const { unmount } = row("to", { ...mine, last_to_name: "Estelle Bikai" });
    expect(screen.getByText("To: Estelle Bikai")).toBeInTheDocument();
    unmount();
    row(undefined, mine);
    expect(screen.getByText("You")).toBeInTheDocument();
  });
});

describe("the files on an email", () => {
  const file = (id: string, filename: string) => ({ email_attachment_id: id, filename, content_type: "application/pdf", size_bytes: 1000 });

  it("SAYS WHICH ONE DID NOT OPEN, and leaves the others there to be opened", async () => {
    tenantDownload.mockImplementation(async (path: string) => {
      if (path.includes("/a1/")) throw new Error("Document not found");
    });
    renderScreen(
      <ThreadView thread={detail([message({ has_attachment: true } as Partial<Message>)])} loading={false} busy={false} onMove={vi.fn()} onStream={vi.fn()} onToggleRead={vi.fn()} onClose={vi.fn()} />,
      { routes: { "/mail/me": { can_view: true, mail_ai: false }, "/mail/thread/m1/attachments": [file("a1", "Proforma.pdf"), file("a2", "List.pdf")] } },
    );
    await userEvent.click(await screen.findByRole("button", { name: /Proforma\.pdf/ }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not open Proforma.pdf. Document not found");
    expect(screen.queryByText("Could not load the attachments on this message.")).toBeNull();

    await userEvent.click(screen.getByRole("button", { name: /List\.pdf/ }));
    await waitFor(() => expect(tenantDownload).toHaveBeenCalledWith("/mail/attachments/a2/download", "List.pdf"));
    expect(screen.getAllByRole("alert")).toHaveLength(1);

    // Tried again and opened: the line goes.
    tenantDownload.mockImplementation(async () => {});
    await userEvent.click(screen.getByRole("button", { name: /Proforma\.pdf/ }));
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  });
});

describe("who received it (MAI-01)", () => {
  const view = (thr: ThreadDetail, routes: Record<string, unknown> = {}) =>
    renderScreen(
      <ThreadView thread={thr} loading={false} busy={false} onMove={vi.fn()} onStream={vi.fn()} onToggleRead={vi.fn()} onClose={vi.fn()} />,
      { routes: { "/mail/me": { can_view: true, mail_ai: false }, ...routes } },
    );

  it("names To and Cc under the sender, by name where one is known", async () => {
    view(detail([message({ to_address: ["ops@company.cm", "New@x.cm"], cc_address: ["ceo@company.cm"] })], { names: { "ops@company.cm": "Operations", "ceo@company.cm": "The Director" } }));
    const mail = await screen.findByRole("article");
    expect(mail).toHaveTextContent("To: Operations, New@x.cm");
    expect(mail).toHaveTextContent("Cc: The Director");
    // The address behind a name is one hover away.
    expect(within(mail).getByTitle("ops@company.cm")).toBeInTheDocument();
    expect(mail).not.toHaveTextContent("Bcc");
  });

  it("shows Bcc on what we sent, and who here sent it", async () => {
    view(detail([message({ direction: "OUT", from_address: "ops@company.cm", from_name: null, origin_user_name: "Ada Mbarga", to_address: ["buyer@kribi.cm"], bcc_address: ["boss@company.cm"] })]));
    const mail = await screen.findByRole("article");
    expect(mail).toHaveTextContent("From Ada Mbarga <ops@company.cm>");
    expect(mail).toHaveTextContent("Bcc: boss@company.cm");
  });

  it("keeps a long list to one line until it is asked for", async () => {
    const { container } = view(detail([message({ cc_address: Array.from({ length: 12 }, (_, i) => `p${i}@x.cm`) })]));
    expect(screen.queryByText(/p11@x\.cm/)).toBeNull();
    await userEvent.click(await screen.findByRole("button", { name: "+7 more" }));
    expect(screen.getByText(/p11@x\.cm/)).toBeInTheDocument();
    expect(await axe(container)).toHaveNoViolations();
  });
});

describe("a long conversation opens with its summary (MAI-11)", () => {
  const long = detail(Array.from({ length: 5 }, (_, i) => message({ email_message_id: `m${i}` })));
  const open = (thr: ThreadDetail, summary: unknown) =>
    renderScreen(
      <ThreadView thread={thr} loading={false} busy={false} onMove={vi.fn()} onStream={vi.fn()} onToggleRead={vi.fn()} onClose={vi.fn()} />,
      { routes: { "/mail/me": { can_view: true, mail_ai: true }, "/mail/assist/summary": summary } },
    );

  it("with the one thing left to do, in the reader's language", async () => {
    open(long, { email_thread_id: "t1", summary: "They ask for a quotation.", next_action: "Send the quotation by 24/12.", language: "en", cached: true, message_count: 5 });
    expect(await screen.findByText("They ask for a quotation.")).toBeInTheDocument();
    expect(screen.getByText("Send the quotation by 24/12.")).toBeInTheDocument();
    expect(sent.find((r) => r.path === "/mail/assist/summary")?.body).toMatchObject({ thread_id: "t1", language: "en", asked: false });
  });

  it("a short one asks for nothing, and a notice never does", async () => {
    open(detail([message()]), { __error: { status: 500 } });
    await screen.findByRole("button", { name: "Summarise" });
    expect(sent.some((r) => r.path === "/mail/assist/summary")).toBe(false);
  });

  it("gets out of the way when the assistant cannot be reached", async () => {
    open(long, { __error: { status: 503, message: "The model is busy." } });
    await waitFor(() => expect(sent.some((r) => r.path === "/mail/assist/summary")).toBe(true));
    await waitFor(() => expect(screen.getByRole("button", { name: "Summarise" })).toBeEnabled());
    expect(screen.queryByText("The model is busy.")).toBeNull();
  });

  it("the button is grey only while a summary is on screen, and says why there is none (MAI-16)", async () => {
    open(long, { email_thread_id: "t1", not_needed: true, note: "Short enough to read as it is.", language: "en" });
    await waitFor(() => expect(sent.some((r) => r.path === "/mail/assist/summary")).toBe(true));
    const button = screen.getByRole("button", { name: "Summarise" });
    await waitFor(() => expect(button).toBeEnabled());
    expect(screen.queryByText("Short enough to read as it is.")).toBeNull();
    await userEvent.click(button);
    expect(await screen.findByText("Short enough to read as it is.")).toBeInTheDocument();
    expect(button).toBeDisabled();
    await userEvent.click(screen.getByRole("button", { name: "Hide" }));
    expect(button).toBeEnabled();
  });

  describe("where the company has switched that off (MLB-06)", () => {
    const summary = { email_thread_id: "t1", summary: "They ask for a quotation.", next_action: null, language: "en", cached: false, message_count: 5 };

    it("nothing is asked until somebody presses Summarise", async () => {
      renderScreen(
        <ThreadView thread={long} loading={false} busy={false} onMove={vi.fn()} onStream={vi.fn()} onToggleRead={vi.fn()} onClose={vi.fn()} />,
        { routes: { "/mail/me": { can_view: true, mail_ai: true, mail_auto_summary: false }, "/mail/assist/summary": summary } },
      );
      const button = await screen.findByRole("button", { name: "Summarise" });
      expect(button).toBeEnabled();
      expect(screen.queryByText("They ask for a quotation.")).toBeNull();
      expect(sent.some((r) => r.path === "/mail/assist/summary")).toBe(false);

      await userEvent.click(button);
      expect(await screen.findByText("They ask for a quotation.")).toBeInTheDocument();
      // The server is told somebody pressed: it makes none for a screen that opens by itself.
      expect(sent.filter((r) => r.path === "/mail/assist/summary").map((r) => r.body.asked)).toEqual([true]);
    });
  });
});

describe("the assistant starts from what was already said (MAI-08)", () => {
  it("sends the typed message as what to say, not only the email being answered", async () => {
    renderScreen(<AssistToolbar threadId="t1" getText={() => "Tell them Friday, not Thursday."} setText={vi.fn()} getSubject={() => ""} />, {
      routes: { "/mail/assist/draft": { draft_text: "Dear Sir or Madam,", language: "en" } },
    });
    await userEvent.click(screen.getByRole("button", { name: "Draft a Reply" }));
    await waitFor(() => expect(sent.find((r) => r.path === "/mail/assist/draft")?.body.instruction).toBe("Tell them Friday, not Thursday."));
  });

  it("drafts the follow-up by itself when the 48-hour reminder opened it, once", async () => {
    const setText = vi.fn();
    renderScreen(<React.StrictMode><AssistToolbar threadId="t1" getText={() => ""} setText={setText} getSubject={() => ""} draftAs="followup" /></React.StrictMode>, {
      routes: { "/mail/assist/draft": { draft_text: "We write further to our email.", language: "en" } },
    });
    await waitFor(() => expect(setText).toHaveBeenCalled());
    const drafts = sent.filter((r) => r.path === "/mail/assist/draft");
    expect(drafts).toHaveLength(1);
    expect(drafts[0].body).toMatchObject({ thread_id: "t1", tone: "followup" });
  });
});
