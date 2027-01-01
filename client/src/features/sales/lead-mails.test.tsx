/**
 * The Emails tab of a company (LED-03, LED-05, LED-06, 22/12/2026): everyone who
 * opens the lead reads its emails, answering is for whoever has the mailbox, and
 * a file the client sent goes onto the request in one tap.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { axe } from "jest-axe";
import { authContextMock, renderScreen } from "@/test/screen-harness";

const { sent, downloads, pictures } = vi.hoisted(() => ({ sent: [] as { path: string; body: unknown }[], downloads: [] as string[], pictures: [] as string[] }));
vi.mock("@/lib/api-client", async () => {
  const mock = await (await import("@/test/screen-harness")).apiClientMock();
  return {
    ...mock,
    tenant: (path: string, o?: { body?: unknown }) => {
      if (o?.body) sent.push({ path, body: o.body });
      return (mock.tenant as (p: string, ...r: unknown[]) => unknown)(path, o);
    },
    tenantDownload: async (path: string) => { downloads.push(path); },
    tenantObjectUrl: async (path: string) => { pictures.push(path); return `blob:picture-${pictures.length}`; },
  };
});
vi.mock("@/app/auth/auth-context", async () => authContextMock());

import { LeadRecordView } from "./lead-360";
import type { LeadDossier, LeadMailDetail, LeadMailThread, RequestCard } from "@/lib/lead-api";

const FILE = "9a1b2c3d-0000-4000-8000-000000000009";
const request = (over: Partial<RequestCard>): RequestCard => ({ quote_request_id: "q1", public_ref: "ACME-SQ-2026-0012", stage: "CONTACTED", created_at: "2026-12-20T08:00:00Z", ...over });
const dossier = (requests: RequestCard[]): LeadDossier => ({
  lead: { lead_id: "l1", company_name: "Kribi Foods", status: "OPEN", is_client: false, client_id: null, email: "buyer@kribi.cm" },
  next_step: null, next_step_required: false, counts: { activity: 0, requests: requests.length, quotations: 0 },
  activity: [], requests, quotations: [], kpis: { money_visible: true }, client: null,
});
const thread: LeadMailThread = {
  email_thread_id: "t1", subject: "Kribi to Douala", mailbox_address: "sales@acme.cm", message_count: 2, has_attachment: true, last_direction: "IN",
  last_from_address: "buyer@kribi.cm", last_from_name: "Estelle Bikai", last_preview: "Attached.", last_message_at: "2026-12-22T10:00:00Z", can_open: false,
};
const detail: LeadMailDetail = {
  email_thread_id: "t1", subject: "Kribi to Douala", mailbox_address: "sales@acme.cm", can_open: false, names: { "sales@acme.cm": "Sales" },
  messages: [
    { email_message_id: "m1", direction: "OUT", from_address: "sales@acme.cm", from_name: "Sales", to_address: ["buyer@kribi.cm"], cc_address: [], body_text: "Please send the packing list.", received_at: "2026-12-21T10:00:00Z", attachments: [] },
    { email_message_id: "m2", direction: "IN", from_address: "buyer@kribi.cm", from_name: "Estelle Bikai", to_address: ["sales@acme.cm"], cc_address: [], body_text: "Here it is.", received_at: "2026-12-22T10:00:00Z", attachments: [{ email_attachment_id: FILE, vault_id: "v1", filename: "packing.pdf" }] },
  ],
};

const open = (over: Record<string, unknown> = {}, requests = [request({})]) =>
  renderScreen(<LeadRecordView leadId="l1" />, {
    path: "/sales/leads/l1?tab=Emails",
    routes: { "/leads/l1/360": dossier(requests), "/leads/l1/mails": [thread], "/leads/l1/mails/t1": detail, "/quote-requests/q1/attachments/from-mail": { ok: true }, ...over },
  });

beforeEach(() => { sent.length = 0; downloads.length = 0; pictures.length = 0; });

describe("the emails of a company", () => {
  it("counts them on the tab, and opens a conversation newest first with who and whom", async () => {
    const { container } = open();
    const tab = await screen.findByRole("button", { name: /^Emails/ });
    await waitFor(() => expect(tab).toHaveTextContent("1"));
    await userEvent.click(await screen.findByRole("button", { name: /Kribi to Douala/ }));
    const mails = await screen.findAllByRole("article");
    expect(mails.map((m) => within(m).getByText(/^From /).textContent)).toEqual(["From Estelle Bikai <buyer@kribi.cm>", "From Sales <sales@acme.cm>"]);
    expect(mails[0]).toHaveTextContent("To: Sales");
    expect(mails[0]).toHaveTextContent("Here it is.");
    expect(await axe(container)).toHaveNoViolations();
  });

  it("tells a reader without the mailbox where to turn, and gives the others Open in Mail", async () => {
    const { unmount } = open();
    await userEvent.click(await screen.findByRole("button", { name: /Kribi to Douala/ }));
    expect(await screen.findByText(/In sales@acme\.cm\. Someone who has this mailbox can answer\./)).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Open in Mail" })).toBeNull();
    unmount();
    open({ "/leads/l1/mails": [{ ...thread, can_open: true }] });
    await userEvent.click(await screen.findByRole("button", { name: /Kribi to Douala/ }));
    expect(await screen.findByRole("link", { name: "Open in Mail" })).toHaveAttribute("href", "/comms/mail?thread=t1");
  });

  it("A FILE THE CLIENT SENT GOES ONTO THE REQUEST IN ONE TAP, and opens from the lead", async () => {
    open();
    await userEvent.click(await screen.findByRole("button", { name: /Kribi to Douala/ }));
    await userEvent.click(await screen.findByRole("button", { name: "File on ACME-SQ-2026-0012" }));
    await waitFor(() => expect(sent).toContainEqual({ path: "/quote-requests/q1/attachments/from-mail", body: { email_attachment_id: FILE } }));
    expect(await screen.findByText("Filed on ACME-SQ-2026-0012.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "packing.pdf" }));
    await waitFor(() => expect(downloads).toEqual([`/leads/l1/mails/attachments/${FILE}`]));
  });

  describe("its pictures, for a reader who has no Mail (LED-13)", () => {
    const LOGO = "https://pictures.example.test/logo.png";
    const REMOTE = `/leads/l1/mails/messages/m2/remote-image?url=${encodeURIComponent(LOGO)}`;
    const withPictures = (over: Partial<LeadMailDetail["messages"][number]> = {}) => ({
      "/leads/l1/mails/t1": {
        ...detail,
        messages: [{
          ...detail.messages[1], attachments: [], body_text: null,
          body_html: `<p>Our plant</p><img src="cid:plant@x"><img src="${LOGO}">`,
          inline_parts: [{ email_attachment_id: "part-1", filename: "plant.png", content_id: "plant@x" }],
          image_trust: { trusted: false, reason: null }, ...over,
        }],
      },
    });
    const drawn = () => (screen.getByTitle(/Estelle Bikai/) as HTMLIFrameElement).getAttribute("srcdoc") || "";
    const openIt = async (over = {}) => {
      open(withPictures(over));
      await userEvent.click(await screen.findByRole("button", { name: /Kribi to Douala/ }));
      await screen.findByTitle(/Estelle Bikai/);
    };

    it("draws the one that came with the email, and holds the other back until Show Images", async () => {
      await openIt();
      await waitFor(() => expect(drawn()).toContain('src="blob:picture-1"'));
      expect(pictures).toEqual(["/leads/l1/mails/attachments/part-1"]);
      expect(drawn()).not.toContain(` src="${LOGO}"`);
      expect(screen.getByText("One image was not loaded. Remote images can tell the sender you opened this.")).toBeInTheDocument();
      await userEvent.click(screen.getByRole("button", { name: "Show Images" }));
      await waitFor(() => expect(drawn()).toContain('src="blob:picture-2"'));
      // Asked of our server, through the lead; the sender's never is.
      expect(pictures).toEqual(["/leads/l1/mails/attachments/part-1", REMOTE]);
      expect(drawn()).not.toContain("pictures.example.test");
      expect(screen.queryByRole("button", { name: "Show Images" })).toBeNull();
    });

    it("shows a sender's pictures at once when Mail does", async () => {
      await openIt({ image_trust: { trusted: true, reason: "contact" } });
      await waitFor(() => expect(pictures).toContain(REMOTE));
      expect(screen.queryByRole("button", { name: "Show Images" })).toBeNull();
    });

    it("says so when the sender could not be verified", async () => {
      await openIt({ image_trust: { trusted: false, reason: "held" } });
      expect(screen.getByText("Images are held back: this sender could not be verified.")).toBeInTheDocument();
    });
  });

  it("asks which request when the company has several", async () => {
    open({}, [request({}), request({ quote_request_id: "q2", public_ref: "ACME-SQ-2026-0015", created_at: "2026-12-22T08:00:00Z" })]);
    await userEvent.click(await screen.findByRole("button", { name: /Kribi to Douala/ }));
    await userEvent.click(await screen.findByRole("button", { name: /File on Request|Choose the request/ }));
    await userEvent.click(await screen.findByRole("menuitem", { name: /0015/ }));
    await waitFor(() => expect(sent.map((s) => s.path)).toEqual(["/quote-requests/q2/attachments/from-mail"]));
  });

  it("says what will appear here when there is nothing yet", async () => {
    open({ "/leads/l1/mails": [] });
    expect(await screen.findByText("No emails with this company yet")).toBeInTheDocument();
  });

  it("WRITING TO THE COMPANY OPENS ON THE NUMBER of its newest open request (LED-05)", async () => {
    open({ "/leads/l1/mails": [], "/mail/mailboxes/mine": [{ email_connection_id: "c1", email_address: "sales@acme.cm", kind: "PERSONAL", status: "CONNECTED" }] },
      [request({}), request({ quote_request_id: "q2", public_ref: "ACME-SQ-2026-0015", created_at: "2026-12-22T08:00:00Z" }), request({ quote_request_id: "q3", public_ref: "ACME-SQ-2026-0019", stage: "LOST", created_at: "2026-12-23T08:00:00Z" })]);
    await userEvent.click(await screen.findByRole("button", { name: "Write an Email" }));
    expect(await screen.findByLabelText("Subject", undefined, { timeout: 15_000 })).toHaveValue("ACME-SQ-2026-0015: ");
  }, 30_000);
});
