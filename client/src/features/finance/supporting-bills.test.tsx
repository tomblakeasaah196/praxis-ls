/**
 * Supporting Bills, the second tab of an invoice's page (BIL-05, APP-51).
 *
 * What the person sees decides whether an invoice leaves: what does not agree
 * is named with the way to it, one thing is offered to do next, and nothing is
 * offered to somebody who may only read.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { axe } from "jest-axe";
import { ShellContext } from "@/app/layout/shell-context";
import { setLang } from "@/lib/i18n";
import type * as Api from "@/lib/invoice-package-api";
import type { NavAccess } from "@/lib/nav-access";
import { EMPTY_SHELL_PREFS } from "@/lib/preferences";
import { renderScreen } from "@/test/screen-harness";
import { Invoice360Page } from "./invoice-360";

const INVOICE = "11111111-1111-4111-8111-111111111111";
const CARRIER = "22222222-2222-4222-8222-222222222222";
const DUTIES = "33333333-3333-4333-8333-333333333333";
const FEE = "44444444-4444-4444-8444-444444444444";

const h = vi.hoisted(() => ({
  pack: null as unknown,
  files: [] as unknown[],
  change: vi.fn(),
  reason: vi.fn(),
  submit: vi.fn(),
  withdraw: vi.fn(),
  remove: vi.fn(),
  stop: vi.fn(),
}));
vi.mock("@/lib/api-client", async () => (await import("@/test/screen-harness")).apiClientMock());
vi.mock("@/app/auth/auth-context", async () => (await import("@/test/screen-harness")).authContextMock());
vi.mock("@/lib/invoice-package-api", async (importOriginal) => ({
  ...(await importOriginal<typeof Api>()),
  getInvoicePackage: async () => h.pack,
  checkInvoicePackage: async () => ({ files: h.files, blockers: [] }),
  changeInvoiceBill: h.change,
  giveInvoiceReason: h.reason,
  submitInvoicePackage: h.submit,
  withdrawInvoicePackage: h.withdraw,
  removeInvoiceBill: h.remove,
  stopSharingInvoice: h.stop,
}));

const bill = (over: Partial<Api.InvoiceBill> = {}): Api.InvoiceBill => ({
  doc_id: "doc-1", dictionary_item_id: CARRIER, file_name: "carrier.pdf", content_type: "application/pdf", uploaded_at: "2026-12-20T09:00:00Z", uploaded_by_name: "Awa",
  source: "SHEET", sheet_note: null, state: "ON_FILE", amount: 90000, note: null, included: true, used_elsewhere: 0, removable: false, uploaded_here: false,
  charge: { label: "Shipping Line Charges", label_en: "Shipping Line Charges", label_fr: "Frais de compagnie maritime" }, ...over,
});
const charge = (over: Partial<Api.InvoiceCharge> = {}): Api.InvoiceCharge => ({
  dictionary_item_id: CARRIER, label: "Shipping Line Charges", label_en: "Shipping Line Charges", label_fr: "Frais de compagnie maritime", family: { en: "Port Charges", fr: "Frais portuaires" },
  repaid: true, line_nos: [1], billed: 90000, covered: 90000, bills: [bill()], reason: null, reason_by_name: null, reason_at: null, state: "MATCHED", ...over,
});
const duties = (over: Partial<Api.InvoiceCharge> = {}) =>
  charge({ dictionary_item_id: DUTIES, label: "Customs Duties", label_en: "Customs Duties", label_fr: "Droits de douane", line_nos: [2], billed: 400000, covered: 0, bills: [], state: "NO_BILL", ...over });
const noBill: Api.PackageBlocker = { code: "NO_BILL", dictionary_item_id: DUTIES, label: "Customs Duties", label_en: "Customs Duties", label_fr: "Droits de douane", billed: 400000, covered: 0 };

const pack = (over: Partial<Api.InvoicePackage> = {}): Api.InvoicePackage => ({
  invoice: { invoice_id: INVOICE, doc_number: null, status: "DRAFT", issued: false, currency: "XAF", total_ttc: 90000, client_id: "c", client_name: "Example Imports", dossier_id: "d", dossier_ref: "SLI-0042" },
  sheet_status: "SETTLED", stage: "DRAFT", editable: true, may_explain_difference: false, approval_note: null, submitted_at: null,
  charges: [charge()], others: [], blockers: [], totals: { billed: 90000, covered: 90000, documents: 1 }, sends: [], portal: null, ...over,
});
const issued = (over: Partial<Api.InvoicePackage> = {}) =>
  pack({ stage: "APPROVED", invoice: { ...pack().invoice, doc_number: "FA-2026-0012", status: "POSTED_LOCKED", issued: true }, ...over });

/** The invoice they are of, as its page reads it. */
const record = ({ invoice }: Api.InvoicePackage) => ({
  ...invoice, type: "FINAL", entity_id: "e", company_name: "Demo Freight SARL", quotation_ref: null, lines: [], lines_ht: 90000, invoice_date: "2026-12-20", payment_due_on: null,
  owed: invoice.issued ? 90000 : null, paid: invoice.issued ? 0 : null, credited: invoice.issued ? 0 : null, payments: [], credit_notes: [], approval: null, refusal: null, needs_approval: invoice.issued ? null : true,
});

