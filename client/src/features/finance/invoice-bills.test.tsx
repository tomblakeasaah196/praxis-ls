/**
 * The supporting bills where the invoice itself is worked on (BIL-05): a bill
 * added to a charge, what each line's bills come to, and what stands in the
 * way of an invoice, always with the way to it.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ShellContext } from "@/app/layout/shell-context";
import { ApiError } from "@/lib/api-client";
import type * as Api from "@/lib/invoice-package-api";
import type { NavAccess } from "@/lib/nav-access";
import { EMPTY_SHELL_PREFS } from "@/lib/preferences";
import { renderScreen } from "@/test/screen-harness";
import { FileNotReady } from "./file-not-ready";
import { fileRefused } from "./file-not-ready-data";
import { BillsNotReady, LineBills } from "./invoice-bills";
import { packageRefusal } from "./invoice-bills-data";
import type { InvoiceLine } from "./invoice-lines";
import { AddBillDialog } from "./supporting-bill-add";

const INVOICE = "11111111-1111-4111-8111-111111111111";
const CARRIER = "22222222-2222-4222-8222-222222222222";

const h = vi.hoisted(() => ({ add: vi.fn(), upload: vi.fn(), documents: [] as unknown[] }));
vi.mock("@/lib/api-client", async () => (await import("@/test/screen-harness")).apiClientMock());
vi.mock("@/lib/invoice-package-api", async (importOriginal) => ({
  ...(await importOriginal<typeof Api>()),
  addInvoiceBill: h.add,
  uploadInvoiceBill: h.upload,
  listInvoiceFileDocuments: async () => h.documents,
}));

const charge = (over: Partial<Api.InvoiceCharge> = {}): Api.InvoiceCharge => ({
  dictionary_item_id: CARRIER, label: "Shipping Line Charges", label_en: "Shipping Line Charges", label_fr: "Frais de compagnie maritime", family: { en: "Port Charges", fr: "Frais portuaires" },
  repaid: true, line_nos: [1], billed: 90000, covered: 30000, bills: [], reason: null, reason_by_name: null, reason_at: null, state: "MISMATCH", ...over,
});
const packWith = (c: Api.InvoiceCharge, editable = true) => ({ invoice: { invoice_id: INVOICE }, charges: [c], editable }) as unknown as Api.InvoicePackage;
const line = (amount: string) => ({ dictionary_item_id: CARRIER, label: "Shipping Line Charges", qty: "1", amount, is_disbursement: true }) as unknown as InvoiceLine;

function show(ui: React.ReactElement, isCeo = true) {
  const access = { modules: ["MOD-51", "MOD-39", "MOD-46"], groups: [], byGroup: {}, isCeo, version: "v", actions: { "MOD-46": { view: true } } } as unknown as NavAccess;
  return renderScreen(
    <ShellContext.Provider value={{ access, ready: true, resolved: true, prefs: EMPTY_SHELL_PREFS, setPrefs: () => {}, grantNotice: null, dismissGrantNotice: () => {} }}>{ui}</ShellContext.Provider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  h.documents = [
    { doc_id: "slip", file_name: "port-slip.pdf", kind_en: "Receipt", kind_fr: "Reçu", uploaded_by_name: "Awa", uploaded_at: "2026-12-20T09:00:00Z" },
    { doc_id: "there", file_name: "already-there.pdf", kind_en: null, kind_fr: null, uploaded_by_name: null, uploaded_at: null },
  ];
});

describe("adding a bill", () => {
  it("proposes what is left to prove, and takes a new file with its amount and its note", async () => {
    const user = userEvent.setup();
    const onAdded = vi.fn();
    h.upload.mockResolvedValue({ stage: "DRAFT" });
    show(<AddBillDialog invoiceId={INVOICE} charge={charge()} onClose={() => {}} onAdded={onAdded} />);
    const amount = await screen.findByLabelText(/Amount on the Bill/);
    expect(amount).toHaveValue("60,000");
    await user.type(screen.getByRole("textbox", { name: /Note for the Client/ }), "Second visit");
    await user.upload(document.querySelector<HTMLInputElement>('input[type="file"]')!, new File(["%PDF-1.7"], "bill.pdf", { type: "application/pdf" }));
    // Picked is not sent: the amount goes with it.
    expect(h.upload).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Add Bill" }));
    await waitFor(() => expect(onAdded).toHaveBeenCalledWith({ stage: "DRAFT" }));
    expect(h.upload.mock.calls[0][2]).toEqual({ dictionary_item_id: CARRIER, amount: "60000", note: "Second visit" });
  });

  it("takes a document the file already has, and offers none that is already on the charge", async () => {
    const user = userEvent.setup();
    h.add.mockResolvedValue({ stage: "DRAFT" });
    const onAdded = vi.fn();
    show(<AddBillDialog invoiceId={INVOICE} charge={charge({ bills: [{ doc_id: "there" } as Api.InvoiceBill] })} onClose={() => {}} onAdded={onAdded} />);
    await user.click(await screen.findByText("Already in This File"));
    await user.click(await screen.findByRole("radio", { name: /port-slip\.pdf/ }));
    expect(screen.queryByText("already-there.pdf")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Add Bill" }));
    await waitFor(() => expect(h.add).toHaveBeenCalledWith(INVOICE, { dictionary_item_id: CARRIER, doc_id: "slip", amount: 60000, note: null }));
    expect(onAdded).toHaveBeenCalled();
  });

  it("asks for what is missing instead of sending it", async () => {
    const user = userEvent.setup();
    show(<AddBillDialog invoiceId={INVOICE} charge={charge()} onClose={() => {}} onAdded={() => {}} />);
    await user.click(await screen.findByRole("button", { name: "Add Bill" }));
    expect(await screen.findByText("Choose the bill to upload.")).toBeInTheDocument();
    await user.clear(screen.getByLabelText(/Amount on the Bill/));
    await user.click(screen.getByRole("button", { name: "Add Bill" }));
    expect(await screen.findByText("Enter the amount on this bill.")).toBeInTheDocument();
    expect(h.upload).not.toHaveBeenCalled();
  });
});

describe("under a line of the worksheet", () => {
  const bills = [{ doc_id: "a", included: true, amount: 90000 } as Api.InvoiceBill];
  const under = (c: Api.InvoiceCharge, lines = [line("90000")], editable = true) =>
    show(<LineBills at={lines.length - 1} lines={lines} pack={packWith(c, editable)} decimals={0} onPack={() => {}} />);

  it("compares its bills with the amount as it is typed, before it is saved", async () => {
    const { unmount } = under(charge({ covered: 90000, bills }));
    expect(await screen.findByText("Bills: 90,000 XAF for 90,000 XAF invoiced.")).not.toHaveClass("text-warn");
    unmount();
    under(charge({ covered: 90000, bills }), [line("95000")]);
    expect(await screen.findByText("Bills: 90,000 XAF for 95,000 XAF invoiced.")).toHaveClass("text-warn");
  });

  it("adds up the lines of one charge, and says it once, under the last", async () => {
    under(charge({ billed: 90000, covered: 90000, bills }), [line("60000"), line("30000")]);
    expect(await screen.findByText("Bills: 90,000 XAF for 90,000 XAF invoiced.")).toBeInTheDocument();
  });

  it("says there is no bill, and offers one only while the bills can change", async () => {
    const { unmount } = under(charge({ covered: 0 }));
    expect(await screen.findByText("No bill yet.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add a Bill" })).toBeInTheDocument();
    unmount();
    under(charge({ covered: 0, reason: "No receipt is given." }), [line("90000")], false);
    expect(await screen.findByText("No bill, and the reason is written.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Add a Bill" })).toBeNull();
  });
});

describe("what stands in the way of an invoice", () => {
  const blockers: Api.PackageBlocker[] = [
    { code: "NO_BILL", dictionary_item_id: CARRIER, label: "Shipping Line Charges", label_en: "Shipping Line Charges", label_fr: "Frais", billed: 90000, covered: 0 },
    { code: "FILE_UNREADABLE", doc_id: "a", file_name: "slip.pdf" },
  ];

  it("its bills, each named, with the way to them", async () => {
    show(<BillsNotReady invoiceId={INVOICE} blockers={blockers} />);
    expect(await screen.findByText("Shipping Line Charges has no bill.")).toBeInTheDocument();
    expect(screen.getByText(/slip\.pdf/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open Supporting Bills" })).toHaveAttribute("href", `/billing/invoices/${INVOICE}?tab=bills`);
  });

  it("its file, whose reconciliation is not settled, with the way to it", async () => {
    show(<FileNotReady file={{ dossier_id: "file-1", why_not: "The reconciliation of file SLI-0042 is with Finance.", cause: "RECONCILIATION", costing_id: "c-1" }} />);
    expect(await screen.findByText("This file cannot be invoiced yet")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open Its Reconciliation" })).toHaveAttribute("href", "/costing/reconciliation?dossier=file-1");
  });

  // Sent to the reconciliation, people found a page where nothing could be done (INV-52).
  it("its costing, when that is what is missing, with the way to it or to making it", async () => {
    const { unmount } = show(<FileNotReady file={{ dossier_id: "file-1", why_not: "Its costing is not approved.", cause: "COSTING_NOT_APPROVED", costing_id: "c-1" }} />);
    expect(await screen.findByRole("link", { name: "Open Its Costing" })).toHaveAttribute("href", "/costing/costing/c-1");
    expect(screen.queryByRole("link", { name: "Open Its Reconciliation" })).toBeNull();
    unmount();
    show(<FileNotReady file={{ dossier_id: "file-1", why_not: "It has no costing.", cause: "NO_COSTING", costing_id: null }} />);
    expect(await screen.findByRole("link", { name: "Make Its Costing" })).toHaveAttribute("href", "/costing/costing?dossier_id=file-1");
  });

  it("its costing, said without a button to somebody who may not make one", async () => {
    show(<FileNotReady file={{ dossier_id: "file-1", why_not: "It has no costing.", cause: "NO_COSTING", costing_id: null }} />, false);
    expect(await screen.findByText("It has no costing.")).toBeInTheDocument();
    expect(screen.queryByText("Make Its Costing")).toBeNull();
  });

  it("a refusal of the server carries the same, for the windows that only learn it then", () => {
    const why = "This file's costing is not approved yet.";
    const at = { dossier_id: "file-1", cause: "COSTING_NOT_APPROVED", costing_id: "c-1" };
    expect(fileRefused(new ApiError("RECONCILIATION_UNSETTLED", why, 422, at as never))).toMatchObject({ ...at, why_not: why });
    expect(fileRefused(new ApiError("BAD_STATE", "Already sent.", 422))).toBeNull();
  });

  it("a refusal of the server names the same things, and any other keeps its own words", () => {
    const refused = new ApiError("PACKAGE_FILE_UNREADABLE", "refused", 422, { blockers } as never);
    expect(packageRefusal(refused)).toMatch(/^Shipping Line Charges has no bill\. .*slip\.pdf/);
    expect(packageRefusal(new ApiError("BAD_STATE", "Already sent.", 422))).toBe("Already sent.");
  });
});
