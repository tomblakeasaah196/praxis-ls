/**
 * DocumentPage: the record's REAL document, page by page, with a slim panel.
 *
 * The page used to redraw documents as cards from the preview's data, and the
 * redraw drifted: on 16/12/2026 a 25-clause contract showed every clause empty
 * and "Employee —" while its PDF was complete. It now shows the PDF itself
 * (the same render as Download), so these tests pin the parts that are still
 * the page's own: the pages are the PDF's, the panel reads the server's facts,
 * Send carries a human file name and wording with no dash, and a contract goes
 * for signature instead of as an attachment.
 */
import type * as React from "react";
import { describe, expect, it, vi, afterEach, beforeAll, beforeEach } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { apiClientMock, authContextMock, renderScreen, fixtures } from "@/test/screen-harness";
import { ShellContext } from "@/app/layout/shell-context";
import { EMPTY_SHELL_PREFS } from "@/lib/preferences";
import i18n from "@/lib/i18n";
import type { DocHistoryItem, DocView } from "@/lib/document-api";

const { getView, getPdf, sendToSign, sendOptions, loadPdfjs, ask, decide } = vi.hoisted(() => ({
  ask: vi.fn(async (..._a: unknown[]) => ({ state: "WAITING" })),
  decide: vi.fn(async (..._a: unknown[]) => true),
  sendOptions: vi.fn(),
  getView: vi.fn(),
  getPdf: vi.fn(),
  sendToSign: vi.fn(),
  loadPdfjs: vi.fn(),
}));

vi.mock("@/lib/api-client", async () => apiClientMock());
vi.mock("@/app/auth/auth-context", async () => authContextMock());
vi.mock("@/lib/document-api", () => ({
  getDocumentView: (...a: unknown[]) => getView(...a),
  fetchDocumentPdf: (...a: unknown[]) => getPdf(...a),
  askPaperApproval: ask,
}));
vi.mock("@/features/governance/use-decide-approval", () => ({ useDecideApproval: () => [decide, null] }));
vi.mock("@/lib/hr-api", () => ({
  sendContractToSign: (...a: unknown[]) => sendToSign(...a),
  contractSendOptions: (...a: unknown[]) => sendOptions(...a),
}));
vi.mock("@/lib/pdfjs", () => ({ loadPdfjs: () => loadPdfjs(), resetPdfjsLoader: vi.fn() }));
// The composer is its own world; what this page owes it is the prefill.
vi.mock("@/features/comms/inbox/composer/new-message", () => ({
  NewMessageDialog: (p: { subject: string; languageNote: string; vaultAttachments: { filename: string }[] }) => (
    <div data-testid="composer">
      <span data-testid="subject">{p.subject}</span>
      <span data-testid="file">{p.vaultAttachments[0]?.filename}</span>
      <span data-testid="note">{p.languageNote}</span>
    </div>
  ),
}));

vi.mock("@/features/operations/transit-order-on-document", () => ({
  default: (p: { id: string; onChanged: () => void }) => <button onClick={p.onChanged}>{`Own buttons of ${p.id}`}</button>,
}));

vi.mock("@/features/commercial/pro-forma-steps", () => ({
  default: (p: { id: string; onChanged: () => void; children: (own: object) => React.ReactElement }) =>
    p.children({ next: { label: `Deposit of ${p.id}`, onSelect: p.onChanged }, beforeSending: true }),
}));

import { DocumentPage } from "./document-view";

const page = { getViewport: ({ scale }: { scale: number }) => ({ width: 595 * scale, height: 842 * scale }), render: () => ({ promise: Promise.resolve(), cancel: vi.fn() }) };

function pdfOf(pages: number) {
  loadPdfjs.mockResolvedValue({
    getDocument: () => ({ promise: Promise.resolve({ numPages: pages, getPage: async () => page, destroy: vi.fn() }) }),
  });
  getPdf.mockResolvedValue(new Blob([new Uint8Array([0x25, 0x50, 0x44, 0x46])], { type: "application/pdf" }));
}