function open(next: Api.InvoicePackage, actions = ["view", "edit"]) {
  h.pack = next;
  const access = { modules: ["MOD-51"], groups: [], byGroup: {}, isCeo: false, version: "v", actions: { "MOD-51": actions } } as unknown as NavAccess;
  return renderScreen(
    <ShellContext.Provider value={{ access, ready: true, resolved: true, prefs: EMPTY_SHELL_PREFS, setPrefs: () => {}, grantNotice: null, dismissGrantNotice: () => {} }}>
      <Invoice360Page />
    </ShellContext.Provider>,
    { path: `/billing/invoices/${INVOICE}?tab=bills`, pattern: "/billing/invoices/:invoiceId", routes: { [`/final-invoices/${INVOICE}`]: record(next) } },
  );
}
const side = () => screen.findByRole("complementary", { name: "Documents in the Package" });
const dialog = async () => within(await screen.findByRole("dialog"));

beforeEach(() => {
  vi.clearAllMocks();
  h.files = [{ doc_id: "doc-1", state: "OK", pages: 1 }];
  for (const f of [h.change, h.reason, h.submit, h.withdraw, h.remove]) f.mockResolvedValue(pack());
});

describe("before the invoice is submitted", () => {
  it("names what is missing, and holds the invoice back", async () => {
    open(pack({ charges: [charge(), duties()], blockers: [noBill] }));
    const box = await side();
    expect(within(box).getByText("1 thing to complete")).toBeInTheDocument();
    expect(within(box).getByRole("button", { name: "Customs Duties has no bill." })).toBeInTheDocument();
    expect(screen.getByText("A draft: 1 thing is still missing in its supporting bills. Complete them, then submit it.")).toBeInTheDocument();
    // The window that submits it says the same, and holds it back.
    await userEvent.setup().click(screen.getByRole("button", { name: "Submit for Approval" }));
    const window = await dialog();
    expect(await window.findByText("Its supporting bills are not complete")).toBeInTheDocument();
    expect(window.getByRole("button", { name: "Submit Invoice" })).toBeDisabled();
  });

  it("lets it go once every amount agrees and every file opens", async () => {
    const { container } = open(pack());
    const box = await side();
    expect(await within(box).findByText("Everything agrees, and every file opens.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Submit for Approval" })).toBeEnabled();
    expect(await axe(container)).toHaveNoViolations();
  });

  it("names a damaged file, with what to do about it, though the amounts agree", async () => {
    h.files = [{ doc_id: "doc-1", state: "UNREADABLE", pages: null }];
    open(pack());
    expect(await screen.findAllByText(/This file is damaged and cannot be opened/)).not.toHaveLength(0);
  });

  it("says by how much a charge and its bills differ", async () => {
    open(pack({ charges: [charge({ billed: 100000, state: "MISMATCH" })], blockers: [{ ...noBill, code: "MISMATCH", dictionary_item_id: CARRIER, label_en: "Shipping Line Charges", billed: 100000, covered: 90000 }] }));
    expect(await screen.findByText("10,000 XAF more on the invoice than on its bills.")).toBeInTheDocument();
    expect(screen.getByText("Does Not Match")).toBeInTheDocument();
    // Corrected on the invoice or on the bill, never explained away.
    expect(screen.queryByText("Explain the Difference")).toBeNull();
  });

  it("takes a reason when there is no bill, and asks for one long enough to mean something", async () => {
    const user = userEvent.setup();
    open(pack({ charges: [duties()], blockers: [noBill] }));
    await user.click(await screen.findByRole("button", { name: "There Is No Bill for This Charge" }));
    const box = screen.getByLabelText(/Why There Is No Bill/);
    await user.type(box, "Paid at a counter that gives no receipt.");
    await user.click(screen.getByRole("button", { name: /Save/ }));
    await waitFor(() => expect(h.reason).toHaveBeenCalledWith(INVOICE, { dictionary_item_id: DUTIES, reason: "Paid at a counter that gives no receipt." }));
  });
});

