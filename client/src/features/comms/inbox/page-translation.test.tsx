/**
 * The mail page keeps working after the browser has translated it.
 *
 * SmartLS, 21 and 22 Dec 2026: seven Fatal faults on /comms/mail, "Failed to
 * execute 'insertBefore' on 'Node'". Staff read French and English mail in
 * Chrome, whose translator swaps the page's text for elements of its own.
 * Pressing Send then put a spinner in front of a label React no longer had,
 * and the screen came down while the email went out behind it.
 *
 * The REAL page, inside the error boundary the app draws it in; only the
 * network and the socket are faked. Each test translates the page, does what a
 * reader does, and proves the screen is still there and nothing was reported.
 */
import { afterEach, beforeEach, it, expect, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { ErrorBoundary } from "@/components/ui/error-boundary";
import { renderScreen } from "@/test/screen-harness";
import { describeTranslated, translatePage } from "@/test/page-translator";

const { net, mockReport } = vi.hoisted(() => ({
  net: { sent: [] as string[], hold: null as RegExp | null, list: null as Promise<void> | null },
  mockReport: vi.fn(),
}));

vi.mock("@/lib/api-client", async () => {
  const { apiClientMock } = await import("@/test/screen-harness");
  const mock = await apiClientMock();
  return {
    ...mock,
    tenant: (path: string, opts?: { method?: string }) => {
      if (opts?.method === "POST") net.sent.push(path);
      // Held: the button stays busy, which is the state that crashed.
      if (net.hold?.test(path)) return new Promise(() => {});
      const answer = () => (mock.tenant as (p: string) => Promise<unknown>)(path);
      // The list still on its way, until the test lets it arrive.
      return net.list && /^\/mail\/threads(\?|$)/.test(path) ? net.list.then(answer) : answer();
    },
  };
});
vi.mock("@/lib/comms-socket", () => ({
  getCommsSocket: () => ({ on: () => {}, off: () => {} }),
}));
vi.mock("@/lib/error-reporting", async (actual) => ({
  ...(await actual<typeof import("@/lib/error-reporting")>()),
  reportClientError: mockReport,
}));

import { InboxPage } from "./index";
import { DraftProvenance } from "./work/assist";
import type { AssistDraft } from "@/lib/mail-api";

const AT = "2026-12-21T09:00:00.000Z";

const conversation = (i: number) => ({
  email_thread_id: `t${i}`, email_connection_id: "c1", thread_key: `<k${i}>`,
  subject: `Demurrage ${i}`, participants: ["client@maersk.cm", "ops@company.cm"],
  message_count: 1, has_attachment: false, stream: "HUMAN", is_vip: false, entity_ref: null,
  last_message_at: AT, mailbox_address: "ops@company.cm", unread_count: 0, is_starred: false,
  preview: "Please confirm the charges.", last_from: "client@maersk.cm",
});

const message = {
  email_message_id: "m0", email_thread_id: "t0", direction: "IN", is_read: true,
  from_address: "client@maersk.cm", to_address: ["ops@company.cm"], cc_address: [],
  subject: "Demurrage 0", received_at: AT, body_policy: 1,
  body_html: '<p>Please confirm.</p><img src="https://maersk.cm/logo.png">',
};

function drawMail(conversations = 3) {
  renderScreen(
    <ErrorBoundary name="This screen">
      <InboxPage />
    </ErrorBoundary>,
    {
      routes: {
        "/mail/mailboxes/mine": [{
          email_connection_id: "c1", email_address: "ops@company.cm", provider: "imap_smtp",
          kind: "PERSONAL", status: "CONNECTED", health: { level: "OK", reason: "" },
        }],
        "/mail/folders": { folders: [], streams: { HUMAN: 3, SYSTEM: 0 } },
        "/mail/threads": Array.from({ length: conversations }, (_, i) => conversation(i)),
        "/mail/threads/t0": { ...conversation(0), messages: [message] },
      },
    },
  );
}

async function openMail() {
  drawMail();
  await screen.findByText("Demurrage 0");
}

async function openConversation() {
  fireEvent.click(screen.getByText("Demurrage 0"));
  await screen.findByRole("button", { name: "Reply" });
}

/** Let what a press started reach the page. */
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });

