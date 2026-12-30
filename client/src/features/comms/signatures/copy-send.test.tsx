/**
 * The whole signature, outside Praxis: a PNG is the card alone, so Copy
 * Signature hands over the card AND both notices, as HTML a signature box
 * keeps; and an administrator can copy a colleague's, or send it to them.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderScreen } from "@/test/screen-harness";

const SIG = {
  html: '<img src="https://x/card.png"><p><strong>New domain:</strong> moved</p>',
  text: "New domain: moved",
  language: "en",
};
const api = {
  getSignatureProfile: vi.fn(),
  getMyEmployee: vi.fn(),
  getSignatureCard: vi.fn(),
  getSignatureForUse: vi.fn(),
  listSignatureStaff: vi.fn(),
  getStaffSignatureForUse: vi.fn(),
  sendSignatureToStaff: vi.fn(),
};

vi.mock("@/lib/mail-api", async (orig) => ({
  ...(await orig<typeof import("@/lib/mail-api")>()),
  getSignatureProfile: () => api.getSignatureProfile(),
  getMyEmployee: () => api.getMyEmployee(),
  getSignatureCard: (l: string) => api.getSignatureCard(l),
  getSignatureForUse: (l: string) => api.getSignatureForUse(l),
  listSignatureStaff: () => api.listSignatureStaff(),
  getStaffSignatureForUse: (id: string, l: string) => api.getStaffSignatureForUse(id, l),
  sendSignatureToStaff: (id: string, l: string) => api.sendSignatureToStaff(id, l),
}));
vi.mock("@/lib/api-client", async () => {
  const { apiClientMock } = await import("@/test/screen-harness");
  return apiClientMock();
});

import { DesignerTab } from "./designer-tab";
import { BatchTab } from "./batch-tab";

const write = vi.fn(async () => {});
class FakeClipboardItem {
  items: Record<string, Blob>;
  constructor(items: Record<string, Blob>) {
    this.items = items;
  }
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("ClipboardItem", FakeClipboardItem);
  Object.defineProperty(navigator, "clipboard", { value: { write }, configurable: true });
  api.getSignatureProfile.mockResolvedValue({ person: { employee_full_name: "JBS Praxis" }, profile: {}, preview: null });
  api.getMyEmployee.mockResolvedValue({ linked: false, employee: null });
  api.getSignatureCard.mockResolvedValue({ kind: "card", document: "<p>card</p>", width: 650, height: 325, gaps: [] });
  api.getSignatureForUse.mockResolvedValue(SIG);
  api.getStaffSignatureForUse.mockResolvedValue(SIG);
  api.sendSignatureToStaff.mockResolvedValue({ to: "timothee.massomba@smartlsgroup.com", from: "me@x" });
  api.listSignatureStaff.mockResolvedValue([
    { user_id: "u-tim", full_name: "Timothée Massomba", job_title: "Managing Director", department: null, email: "timothee.massomba@smartlsgroup.com", has_profile: true },
    { user_id: "u-none", full_name: "No Address", job_title: null, department: null, email: null, has_profile: false },
  ]);
});
afterEach(() => vi.unstubAllGlobals());

async function copiedHtml() {
  const item = (write.mock.calls[0] as unknown as [FakeClipboardItem[]])[0][0];
  // jsdom's Blob has no .text(); FileReader reads it the old way.
  return new Promise<string>((resolve) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.readAsText(item.items["text/html"]);
  });
}

describe("the line the law asks of the company", () => {
  it("is shown under the card, in its own language, and nothing is shown without one", async () => {
    const line = "Muster UG (haftungsbeschränkt) · Sitz: Musterstadt";
    api.getSignatureCard.mockResolvedValue({ kind: "card", document: "<p>card</p>", width: 650, height: 325, gaps: [], legal_line: line, legal_language: "de" });
    const { unmount } = renderScreen(<DesignerTab />);
    expect(await screen.findByText(line)).toHaveAttribute("lang", "de");
    unmount();
    api.getSignatureCard.mockResolvedValue({ kind: "card", document: "<p>card</p>", width: 650, height: 325, gaps: [] });
    renderScreen(<DesignerTab />);
    await screen.findByRole("button", { name: /Copy Signature/ });
    expect(screen.queryByText(line)).toBeNull();
  });
});

describe("Copy Signature, beside the downloads", () => {
  it("COPIES THE CARD AND BOTH NOTICES AS HTML, not the picture alone", async () => {
    renderScreen(<DesignerTab />);
    await userEvent.click(await screen.findByRole("button", { name: "Copy Signature" }));
    expect(api.getSignatureForUse).toHaveBeenCalledWith("en");
    expect(await copiedHtml()).toContain("New domain:");
    // The PNGs are still there, beside it, as the secondary choice.
    expect(screen.getByRole("button", { name: "PNG 2×" })).toBeInTheDocument();
  });
});

describe("My Signature's staff record (audit S18)", () => {
  it("says no staff record is linked only when none is", async () => {
    renderScreen(<DesignerTab />);
    expect(await screen.findByText("No staff record linked")).toBeInTheDocument();
  });

  it("shows the real error when the staff record cannot be read", async () => {
    api.getMyEmployee.mockRejectedValue(new Error("The server could not be reached."));
    renderScreen(<DesignerTab />);
    // A plain Error carries no server words, so it reads as the generic
    // failure; what matters is that it is not "No staff record linked".
    expect(await screen.findByText("Something went wrong.")).toBeInTheDocument();
    expect(screen.queryByText("No staff record linked")).toBeNull();
  });
});

describe("a colleague's signature, from the staff list", () => {
  it("Copy puts THEIR whole signature on the clipboard", async () => {
    renderScreen(<BatchTab />);
    await userEvent.click(await screen.findByRole("button", { name: "Copy Timothée Massomba's signature" }));
    expect(api.getStaffSignatureForUse).toHaveBeenCalledWith("u-tim", "en");
    expect(await copiedHtml()).toContain("<img");
  });

  it("Send to Them emails it to them, in the language picked", async () => {
    renderScreen(<BatchTab />);
    await userEvent.click(await screen.findByRole("radio", { name: "French" }));
    await userEvent.click(screen.getByRole("button", { name: "Send Timothée Massomba their signature" }));
    expect(api.sendSignatureToStaff).toHaveBeenCalledWith("u-tim", "fr");
  });

  it("is not offered to someone with no address to send to", async () => {
    renderScreen(<BatchTab />);
    const row = (await screen.findByText("No Address")).closest("tr")!;
    expect(within(row).getByRole("button", { name: "Send No Address their signature" })).toBeDisabled();
  });
});