describe("a bill", () => {
  it("is ticked, valued and explained where it stands, each saved as it is made", async () => {
    const user = userEvent.setup();
    open(pack());
    const amount = await screen.findByLabelText("Amount on the Bill");
    await user.clear(amount);
    await user.type(amount, "85000");
    await user.tab();
    await waitFor(() => expect(h.change).toHaveBeenCalledWith(INVOICE, "doc-1", { dictionary_item_id: CARRIER, amount: 85000 }));
    await user.type(screen.getByLabelText("Note for the Client"), "Second visit");
    await user.tab();
    await waitFor(() => expect(h.change).toHaveBeenCalledWith(INVOICE, "doc-1", { dictionary_item_id: CARRIER, note: "Second visit" }));
    await user.click(screen.getByRole("checkbox", { name: /carrier\.pdf/ }));
    await waitFor(() => expect(h.change).toHaveBeenCalledWith(INVOICE, "doc-1", { dictionary_item_id: CARRIER, included: false }));
  });

  it("shows what Operations wrote on the sheet, and prints it for the client only when somebody says so", async () => {
    const user = userEvent.setup();
    open(pack({ charges: [charge({ bills: [bill({ sheet_note: "Rebate given at the counter" })] })] }));
    await user.click(await screen.findByRole("button", { name: "Use as Note" }));
    await waitFor(() => expect(h.change).toHaveBeenCalledWith(INVOICE, "doc-1", { dictionary_item_id: CARRIER, note: "Rebate given at the counter" }));
  });

  it("behind our own service warns that the client will read our cost, once it is ticked", async () => {
    const own = (included: boolean) => charge({ dictionary_item_id: FEE, repaid: false, state: "NOT_NEEDED", covered: null, bills: [bill({ dictionary_item_id: FEE, included })] });
    const { unmount } = open(pack({ charges: [own(false)] }));
    expect(await screen.findByText("Our Own Services")).toBeInTheDocument();
    expect(screen.queryByText("The client will read what this cost us.")).toBeNull();
    unmount();
    open(pack({ charges: [own(true)] }));
    expect(await screen.findByText("The client will read what this cost us.")).toBeInTheDocument();
  });

  it("we wrote for ourselves can never be ticked", async () => {
    open(pack({ charges: [charge({ bills: [bill({ state: "OURS", included: false })] })] }));
    expect(await screen.findByText("Internal Paper")).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: /carrier\.pdf/ })).toBeDisabled();
  });

  it("put here by hand can be taken off again, once confirmed", async () => {
    const user = userEvent.setup();
    open(pack({ charges: [charge({ bills: [bill({ source: "UPLOAD", removable: true, uploaded_here: true })] })] }));
    await user.click(await screen.findByRole("button", { name: "Take carrier.pdf Off This Invoice" }));
    expect(h.remove).not.toHaveBeenCalled();
    await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Take Off" }));
    await waitFor(() => expect(h.remove).toHaveBeenCalledWith(INVOICE, "doc-1", CARRIER));
  });
});