function expectScreenStillUp() {
  expect(screen.queryByText(/couldn't be displayed/)).not.toBeInTheDocument();
  expect(mockReport).not.toHaveBeenCalled();
}

beforeEach(() => {
  net.sent = [];
  net.hold = null;
  net.list = null;
  mockReport.mockReset();
});
afterEach(() => vi.restoreAllMocks());

describeTranslated("the mail page, translated by the browser", () => {
  it("sends a reply, once, with the screen still up", async () => {
    await openMail();
    await openConversation();
    fireEvent.click(screen.getByRole("button", { name: "Reply" }));
    const send = await screen.findByRole("button", { name: "Send" }, { timeout: 15_000 });
    await waitFor(() => expect(send).toBeEnabled());

    expect(translatePage()).toBeGreaterThan(10);
    net.hold = /\/mail\/send$/;
    fireEvent.click(send);
    await waitFor(() => expect(net.sent.filter((p) => p === "/mail/send")).toHaveLength(1));

    expectScreenStillUp();
    expect(screen.getByRole("button", { name: "Sending…" })).toBeDisabled();
  }, 30_000);

  it("remembers a sender's images", async () => {
    await openMail();
    await openConversation();
    const always = await screen.findByRole("button", { name: /^Always Show From/ });

    translatePage();
    net.hold = /./;
    fireEvent.click(always);
    await settle();

    expectScreenStillUp();
    expect(screen.getByRole("button", { name: /^Always Show From/ })).toBeDisabled();
  });

  // The crash of 22 Dec 2026, 09:57 UTC. The count reads "0 conversations" while
  // the list loads; a full page of 50 puts a "+" into it, in front of a space
  // that Edge had removed.
  it("fills a list that was still loading when the page was translated", async () => {
    let arrive = () => {};
    net.list = new Promise<void>((resolve) => { arrive = resolve; });
    drawMail(50);
    await screen.findByText("0 conversations");

    translatePage();
    arrive();
    await waitFor(() => expect(screen.queryByText("0 conversations")).not.toBeInTheDocument());

    expectScreenStillUp();
    expect(screen.getByText("50+ conversations")).toBeInTheDocument();
    expect(screen.getByText("Demurrage 49")).toBeInTheDocument();
  });

  it("ticks a conversation and says how many are ticked", async () => {
    await openMail();
    expect(screen.getByText("3 conversations")).toBeInTheDocument();

    translatePage();
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Demurrage 0" }));
    await settle();
    expectScreenStillUp();
    expect(screen.getByText("1 selected")).toBeInTheDocument();

    // The count comes before Trash, so a stale one is worse than none.
    translatePage();
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Demurrage 1" }));
    await settle();
    expect(screen.getByText("2 selected")).toBeInTheDocument();
  });

  it("names the filter just chosen, not the one it was translated with", async () => {
    await openMail();
    translatePage();
    const filter = screen.getByRole("button", { name: /^Filter/ });
    fireEvent.keyDown(filter, { key: "Enter" });
    fireEvent.click(await screen.findByRole("menuitemradio", { name: "Unread" }));
    await settle();

    expectScreenStillUp();
    expect(screen.getByText("Filter: Unread")).toBeInTheDocument();
  });

  it("says what a second draft was made from", () => {
    const draft = (labels: string[], refused: string[]): AssistDraft => ({
      draft_text: "Your invoice is due.",
      language: "en",
      sources: labels.map((label) => ({ key: label, label, module_key: "MOD-51", count: 2 })),
      withheld: refused.map((label) => ({ key: label, label, reason: "no access" })),
      fence: { ok: true, violations: [] },
    });
    const { container, rerender } = render(
      <DraftProvenance draft={draft(["Invoices", "Files"], ["Payroll", "Clients"])} />,
    );
    expect(container).toHaveTextContent("Grounded in Invoices (2) · Files (2)");
    expect(container).toHaveTextContent("Not used: Payroll (no access) · Clients (no access)");

    translatePage();
    rerender(<DraftProvenance draft={draft(["Files"], ["Clients", "Quotes"])} />);

    expect(container).toHaveTextContent("Grounded in Files (2)");
    expect(container).toHaveTextContent("Not used: Clients (no access) · Quotes (no access)");
    expect(container).not.toHaveTextContent("Payroll");
  });
});