const CONTRACT: DocView = {
  doc_type: "EMPLOYMENT_CONTRACT",
  record_id: "abc",
  ref: "employment_contract:abc",
  title: { en: "Employment Contract", fr: "Contrat de travail" },
  number: null,
  status: "DRAFT",
  language: "fr",
  language_fixed: true,
  party: "Awa Nkemelu",
  facts: [
    { key: "employee", value: "Awa Nkemelu", kind: "text" },
    { key: "role", value: "Agent de transit", kind: "text" },
    { key: "starts", value: "2027-01-04", kind: "date" },
    { key: "salary", value: 350000, kind: "money", currency: "XAF" },
  ],
  filename: "Contrat, Awa Nkemelu.pdf",
  signed_copy_id: null,
  module_key: "MOD-12",
  signing: { company: null, person: null, email: "awa@example.com", blocked: "NOT_ISSUED" },
  history: [],
};

const INVOICE: DocView = {
  ...CONTRACT,
  doc_type: "FINAL_INVOICE",
  ref: "final_invoice:abc",
  title: { en: "Invoice", fr: "Facture" },
  number: "FAC-2026-0042",
  status: "ISSUED",
  language: "en",
  language_fixed: false,
  party: "Example Client SA",
  facts: [
    { key: "client", value: "Example Client SA", kind: "text" },
    { key: "due", value: "2027-01-31", kind: "date" },
    { key: "total", value: 1607900, kind: "money", currency: "XAF" },
  ],
  filename: "Invoice FAC-2026-0042, Example Client SA.pdf",
  module_key: "MOD-51",
  signing: null,
  history: [{ at: "2026-12-16T09:00:00Z", kind: "emailed", who: "ap@example.com" }],
};
/** Nobody was sent it yet. */
const UNSENT_INVOICE: DocView = { ...INVOICE, history: [] };
/** Behind the three dots. */
const dots = async () => {
  await userEvent.click(await screen.findByRole("button", { name: "Document actions" }));
  return (await screen.findAllByRole("menuitem")).map((i) => i.textContent);
};

const open = (docType: string, routes: Record<string, unknown> = {}) =>
  renderScreen(<DocumentPage />, { path: `/documents/${docType}/abc`, pattern: "/documents/:docType/:id", routes } as never);

// What the page loads on first use. Loaded here, so no test waits on the machine
// to compile it.
beforeAll(async () => {
  await Promise.all([import("@/features/vault/sign-document"), import("@/features/finance/deposit-steps"), import("@/features/finance/deposit-standing")]);
}, 60_000);

beforeEach(() => {
  fixtures.current = {};
  getView.mockReset();
  getPdf.mockReset();
  sendToSign.mockReset();
  ask.mockClear();
  decide.mockClear();
  sendOptions.mockReset().mockResolvedValue({
    external_signing: true, addresses: [{ email: "awa@example.com", where: ["WORK"] }],
    subject: "Employment contract // To sign", from: { mailboxes: [], company: "hr@example.com", selected: null }, conversation: null,
  });
  HTMLCanvasElement.prototype.getContext = vi.fn(() => ({})) as unknown as typeof HTMLCanvasElement.prototype.getContext;
});
afterEach(async () => { await i18n.changeLanguage("en"); });