describe("the bills of a posted invoice", () => {
  it("say what the client was given: every copy that left, and the portal", async () => {
    open(issued({
      sends: [{ send_id: "s1", sent_at: "2026-12-28T10:00:00Z", sent_by_name: "Awa", to: "buyer@client.test", cc: [], language: "en", carried_by: "ATTACHED", on_portal: true, withheld: null, documents: [{}, {}], has_file: true }],
      portal: { published_at: "2026-12-28T10:00:00Z", published_by_name: "Awa", items: [{ doc_id: "doc-1" }] },
    }));
    const box = await side();
    expect(within(box).getByText("Emailed to buyer@client.test")).toBeInTheDocument();
    expect(within(box).getByRole("button", { name: /^Download what was sent on/ })).toBeInTheDocument();
    expect(within(box).getByText("Shared on the client's portal")).toBeInTheDocument();
  });

  it("ask for a new approval when something changed after the first", async () => {
    const user = userEvent.setup();
    open(issued({ stage: "TO_APPROVE", submitted_at: "2026-12-27T10:00:00Z" }));
    expect(await screen.findByText("In the books. Its supporting bills are still to be approved before both go to the client.")).toBeInTheDocument();
    expect(screen.getByText("Bills: Needs Approval")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Send to Client" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Send the Bills for Approval" }));
    expect(h.submit).not.toHaveBeenCalled();
    await user.click((await dialog()).getByRole("button", { name: "Send for Approval" }));
    await waitFor(() => expect(h.submit).toHaveBeenCalledWith(INVOICE));
  });

  it("wait while their approver reads them, and can be taken back", async () => {
    const user = userEvent.setup();
    open(issued({ stage: "PENDING", editable: false, approval: { approval_task_id: "t-1", waits_for: "Finance Manager", may_decide: false, can_override: false } }));
    expect(await screen.findByText("In the books. Its supporting bills wait for approval: Finance Manager.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Withdraw" }));
    expect(h.withdraw).not.toHaveBeenCalled();
    await user.click((await dialog()).getByRole("button", { name: "Take Back" }));
    await waitFor(() => expect(h.withdraw).toHaveBeenCalledWith(INVOICE));
  });

  it("say why they were sent back, and lead to what is still missing", async () => {
    open(issued({ stage: "REJECTED", refusal: { by: "Grace Mbarga", at: "2026-12-30T10:00:00Z", note: "The port slip is for another container." }, blockers: [noBill], charges: [duties()] }));
    expect(await screen.findByText("The port slip is for another container.")).toBeInTheDocument();
    expect(screen.getByText(/Grace Mbarga, 30/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Complete the Supporting Bills" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Send the Bills for Approval" })).toBeNull();
  });

  it("a refusal of the server names the bill it is about", async () => {
    const user = userEvent.setup();
    const { ApiError } = await import("@/lib/api-client");
    h.submit.mockRejectedValue(new ApiError("PACKAGE_FILE_UNREADABLE", "No.", 409, { blockers: [{ code: "FILE_PROTECTED", doc_id: "doc-1", file_name: "carrier.pdf" }] } as never));
    open(issued({ stage: "TO_APPROVE" }));
    await user.click(await screen.findByRole("button", { name: "Send the Bills for Approval" }));
    const window = await dialog();
    await user.click(window.getByRole("button", { name: "Send for Approval" }));
    expect(await window.findByText(/carrier\.pdf cannot go in the package.*protected by a password/)).toBeInTheDocument();
  });
});

it("somebody who may only read is offered nothing to change, submit or send", async () => {
  open(issued(), ["view"]);
  const box = await side();
  expect(screen.queryByRole("button", { name: /Send|Submit/ })).toBeNull();
  expect(screen.queryByRole("button", { name: "Add a Bill" })).toBeNull();
  expect(screen.queryByRole("textbox")).toBeNull();
  expect(within(box).getByRole("button", { name: "Preview the Package" })).toBeInTheDocument();
});

it("reads in French to a French reader, charges included", async () => {
  act(() => setLang("fr"));
  try {
    open(pack({ charges: [duties()], blockers: [noBill] }));
    expect(await screen.findByText("Charges remboursées par le client")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Droits de douane/ })).toHaveTextContent("pas de justificatif");
  } finally {
    act(() => setLang("en"));
  }
});
