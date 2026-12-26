/**
 * Print and Authenticate, the dialog (owner request, 24/12/2026).
 *
 * What it must never do is certify something other than what is on screen, or
 * offer to certify what the system would refuse. Both are held here: the button
 * follows the messages picked and the check, and a new date drops the old pick
 * at once (the old day's messages used to be picked from for a moment).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { CertificateSummary, PickMessage } from "@/lib/certificate-api";

const fx = vi.hoisted(() => ({
  days: {} as Record<string, unknown[]>,
  summary: null as unknown,
  issued: [] as unknown[],
  downloads: [] as string[],
  shelf: { certificates: [], companies: [] } as { certificates: unknown[]; companies: unknown[] },
  fail: null as string | null,
  only: null as "en" | "fr" | null,
}));

const made = {
  certificate_id: "k1", number: "CONV-2026-ABC123", conversation_name: "Awa", language: "en", period_from: "2026-12-22T07:41:00Z",
  period_to: "2026-12-22T17:00:00Z", message_count: 2, created_at: "2026-12-24T10:00:00Z", file_name: "Certified conversation CONV-2026-ABC123.pdf",
};

vi.mock("@/components/ui/toast", () => ({ useToast: () => ({ success: vi.fn(), error: vi.fn(), info: vi.fn() }) }));
vi.mock("@/lib/paper-languages", () => ({ usePaperLanguage: () => ({ only: fx.only, languages: fx.only ? [fx.only] : ["en", "fr"] }) }));
vi.mock("@/lib/certificate-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/certificate-api")>()),
  sourceKey: () => "g1",
  messagesOfDay: vi.fn(async (_s: unknown, since: string) => {
    const d = new Date(since);
    const messages = fx.days[`${d.getMonth() + 1}/${d.getDate()}`] || [];
    return { messages, more: false, nearest_before: messages.length ? null : new Date(2026, 11, 22, 18).toISOString(), nearest_after: null };
  }),
  certificateSummary: vi.fn(async () => fx.summary),
  myCertificates: vi.fn(async () => fx.shelf),
  issueCertificate: vi.fn(async (_s: unknown, body: unknown) => {
    if (fx.fail) throw new Error(fx.fail);
    fx.issued.push(body);
    return made;
  }),
  downloadCertificate: vi.fn(async (_s: unknown, c: { number: string }) => void fx.downloads.push(c.number)),
}));

import { CertifyDialog } from "./certify-dialog";

const msg = (id: string, h: number, m: number, over: Partial<PickMessage> = {}): PickMessage => ({
  message_id: id, created_at: new Date(2026, 11, 22, h, m).toISOString(), author: "Awa", side: "STAFF", text: `text of ${id}`, deleted: false, files: [], has_location: false, ...over,
});
const summary = (over: Partial<CertificateSummary> = {}): CertificateSummary => ({
  counts: { messages: 2, photos: 1, voice: 0, videos: 0, files: 0, records: 0, calls: 1, edited: 0, deleted: 0, older: 0 },
  voice_to_write: 0, problems: [], problem_count: 0, over: [], ...over,
});

function open() {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <CertifyDialog source={{ kind: "CHAT", groupId: "g1" }} name="Awa Ndongo" lastAt={new Date(2026, 11, 22, 18).toISOString()} onClose={() => undefined} />
    </QueryClientProvider>,
  );
  return userEvent.setup();
}
const print = () => screen.getByRole("button", { name: "Print and Authenticate" });
const list = (name: string) => screen.getByRole("radiogroup", { name });
const type = (label: string, value: string) => {
  const box = screen.getByLabelText(label);
  fireEvent.change(box, { target: { value } });
  fireEvent.blur(box);
};

beforeEach(() => {
  fx.only = null;
  fx.days = { "12/22": [msg("a", 8, 41), msg("b", 9, 10, { text: null, deleted: true }), msg("c", 18, 0)] };
  fx.summary = summary();
  fx.issued = [];
  fx.downloads = [];
  fx.shelf = { certificates: [], companies: [{ entity_id: "e1", name: "Demo Transit" }] };
  fx.fail = null;
});

describe("Print and Authenticate", () => {
  it("starts on the day of the last message, says what will be printed, then prints and downloads it", async () => {
    const user = open();
    expect(await screen.findByText("2 messages, 1 photo, 1 call")).toBeInTheDocument();
    expect(within(list("First message")).getByRole("radio", { checked: true }).closest("label")).toHaveTextContent("text of a");
    expect(within(list("Last message")).getByRole("radio", { checked: true }).closest("label")).toHaveTextContent("text of c");
    await user.click(print());
    expect(await screen.findByText(/CONV-2026-ABC123 is certified by the system/)).toBeInTheDocument();
    expect(fx.issued).toEqual([{ from_message_id: "a", to_message_id: "c", language: "en", entity_id: null }]);
    expect(fx.downloads).toEqual(["CONV-2026-ABC123"]);
  });

  it("prints in the company's one language and does not ask for one (LAN-01)", async () => {
    fx.only = "fr";
    const user = open();
    await screen.findByText("2 messages, 1 photo, 1 call");
    expect(screen.queryByText("Language of the PDF")).toBeNull();
    await user.click(print());
    await waitFor(() => expect(fx.issued).toEqual([expect.objectContaining({ language: "fr" })]));
  });

  it("brings the message picked into view, however long the day", async () => {
    // jsdom lays nothing out: the list sits 300px down the dialog, its rows are 100px each and it shows two.
    const rowsAbove = (el: HTMLElement) => [...(el.parentElement?.children || [])].indexOf(el);
    const top = vi.spyOn(HTMLElement.prototype, "offsetTop", "get").mockImplementation(function (this: HTMLElement) {
      return this.dataset.message ? rowsAbove(this) * 100 : 300;
    });
    const height = vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(function (this: HTMLElement) {
      return this.dataset.message ? 100 : 200;
    });
    fx.days = { "12/22": Array.from({ length: 9 }, (_, i) => msg(`m${i}`, 8 + i, 0)) };
    open();
    await screen.findByText("2 messages, 1 photo, 1 call");
    await waitFor(() => expect(list("Last message").scrollTop).toBe(750));
    expect(within(list("Last message")).getByRole("radio", { checked: true }).closest("label")).toHaveTextContent("text of m8");
    top.mockRestore();
    height.mockRestore();
  });

  it("names a deleted message in the list without its words, and lets it be an end", async () => {
    const user = open();
    const row = await within(list("First message")).findByText("Deleted message");
    await user.click(row);
    await waitFor(() => expect(screen.getByLabelText("Start Date and Time")).toHaveValue("22/12/2026 09:10"));
  });

  it("drops the pick with the date, and prints nothing from a day with no messages", async () => {
    open();
    await screen.findByText("2 messages, 1 photo, 1 call");
    type("Start Date and Time", "20/12/2026 00:00");
    expect(print()).toBeDisabled();
    expect(await screen.findByText("No messages on this day")).toBeInTheDocument();
    expect(print()).toBeDisabled();
    expect(screen.getByText("Pick the first and the last message.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Go to 22 Dec 2026" })).toBeInTheDocument();
  });

  it("will not print ends the wrong way round", async () => {
    open();
    await screen.findByText("2 messages, 1 photo, 1 call");
    type("End Date and Time", "22/12/2026 08:41");
    type("Start Date and Time", "22/12/2026 18:00");
    expect(await screen.findByText("The last message was sent before the first one")).toBeInTheDocument();
    expect(print()).toBeDisabled();
  });

  it("refuses a period that no longer matches its locked history, and says when", async () => {
    fx.summary = summary({ problem_count: 1, problems: [{ message_id: "b", at: new Date(2026, 11, 22, 9, 10).toISOString(), reason: "ALTERED" }] });
    open();
    expect(await screen.findByText("This period cannot be certified")).toBeInTheDocument();
    expect(screen.getByText("22 Dec 2026, 09:10")).toBeInTheDocument();
    expect(print()).toBeDisabled();
  });

  it("refuses a period too long for one certificate, with the numbers", async () => {
    fx.summary = summary({ counts: null, over: [{ what: "messages", count: 2350, limit: 2000 }] });
    open();
    expect(await screen.findByText("This period has 2350 messages. One certificate holds 2000.")).toBeInTheDocument();
    expect(print()).toBeDisabled();
  });

  it("keeps the dialog and the picks when printing fails, and says why", async () => {
    fx.fail = "Something went wrong.";
    const user = open();
    await screen.findByText("2 messages, 1 photo, 1 call");
    await user.click(print());
    expect(await screen.findByText("Something went wrong.")).toBeInTheDocument();
    expect(fx.downloads).toEqual([]);
    expect(print()).toBeEnabled();
  });

  it("offers the letterheads when there are several, and the PDFs already printed", async () => {
    fx.shelf = { certificates: [made], companies: [{ entity_id: "e1", name: "Demo Transit" }, { entity_id: "e2", name: "Demo Warehousing" }] };
    const user = open();
    await user.click(await screen.findByRole("button", { name: "Download CONV-2026-ABC123" }));
    expect(fx.downloads).toEqual(["CONV-2026-ABC123"]);
    expect(screen.getByRole("combobox", { name: /Letterhead/ })).toHaveTextContent("Demo Transit");
  });
});