// Created, changed and approved: for those who approve in the paper's module (owner, 30/12/2026).
describe("the record's own details, beside its paper", () => {
  const asked: string[] = [];
  const openAs = (rights: Record<string, string[]>, docType: string) =>
    renderScreen(
      <ShellContext.Provider
        value={{
          access: { modules: Object.keys(rights), groups: [], byGroup: {}, isCeo: false, version: "v", actions: rights } as never,
          ready: true,
          resolved: true,
          prefs: EMPTY_SHELL_PREFS,
          setPrefs: () => {},
          grantNotice: null,
          dismissGrantNotice: () => {},
        }}
      >
        <DocumentPage />
      </ShellContext.Provider>,
      {
        path: `/documents/${docType}/abc`,
        pattern: "/documents/:docType/:id",
        routes: {
          "/record-details": (path: string) => {
            asked.push(path);
            return { created: { at: "2026-12-15T09:00:00Z", by: "JBS Praxis" }, changed: null, decided: { says: "POSTED", at: "2026-12-16T08:00:00Z", by: "Awa Nkemelu" } };
          },
        },
      },
    );
  beforeEach(() => {
    asked.length = 0;
    pdfOf(1);
  });

  it("an approver reads who created it and who posted it", async () => {
    getView.mockResolvedValue({ ...INVOICE, record: { kind: "invoice", id: "abc" } });
    openAs({ "MOD-51": ["view", "approve"] }, "FINAL_INVOICE");
    const card = await screen.findByTestId("record-details");
    await waitFor(() => expect(card).toHaveTextContent(/Created15 Dec 2026 by JBS Praxis/));
    expect(card).toHaveTextContent(/Posted16 Dec 2026 by Awa Nkemelu/);
    expect(asked).toEqual(["/record-details/invoice/abc"]);
  });

  it("whoever only opens invoices sees none of it, and nothing is asked", async () => {
    getView.mockResolvedValue({ ...INVOICE, record: { kind: "invoice", id: "abc" } });
    openAs({ "MOD-51": ["view", "create", "edit"] }, "FINAL_INVOICE");
    expect(await screen.findByText("Emailed to ap@example.com")).toBeInTheDocument();
    expect(screen.queryByTestId("record-details")).toBeNull();
    expect(asked).toEqual([]);
  });

  it("a paper drawn from a file says nothing of the file", async () => {
    getView.mockResolvedValue({ ...INVOICE, doc_type: "DELIVERY_SUMMARY", record: null });
    openAs({ "MOD-51": ["view", "approve"], "MOD-29": ["view", "approve"] }, "DELIVERY_SUMMARY");
    expect(await screen.findByText("Emailed to ap@example.com")).toBeInTheDocument();
    expect(screen.queryByTestId("record-details")).toBeNull();
    expect(asked).toEqual([]);
  });
});

// Send here opened the ordinary mail window, which never marked the order as sent (TRO-03).
describe("a paper with a send of its own", () => {
  it("brings its own buttons, has no second Send, and is drawn again when it changes", async () => {
    getView.mockResolvedValue({ ...INVOICE, doc_type: "TRANSIT_ORDER", title: { en: "Transit Order", fr: "Ordre de transit" }, module_key: "MOD-30", status: "DRAFT", draft: true });
    pdfOf(1);
    open("TRANSIT_ORDER");
    const own = await screen.findByRole("button", { name: "Own buttons of abc" });
    expect(await screen.findByRole("link", { name: "Open Record" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Send" })).toBeNull();
    expect(getPdf).toHaveBeenCalledTimes(1);
    await userEvent.setup().click(own);
    await waitFor(() => expect(getPdf).toHaveBeenCalledTimes(2));
    expect(getView).toHaveBeenCalledTimes(2);
  });
});

// The accepted quotation as a paper to pay on (BIL-01): its deposit is changed beside it, and Send is this page's.
describe("a pro forma", () => {
  it("is sent from here, shows what is asked, and is drawn again when the deposit changes", async () => {
    getView.mockResolvedValue({
      ...INVOICE, doc_type: "PRO_FORMA", title: { en: "Pro forma invoice", fr: "Facture pro forma" }, number: "QUO-2027-0007", module_key: "MOD-27", status: null, language_fixed: true,
      facts: [{ key: "deposit", value: 5192500, kind: "money", currency: "XAF" }],
    });
    pdfOf(1);
    open("PRO_FORMA");
    expect(await screen.findByRole("heading", { name: "Pro Forma Invoice QUO-2027-0007" })).toBeInTheDocument();
    const details = screen.getByRole("complementary", { name: "Document Details" });
    expect(within(details).getByText("To Pay Now")).toBeInTheDocument();
    expect(within(details).getByRole("link", { name: "Open Record" })).toHaveAttribute("href", "/sales/quotations/abc");
    // One main button: its deposit comes first, and the sending is behind the dots.
    const deposit = await screen.findByRole("button", { name: "Deposit of abc" });
    expect(screen.queryByRole("button", { name: /^Send/ })).toBeNull();
    expect(await dots()).toEqual(["Send Again"]);
    await userEvent.keyboard("{Escape}");
    await userEvent.click(deposit);
    await waitFor(() => expect(getPdf).toHaveBeenCalledTimes(2));
  });
});

describe("DocumentPage shows the real document", () => {
  it("draws the PDF's own pages, with the page count, and no redrawn cards", async () => {
    getView.mockResolvedValue(CONTRACT);
    pdfOf(3);
    const { container } = open("EMPLOYMENT_CONTRACT");
    expect(await screen.findByText("Page 1 of 3", {}, { timeout: 5_000 })).toBeInTheDocument();
    await waitFor(() => expect(container.querySelectorAll("[data-pdf-page]")).toHaveLength(3));
    expect(getPdf).toHaveBeenCalledWith("EMPLOYMENT_CONTRACT", "abc", null, expect.anything());
  });

  it("names the employee and the contract's facts beside it (the 16/12 drift)", async () => {
    getView.mockResolvedValue(CONTRACT);
    pdfOf(1);
    open("EMPLOYMENT_CONTRACT");
    const details = await screen.findByRole("complementary", { name: "Document Details" });
    // The panel can show before its facts arrive on a busy runner: wait for them.
    expect((await within(details).findAllByText("Awa Nkemelu")).length).toBeGreaterThan(0);
    expect(within(details).getByText("Agent de transit")).toBeInTheDocument();
    // Day-first, as every date a person reads.
    expect(within(details).getByText(/^04 Jan\.? 2027$/)).toBeInTheDocument();
    expect(screen.queryByText(/Employee —/)).toBeNull();
  });

  it("a payslip of a payroll not validated yet is a draft that cannot be sent", async () => {
    getView.mockResolvedValue({ ...INVOICE, doc_type: "PAYSLIP", ref: "payslip:abc", title: { en: "Payslip", fr: "Bulletin de paie" }, status: "COMPUTED", draft: true });
    pdfOf(1);
    open("PAYSLIP");
    const details = await screen.findByRole("complementary", { name: "Document Details" });
    expect(await within(details).findByText("It can be sent once its payroll is validated.")).toBeInTheDocument();
    expect(within(details).queryByRole("button", { name: "Send" })).toBeNull();
    expect(within(details).getByRole("button", { name: "Download" })).toBeInTheDocument();
  });

  // Approved before its approver signed it, or with no approval chain: it had no code and no way to get one (SIG-08).
  it("an approved paper nobody signed offers Sign, to whoever may sign for the company", async () => {
    getView.mockResolvedValue({ ...INVOICE, to_sign: true });
    pdfOf(1);
    open("FINAL_INVOICE", {
      "/signatures/menu": { cards: [], default: "NAME_ONLY" },
      "/my-signature/apply-options": { defaults: {}, seals: [] },
    });
    await userEvent.click(await screen.findByRole("button", { name: "Sign" }, { timeout: 10_000 }));
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
  });

  // One of ours had signed, so the next colleague in the order opened it and found no way to (SIG-10).
  it("the colleague whose turn it is reads that it is, and signs there", async () => {
    getView.mockResolvedValue({ ...UNSENT_INVOICE, to_sign: false, your_turn_to_sign: true });
    pdfOf(1);
    open("FINAL_INVOICE", {
      "/signatures/menu": { cards: [], default: "NAME_ONLY" },
      "/my-signature/apply-options": { defaults: {}, seals: [] },
    });
    expect(await screen.findByText("Your Turn to Sign")).toBeInTheDocument();
    await userEvent.click(await screen.findByRole("button", { name: "Sign" }));
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
  });

  it("a signed one does not", async () => {
    getView.mockResolvedValue({ ...UNSENT_INVOICE, to_sign: false });
    pdfOf(1);
    open("FINAL_INVOICE");
    expect(await screen.findByRole("button", { name: "Send" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Sign" })).toBeNull();
  });

  // An invoice still waiting for its approver offered Send as its main button, under a code for a number (E2E-93).
  it("an invoice waiting for approval says what it waits for, and is not sent", async () => {
    getView.mockResolvedValue({ ...INVOICE, number: null, status: "SUBMITTED_FOR_APPROVAL", draft: true });
    pdfOf(1);
    open("FINAL_INVOICE");
    const details = await screen.findByRole("complementary", { name: "Document Details" });
    expect(await within(details).findByText("It gets its number, and can be sent, once it is approved and posted.")).toBeInTheDocument();
    expect(within(details).getByText("Draft")).toBeInTheDocument();
    expect(screen.getByText("Waiting for approval")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Send" })).toBeNull();
  });

  // A cancelled paper offered Send here, and the letter opened with its PDF (OPS-10).
  // Transit orders and delivery notes bring their own buttons, which say it themselves.
  it("says why a cancelled paper is not sent, where a draft says what it waits for", async () => {
    getView.mockResolvedValue({ ...INVOICE, doc_type: "PURCHASE_ORDER", status: "CANCELLED", draft: false, unsendable: "A cancelled purchase order cannot be sent to the client." });
    pdfOf(1);
    open("PURCHASE_ORDER");
    const details = await screen.findByRole("complementary", { name: "Document Details" });
    expect(await within(details).findByText("A cancelled purchase order cannot be sent to the client.")).toBeInTheDocument();
    expect(within(details).getByText("Cannot Be Sent")).toBeInTheDocument();
    expect(within(details).queryByText("Draft")).toBeNull();
    expect(screen.queryByRole("button", { name: "Send" })).toBeNull();
    expect(within(details).getByRole("button", { name: "Download" })).toBeInTheDocument();
  });

  it("sends a draft quotation to its own page, in the server's words", async () => {
    const words = "This quotation is a draft. Send it from its own page, where it gets its number.";
    getView.mockResolvedValue({ ...INVOICE, doc_type: "QUOTATION", number: null, status: null, draft: true, unsendable: words });
    pdfOf(1);
    open("QUOTATION");
    const details = await screen.findByRole("complementary", { name: "Document Details" });
    expect(await within(details).findByText(words)).toBeInTheDocument();
    expect(within(details).getByText("Draft")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Send" })).toBeNull();
  });

  // Titled "Costing 76e27c05", the start of its internal id (E2E-114).
  it("a paper without a number is titled as a draft, with its client under it", async () => {
    getView.mockResolvedValue({
      ...INVOICE, doc_type: "COSTING", ref: "costing:abc", title: { en: "Costing", fr: "Chiffrage" }, module_key: "MOD-46",
      number: null, status: "DRAFT", draft: true, facts: [{ key: "request", value: "DEMO-REQ-2026-0004", kind: "text" }],
    });
    pdfOf(1);
    open("COSTING");
    const title = await screen.findByRole("heading", { name: "Draft Costing" });
    // The title says it: no "Draft" a second time beside it.
    expect(title.parentElement).toHaveTextContent(/^Draft Costing$/);
    expect(screen.getByText("Example Client SA")).toBeInTheDocument();
    const details = screen.getByRole("complementary", { name: "Document Details" });
    expect(within(details).getByText("It gets its number once it is approved.")).toBeInTheDocument();
    expect(within(details).getByText("DEMO-REQ-2026-0004")).toBeInTheDocument();
  });

  it("an order not approved yet is a draft that is not sent", async () => {
    getView.mockResolvedValue({ ...INVOICE, doc_type: "PURCHASE_ORDER", ref: "purchase_order:abc", title: { en: "Purchase order", fr: "Bon de commande" }, module_key: "MOD-60", number: null, status: "APPROVED_LOCKED", draft: true });
    pdfOf(1);
    open("PURCHASE_ORDER");
    expect(await screen.findByRole("heading", { name: "Draft Purchase Order" })).toBeInTheDocument();
    expect(await screen.findByText("It gets its number, and can be sent, as soon as it is approved.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Send" })).toBeNull();
  });

  it("a contract signed on paper reads as signed on both sides, never 'Not yet'", async () => {
    getView.mockResolvedValue({
      ...CONTRACT,
      status: "SIGNED",
      signing: {
        company: { name: "A. Director", at: "2021-06-10", paper: true },
        person: { name: "Awa Nkemelu", at: "2021-06-10", paper: true },
        email: "awa@example.com",
        blocked: "SIGNED",
      },
      history: [{ at: "2021-06-10", kind: "signed", who: "Awa Nkemelu", side: "person", paper: true }],
    });
    pdfOf(1);
    open("EMPLOYMENT_CONTRACT");
    const details = await screen.findByRole("complementary", { name: "Document Details" });
    expect(await within(details).findByText("A. Director, 10 Jun 2021")).toBeInTheDocument();
    expect(within(details).getAllByText("On paper")).toHaveLength(2);
    expect(within(details).queryByText("Not yet")).toBeNull();
    expect(within(details).getByText("Signed on paper by Awa Nkemelu")).toBeInTheDocument();
    // Signed already: no signing link to point at.
    expect(within(details).queryByText("Link Goes To")).toBeNull();
  });

  it("a record that no longer exists gets one plain message and a way back", async () => {
    getView.mockRejectedValue(Object.assign(new Error("No FINAL_INVOICE abc"), { status: 404 }));
    getPdf.mockRejectedValue(Object.assign(new Error("No FINAL_INVOICE abc"), { status: 404 }));
    open("FINAL_INVOICE");
    expect(await screen.findByText("This document no longer exists, or the link to it is wrong.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Back" })).toBeInTheDocument();
    expect(screen.queryByText(/No FINAL_INVOICE/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Send" })).toBeNull();
  });
});

// The paper of something that has already happened: only the paper waits (SIG-08).
describe("the approval of a paper, at the top of its page", () => {
  const receipt = (approval: DocView["approval"], over: Partial<DocView> = {}): DocView => ({
    ...UNSENT_INVOICE, doc_type: "PAYMENT_RECEIPT", record_id: "abc", ref: "payment_receipt:abc", title: { en: "Receipt", fr: "Reçu" }, module_key: "MOD-52", number: "REC-2026-0007", approval, ...over,
  });
  const shown = async (approval: DocView["approval"], over: Partial<DocView> = {}) => {
    getView.mockResolvedValue(receipt(approval, over));
    pdfOf(1);
    const page = open("PAYMENT_RECEIPT");
    await screen.findByRole("heading", { name: "Receipt REC-2026-0007" });
    return page;
  };
  const task = { state: "WAITING", approval_task_id: "t-1", waits_for: "Finance Manager" } as const;

  it("whoever's turn it is answers it there, and the page is read again", async () => {
    await shown({ ...task, may_decide: true });
    expect(screen.getByText("Awaiting Approval")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Reject" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Approve" }));
    await waitFor(() => expect(decide).toHaveBeenCalledWith(expect.objectContaining({ approval_task_id: "t-1" }), "approve"));
    await waitFor(() => expect(getView).toHaveBeenCalledTimes(2));
    // Sending it goes on meanwhile: what it records counts already.
    expect(await dots()).toEqual(["Send"]);
  });

  it("a step that validates is answered with Validate, which is the word the server takes", async () => {
    await shown({ ...task, decision: "validate", may_decide: true });
    await userEvent.click(screen.getByRole("button", { name: "Validate" }));
    await waitFor(() => expect(decide).toHaveBeenCalledWith(expect.anything(), "validate"));
  });

  it("everybody else reads whose turn it is, and is offered no answer", async () => {
    await shown({ ...task, may_decide: false });
    expect(screen.getByText("Waiting for Finance Manager.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Approve|Reject/ })).toBeNull();
  });

  it("refused, it is sent again from its main button, which asks first", async () => {
    await shown({ state: "REFUSED", by: "Jean Example", at: "2026-12-29T10:00:00Z", note: "Wrong amount" });
    expect(screen.getByText("Wrong amount")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Send for Approval" }));
    expect(ask).not.toHaveBeenCalled();
    await userEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Send for Approval" }));
    await waitFor(() => expect(ask).toHaveBeenCalledWith("PAYMENT_RECEIPT", "abc"));
  });

  it("one with no effect until approved is corrected where it is kept, not sent again from here", async () => {
    await shown({ state: "REFUSED", counts: false, by: "Jean Example", at: "2026-12-29T10:00:00Z", note: "The wrong charge" });
    expect(screen.queryByRole("button", { name: "Send for Approval" })).toBeNull();
  });

  it("one made before its kind was approved offers it behind the dots", async () => {
    await shown({ state: "UNSENT" });
    expect(await screen.findByRole("button", { name: "Send" })).toBeInTheDocument();
    expect(await dots()).toEqual(["Send for Approval"]);
  });
});

describe("Send", () => {
  it("a contract goes for signature, never as a plain email, and says why it cannot go yet", async () => {
    getView.mockResolvedValue(CONTRACT);
    pdfOf(1);
    open("EMPLOYMENT_CONTRACT");
    // What is missing is said. A button that cannot be pressed is not drawn.
    expect(await screen.findByText("Issue the contract on its page first. It can be sent for signature once it is issued and the company has signed.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Send/ })).toBeNull();
    // A contract prints in its own language: no FR/EN picker to mislead.
    expect(screen.queryByRole("group", { name: "Document Language" })).toBeNull();
  });

  it("an issued contract the company has signed is sent through the EMP-04 flow", async () => {
    getView.mockResolvedValue({
      ...CONTRACT,
      status: "ISSUED",
      signing: { company: { name: "A. Director", at: "2026-12-16T10:00:00Z", paper: false }, person: null, email: "awa@example.com", blocked: null },
    });
    pdfOf(1);
    sendToSign.mockResolvedValue({ request_id: "r1", sent_to: "awa@example.com", full_name: "Awa Nkemelu", expires_at: null });
    const user = userEvent.setup();
    open("EMPLOYMENT_CONTRACT");
    const sign = await screen.findByRole("button", { name: "Send for Signature" });
    await waitFor(() => expect(sign).toBeEnabled());
    await user.click(sign);
    // The question names the address before anything goes (PEO-27).
    const ask = await screen.findByRole("dialog", { name: "Send the contract to sign?" });
    expect(await within(ask).findByText("awa@example.com")).toBeInTheDocument();
    await user.click(await screen.findByRole("button", { name: "Send" }));
    await waitFor(() => expect(sendToSign).toHaveBeenCalledWith("abc", { email: "awa@example.com", message: null, mail: {} }));
  });

  it("the contract's window says the pay is in it, and offers nothing to a role that does not see pay (PEO-07)", async () => {
    const opening = {
      external_signing: true, addresses: [{ email: "awa@example.com", where: ["WORK"] }], subject: "Employment contract // To sign",
      from: { mailboxes: [{ id: "11111111-1111-4111-8111-111111111111", address: "me@example.com" }], company: "hr@example.com", selected: null }, conversation: null,
    };
    getView.mockResolvedValue({
      ...CONTRACT, status: "ISSUED",
      signing: { company: { name: "A. Director", at: "2026-12-16T10:00:00Z", paper: false }, person: null, email: "awa@example.com", blocked: null },
    });
    pdfOf(1);
    sendToSign.mockResolvedValue({ request_id: "r1", sent_to: "awa@example.com", full_name: "Awa Nkemelu", expires_at: null });
    const user = userEvent.setup();
    const ask = async () => {
      const sign = await screen.findByRole("button", { name: "Send for Signature" });
      await waitFor(() => expect(sign).toBeEnabled());
      await user.click(sign);
      const dialog = await screen.findByRole("dialog", { name: "Send the contract to sign?" });
      await within(dialog).findByText("awa@example.com");
      return dialog;
    };
    sendOptions.mockResolvedValue({ ...opening, offers: "ALONE" });
    open("EMPLOYMENT_CONTRACT");
    const seen = await ask();
    expect(within(seen).getByRole("combobox", { name: /^Cc/ })).toBeInTheDocument();
    await user.click(within(seen).getByRole("button", { name: "About Cc" }));
    expect((await screen.findAllByText(/They will read the contract, the pay included\./)).length).toBeGreaterThan(0);
    await user.keyboard("{Escape}");
    await user.click(within(seen).getByRole("button", { name: "Cancel" }));

    sendOptions.mockResolvedValue({ ...opening, offers: "NONE" });
    const hidden = await ask();
    expect(within(hidden).queryByRole("combobox", { name: /^Cc/ })).toBeNull();
    for (const field of [/^From/, /^Subject/]) expect(within(hidden).queryByLabelText(field)).toBeNull();
    expect(within(hidden).queryByText("Attach to an Existing Conversation")).toBeNull();
    expect(within(hidden).getByLabelText("Message")).toBeInTheDocument();
    await user.click(within(hidden).getByRole("button", { name: "Send" }));
    await waitFor(() => expect(sendToSign).toHaveBeenCalledWith("abc", { email: "awa@example.com", message: null, mail: {} }));
  });

  it("one that was sent already is sent again from behind the dots", async () => {
    getView.mockResolvedValue(INVOICE);
    pdfOf(1);
    open("FINAL_INVOICE");
    expect(await dots()).toEqual(["Send Again"]);
    expect(screen.queryByRole("button", { name: "Send" })).toBeNull();
  });

  it("an email that failed left nothing sent: Send stays the main button", async () => {
    getView.mockResolvedValue({ ...INVOICE, history: [{ ...INVOICE.history[0], status: "FAILED" }] });
    pdfOf(1);
    open("FINAL_INVOICE");
    expect(await screen.findByRole("button", { name: "Send" })).toBeInTheDocument();
  });

  it("an invoice opens the composer with a human file name and no dash in its note", async () => {
    getView.mockResolvedValue(UNSENT_INVOICE);
    pdfOf(1);
    const routes = {
        "/document-templates/FINAL_INVOICE/abc/compose": {
          doc_type: "FINAL_INVOICE",
          record_id: "abc",
          language: "en",
          vault_id: "v1",
          filename: "Invoice FAC-2026-0042, Example Client SA.pdf",
          size: 48211,
          to: "ap@example.com",
          subject: "Invoice FAC-2026-0042",
          body: "Hello,",
          counterparty: null,
        },
    };
    const user = userEvent.setup();
    open("FINAL_INVOICE", routes);
    await user.click(await screen.findByRole("button", { name: "Send" }));
    const composer = await screen.findByTestId("composer");
    expect(within(composer).getByTestId("file")).toHaveTextContent("Invoice FAC-2026-0042, Example Client SA.pdf");
    expect(within(composer).getByTestId("subject")).toHaveTextContent("Invoice FAC-2026-0042");
    expect(within(composer).getByTestId("note").textContent).not.toMatch(/—|–|--/);
    expect(screen.queryByText("EMPLOYMENT_CONTRACT.pdf")).toBeNull();
  });

  it("shows the document's history in sentences", async () => {
    getView.mockResolvedValue(INVOICE);
    pdfOf(1);
    open("FINAL_INVOICE");
    expect(await screen.findByText("Emailed to ap@example.com")).toBeInTheDocument();
    expect(screen.getByText(/^16 Dec\.? 2026$/)).toBeInTheDocument();
  });

  // "Emailed to ..." stood beside an email TEST had withheld (E2E-119).
  const PASTS: { h: Partial<DocHistoryItem>; en: string; fr: string }[] = [
    { h: { status: "SENT" }, en: "Emailed to ap@example.com", fr: "Envoyé par e-mail à ap@example.com" },
    { h: { status: "SUPPRESSED" }, en: "Not sent to ap@example.com: TEST does not send emails", fr: "Non envoyé à ap@example.com : TEST n'envoie pas d'e-mails" },
    { h: { status: "FAILED" }, en: "The email to ap@example.com could not be sent", fr: "L'e-mail à ap@example.com n'a pas pu être envoyé" },
    { h: { kind: "returned" }, en: "The email to ap@example.com came back, not delivered", fr: "L'e-mail à ap@example.com est revenu sans être remis" },
    { h: { kind: "sign_link", status: "SENT", email_status: "SENT" }, en: "Signing link sent to ap@example.com", fr: "Lien de signature envoyé à ap@example.com" },
    { h: { kind: "sign_link", status: "SENT", email_status: "SUPPRESSED" }, en: "Signing link made for ap@example.com, not sent: TEST does not send emails", fr: "Lien de signature créé pour ap@example.com, non envoyé : TEST n'envoie pas d'e-mails" },
    { h: { kind: "sign_link", status: "SENT", email_status: "FAILED" }, en: "The signing link for ap@example.com could not be sent", fr: "Le lien de signature de ap@example.com n'a pas pu être envoyé" },
  ];
  it.each(PASTS)("says what became of an email: $en", async ({ h, en, fr }) => {
    getView.mockResolvedValue({ ...INVOICE, history: [{ ...INVOICE.history[0], ...h }] });
    pdfOf(1);
    const { unmount } = open("FINAL_INVOICE");
    expect(await screen.findByText(en)).toBeInTheDocument();
    unmount();
    await i18n.changeLanguage("fr");
    open("FINAL_INVOICE");
    expect(await screen.findByText(fr)).toBeInTheDocument();
  });

  // Pressing FR changed the button and never the paper (E2E-118).
  it("offers FR and EN on an invoice, and none on a quotation, which prints in its own language", async () => {
    getView.mockResolvedValue(INVOICE);
    pdfOf(1);
    const { unmount } = open("FINAL_INVOICE");
    expect(await screen.findByRole("group", { name: "Document Language" })).toBeInTheDocument();
    unmount();
    getView.mockResolvedValue({ ...INVOICE, doc_type: "QUOTATION", title: { en: "Quotation", fr: "Devis" }, module_key: "MOD-27", language: "en", language_fixed: true });
    open("QUOTATION");
    expect(await screen.findByText("Emailed to ap@example.com")).toBeInTheDocument();
    expect(screen.queryByRole("group", { name: "Document Language" })).toBeNull();
  });
});
