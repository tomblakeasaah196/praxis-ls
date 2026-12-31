/**
 * One supplier invoice on its own page (APP-51).
 *
 *   1. it names the invoice from the response alone, so a link from an alert or
 *      a chat card opens it with no list behind;
 *   2. it says where the invoice stands and whose turn it is;
 *   3. it is posted, approved, refused, paid for and reversed here, each asking
 *      first, and each offered only to whoever may (MOD-61: posting, refusing and
 *      reversing are `approve`; correcting, sending and asking for its payment
 *      are `edit`).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { axe } from "jest-axe";
import { renderScreen, type RouteFixture } from "@/test/screen-harness";
import { ApiError } from "@/lib/api-client";
import { todayISO } from "@/lib/format";
import { ShellContext } from "@/app/layout/shell-context";
import { EMPTY_SHELL_PREFS } from "@/lib/preferences";
import type { NavAccess } from "@/lib/nav-access";

const h = vi.hoisted(() => {
  const ok = () => vi.fn((..._a: unknown[]) => Promise.resolve({} as Record<string, unknown>));
  return { update: ok(), submit: ok(), post: ok(), refuse: ok(), reverse: ok(), pay: ok(), decide: vi.fn((..._a: unknown[]) => Promise.resolve(true)) };
});
vi.mock("@/lib/api-client", async () => (await import("@/test/screen-harness")).apiClientMock());
vi.mock("@/app/auth/auth-context", async () => (await import("@/test/screen-harness")).authContextMock());
vi.mock("@/lib/procurement-api", async (original) => ({
  ...(await original<object>()),
  updateSupplierInvoice: h.update,
  submitSupplierInvoice: h.submit,
  postSupplierInvoice: h.post,
  refuseSupplierInvoice: h.refuse,
  reverseSupplierInvoice: h.reverse,
}));
vi.mock("@/lib/costing-api", async (original) => ({ ...(await original<object>()), requestPayment: h.pay }));
vi.mock("@/features/governance/use-decide-approval", () => ({ useDecideApproval: () => [h.decide, null] }));

import { SupplierInvoice360Page } from "./supplier-invoice-360";

const ID = "dddddddd-4";
const HAULAGE = "11111111-1111-4111-8111-111111111111";
const CONTAINER = "33333333-3333-4333-8333-333333333333";
const LINE = { qty: "1.0000", tax_code_id: null, container_type_ref_id: null, dictionary_item_id: null, expense_account: "6051", account_label_en: "Office supplies", account_label_fr: "Fournitures de bureau", requires_analytic: false };
const standing = (over = {}) => ({ waiting: false, by_chain: false, refused_because: null as string | null, ...over });
const waits = (over = {}) => ({ approval_task_id: "t-1", on_record: false, waits_for: "Finance Manager", may_decide: true, can_override: false, ...over });
const DRAFT = {
  supplier_invoice_id: ID, ref: null as string | null, supplier_ref: "FT-10", supplier_id: "sup-1", supplier_name: "Example Haulage", status: "DRAFT",
  entity_id: "ent-1", company_name: "Demo Freight SARL", dossier_id: "file-1", dossier_ref: "FILE-2026-0001", no_po_reason: "OTHER", no_po_note: "Ordered by phone",
  invoice_date: "2026-12-10", due_on: "2027-01-09", entry_on: null as string | null, currency: "XAF", draft_ttc: 178875, vat_total: "28875.00", wht_total: "1000.00", amount_ttc: 0,
  lines: [
    { ...LINE, label: "Haulage", qty: "3.0000", unit_price: "20000.00", vat_amount: "11550", dictionary_item_id: HAULAGE, container_type_ref_id: CONTAINER, expense_account: "6131", account_label_en: "Third-party road transport", requires_analytic: true },
    { ...LINE, label: "Paper", unit_price: "90000.00", vat_amount: "17325" },
  ],
  payments: [] as object[], standing: standing(), approval: null, refusal: null,
};
const POSTED = { ...DRAFT, ref: "SIN-2026-0002", status: "POSTED_LOCKED", amount_ttc: 178875, owed: 177875, amount_paid: 0, entry_id: "je-1", standing: null };
const ASKED = { source_id: ID, cash_request_id: "cr-1", doc_number: "PAY-2026-0003", status: "SUBMITTED", left: 0 };

type Role = string[] | "ceo" | "unknown";
const page = (bill: object = DRAFT, { role = "ceo" as Role, routes = {} as Record<string, RouteFixture> } = {}) =>
  renderScreen(
    <ShellContext.Provider
      value={{
        access: { modules: ["MOD-61"], groups: [], byGroup: {}, isCeo: role === "ceo", version: "v", ...(Array.isArray(role) ? { actions: { "MOD-61": role } } : {}) } as unknown as NavAccess,
        ready: true, resolved: true, prefs: EMPTY_SHELL_PREFS, setPrefs: () => {}, grantNotice: null, dismissGrantNotice: () => {},
      }}
    >
      <SupplierInvoice360Page />
    </ShellContext.Provider>,
    { path: `/payments/payables/${ID}`, pattern: "/payments/payables/:billId", routes: { [`/supplier-invoices/${ID}`]: bill, "/entities": [{ entity_id: "ent-1", legal_name: "Demo Freight SARL", code: "DEMO" }], ...routes } },
  );
const asking = { "/cash-requests/asked-bills": [ASKED] };
const press = async (name: string) => userEvent.setup().click(await screen.findByRole("button", { name }));
const dialog = async () => within(await screen.findByRole("dialog"));

beforeEach(() => {
  vi.clearAllMocks();
});

describe("Supplier invoice: what its page says", () => {
  it("names the invoice, what was billed, what it says and what it is linked to, from the response alone", async () => {
    page(POSTED, { routes: asking });
    expect(await screen.findByRole("heading", { level: 1, name: "SIN-2026-0002" })).toBeInTheDocument();
    expect(screen.getByText("Haulage")).toBeInTheDocument();
    expect(screen.getByText("3 at 20,000 XAF")).toBeInTheDocument();
    expect(screen.getByText("Third-party road transport")).toBeInTheDocument();
    expect(screen.getByText("Demo Freight SARL")).toBeInTheDocument();
    expect(screen.getByText(/Ordered by phone/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Example Haulage/ })).toHaveAttribute("href", "/master/suppliers?focus=sup-1");
    expect(screen.getByRole("link", { name: /FILE-2026-0001/ })).toHaveAttribute("href", "/operations/files/file-1");
    expect(await screen.findByRole("link", { name: /PAY-2026-0003/ })).toHaveAttribute("href", "/payments/requests/cr-1");
    expect(screen.getByRole("button", { name: "View" })).toBeInTheDocument();
    expect(screen.getByText("In the books. Its payment is requested, and Finance pays it.")).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent(/POSTED_LOCKED|dddddddd/);
  });

  it("has a name before it has a number", async () => {
    page();
    expect(await screen.findByRole("heading", { level: 1, name: "Draft of FT-10" })).toBeInTheDocument();
  });

  it("reads well with a screen reader, sent back and paid alike", async () => {
    const back = page({ ...DRAFT, standing: standing({ by_chain: true, refused_because: "Wrong file" }), refusal: { by: "Grace Mbarga", at: "2026-12-30T10:00:00Z", note: "Wrong file" } });
    expect(await screen.findByText("Its approval was refused.")).toBeInTheDocument();
    expect(screen.getByText(/Grace Mbarga, 30/)).toBeInTheDocument();
    expect(await axe(back.container)).toHaveNoViolations();
    back.unmount();
    const paid = page({ ...POSTED, status: "PAID", owed: 0, amount_paid: 177875, payments: [{ payment_id: "p-1", amount: 177875, paid_on: "2026-12-29", note: null }] });
    expect(await screen.findByText("In the books, and paid.")).toBeInTheDocument();
    expect(await axe(paid.container)).toHaveNoViolations();
  });
});

/** INV-04: Post put a bill straight in the books, whatever approval chain the company had on them. */
describe("Supplier invoice: its approval", () => {
  it("one the chain decides is sent for approval on its day, never posted from here", async () => {
    page({ ...DRAFT, wht_total: "3300.00", standing: standing({ by_chain: true }) });
    await press("Submit for Approval");
    const box = await screen.findByRole("dialog");
    // Which bill it is, and what the supplier will be paid.
    expect(box).toHaveTextContent(/Example Haulage · FT-10Before VAT150,000VAT28,875Tax Withheld-3,300To Pay the Supplier175,575/);
    await userEvent.setup().click(within(box).getByRole("button", { name: "Submit for Approval" }));
    await waitFor(() => expect(h.submit).toHaveBeenCalledWith(ID, { entry_date: "2026-12-10" }));
    expect(await screen.findByText("Sent for approval.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Post" })).toBeNull();
    expect(h.post).not.toHaveBeenCalled();
  });

  it("sent back, it offers again the day it was sent with", async () => {
    page({ ...DRAFT, entry_on: "2027-01-01", standing: standing({ by_chain: true, refused_because: "Wrong file" }) });
    await press("Submit for Approval");
    await userEvent.setup().click((await dialog()).getByRole("button", { name: "Submit for Approval" }));
    await waitFor(() => expect(h.submit).toHaveBeenCalledWith(ID, { entry_date: "2027-01-01" }));
  });

  it("whoever the chain waits for answers it here", async () => {
    page({ ...DRAFT, standing: standing({ waiting: true, by_chain: true }), approval: waits() });
    expect(await screen.findByText("It waits for your approval. Read it, then approve or reject it.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
    await press("Approve");
    expect(h.decide).toHaveBeenCalledWith(expect.objectContaining({ approval_task_id: "t-1" }), "approve");
    await press("Reject");
    await waitFor(() => expect(h.decide).toHaveBeenCalledWith(expect.objectContaining({ approval_task_id: "t-1" }), "reject"));
    expect(h.post).not.toHaveBeenCalled();
  });

  it("while somebody else reads it, it says who and nobody changes it", async () => {
    page({ ...DRAFT, standing: standing({ waiting: true, by_chain: true }), approval: waits({ may_decide: false }) });
    expect(await screen.findByText("Waiting for approval: Finance Manager. It is locked while they decide.")).toBeInTheDocument();
    for (const name of ["Approve", "Reject", "Edit", "Submit for Approval", "Post"]) expect(screen.queryByRole("button", { name })).toBeNull();
  });

  it("with no chain, approving it posts it on its day, and refusing it says why", async () => {
    const user = userEvent.setup();
    page({ ...DRAFT, standing: standing({ waiting: true }), approval: waits({ on_record: true }) });
    expect(await screen.findByText("It waits for your approval. Approving it puts it in the books.")).toBeInTheDocument();
    await press("Approve");
    expect(h.post).not.toHaveBeenCalled();
    await user.click((await dialog()).getByRole("button", { name: "Approve and Post" }));
    await waitFor(() => expect(h.post).toHaveBeenCalledWith(ID, { entry_date: "2026-12-10" }));

    await press("Reject");
    const box = within(await screen.findByRole("dialog", { name: "Reject FT-10?" }));
    expect(box.getByRole("button", { name: "Reject the Invoice" })).toBeDisabled();
    h.refuse.mockRejectedValueOnce(new ApiError("ALREADY_POSTED", "It is in the books already.", 409));
    await user.type(box.getByRole("textbox"), "The paper costs 80,000");
    await user.click(box.getByRole("button", { name: "Reject the Invoice" }));
    // A refusal of the server is read there, and nothing typed is lost.
    expect(await box.findByText("It is in the books already.")).toBeInTheDocument();
    expect(box.getByRole("textbox")).toHaveValue("The paper costs 80,000");
    await user.click(box.getByRole("button", { name: "Reject the Invoice" }));
    await waitFor(() => expect(h.refuse).toHaveBeenLastCalledWith(ID, "The paper costs 80,000"));
    expect(h.decide).not.toHaveBeenCalled();
  });

  it("sent back, it says why, and is corrected without losing what the form does not show", async () => {
    const user = userEvent.setup();
    page({ ...DRAFT, standing: standing({ by_chain: true, refused_because: "The paper costs 80,000" }) });
    await press("Edit");
    const form = await dialog();
    expect(await form.findByText("The paper costs 80,000")).toBeInTheDocument();
    expect(form.getByRole("button", { name: "Supplier" })).toHaveTextContent("Example Haulage");
    expect(form.getByText("To Pay the Supplier").parentElement).toHaveTextContent("177,875");

    // The paper costs less than it was entered at: its VAT follows.
    const paper = form.getAllByRole("textbox", { name: "Before VAT" })[1];
    await user.clear(paper);
    await user.type(paper, "80000");
    await user.click(form.getByRole("button", { name: "Save Changes" }));
    await waitFor(() => expect(h.update).toHaveBeenCalledTimes(1));
    expect(h.update.mock.calls[0]).toEqual([ID, expect.objectContaining({
      entity_id: "ent-1", supplier_id: "sup-1", po_id: null, no_po_reason: "OTHER", no_po_note: "Ordered by phone", dossier_id: "file-1", supplier_ref: "FT-10", invoice_date: "2026-12-10", due_on: "2027-01-09", wht_total: 1000,
      lines: [
        expect.objectContaining({ dictionary_item_id: HAULAGE, qty: 3, unit_price: 20000, vat_amount: 11550, container_type_ref_id: CONTAINER, expense_account: "6131" }),
        expect.objectContaining({ label: "Paper", unit_price: 80000, vat_amount: 15400, expense_account: "6051" }),
      ],
    })]);
  });
});

/** E2E-88: a bill went into the books on the day somebody pressed Post, whatever its own date. */
describe("Supplier invoice: posting it", () => {
  it("goes into the books on its own date", async () => {
    page();
    await press("Post");
    await userEvent.setup().click((await dialog()).getByRole("button", { name: "Post" }));
    await waitFor(() => expect(h.post).toHaveBeenCalledWith(ID, { entry_date: "2026-12-10" }));
  });

  it("offers the first open day when its month is not open", async () => {
    const user = userEvent.setup();
    h.post.mockRejectedValueOnce(new ApiError("PERIOD_NOT_OPEN", "The server's own words.", 422, { books: { day: "2026-12-10", reason: "NO_MONTH", first_open: "2027-01-01" } } as never));
    page();
    await press("Post");
    const form = await dialog();
    await user.click(form.getByRole("button", { name: "Post" }));
    expect(await form.findByText("The books have no month for 10/12/2026. The first open month starts on 01/01/2027.")).toBeInTheDocument();
    expect(form.getByRole("button", { name: "Post" })).toBeDisabled();
    await user.click(form.getByRole("button", { name: "Use 01/01/2027" }));
    await user.click(form.getByRole("button", { name: "Post" }));
    await waitFor(() => expect(h.post).toHaveBeenLastCalledWith(ID, { entry_date: "2027-01-01" }));
  });
});

describe("Supplier invoice: its payment", () => {
  it("asks for what nobody asked for yet, once the reader agrees", async () => {
    h.pay.mockResolvedValueOnce({ doc_number: "PAY-2026-0009" });
    page(POSTED, { routes: { "/cash-requests/asked-bills": [{ ...ASKED, left: 77875 }] } });
    await screen.findByRole("link", { name: /PAY-2026-0003/ });
    await press("Request Payment");
    const box = await dialog();
    expect(box.getByText("Finance is asked to pay 77,875 XAF to Example Haulage. Nothing leaves until they approve and pay it.")).toBeInTheDocument();
    expect(h.pay).not.toHaveBeenCalled();
    await userEvent.setup().click(box.getByRole("button", { name: "Request Payment" }));
    await waitFor(() => expect(h.pay).toHaveBeenCalledWith({ source_kind: "SUPPLIER_INVOICE", source_id: ID }));
    expect(await screen.findByText("Payment request PAY-2026-0009 sent to Finance")).toBeInTheDocument();
  });

  it("does not ask twice: posted, it asked for its payment by itself (BIL-09)", async () => {
    page(POSTED, { routes: asking });
    await screen.findByRole("link", { name: /PAY-2026-0003/ });
    expect(screen.queryByRole("button", { name: "Request Payment" })).toBeNull();
  });
});

/** E2E-109: the reversal never asked its day, and was refused when today has no open month. */
describe("Supplier invoice: reversing it", () => {
  it("asks the day, and offers the first open one when today's month is not open", async () => {
    const user = userEvent.setup();
    h.reverse.mockRejectedValueOnce(new ApiError("NO_PERIOD", "The server's own words.", 422, { books: { day: todayISO(), reason: "NO_MONTH", first_open: "2027-01-01" } } as never));
    page(POSTED, { routes: asking });
    await press("Supplier invoice actions");
    const items = (await screen.findAllByRole("menuitem")).map((m) => m.textContent);
    expect(items.at(-1)).toBe("Reverse the Invoice");
    await user.click(screen.getByRole("menuitem", { name: "Reverse the Invoice" }));
    const form = await dialog();
    await user.type(form.getByRole("textbox", { name: /^Reason/ }), "Entered twice");
    await user.click(form.getByRole("button", { name: "Reverse Invoice" }));
    await waitFor(() => expect(h.reverse).toHaveBeenLastCalledWith(ID, { reason: "Entered twice", entry_date: todayISO() }));
    expect(await form.findByText(/The first open month starts on 01\/01\/2027\./)).toBeInTheDocument();
    expect(form.getByRole("button", { name: "Reverse Invoice" })).toBeDisabled();
    await user.click(form.getByRole("button", { name: "Use 01/01/2027" }));
    await user.click(form.getByRole("button", { name: "Reverse Invoice" }));
    await waitFor(() => expect(h.reverse).toHaveBeenLastCalledWith(ID, { reason: "Entered twice", entry_date: "2027-01-01" }));
  });
});

/**
 * The rows drew Post, Reverse and Request Payment for a role that could only
 * read the list (access sweep, 08/12/2026). The page keeps what was repaired then.
 */
describe("Supplier invoice: the page follows the grant each move needs", () => {
  const WATCHED = ["Submit for Approval", "Post", "Approve", "Reject", "Edit", "Request Payment", "Reverse the Invoice", "View"];
  const BILLS = {
    draft: DRAFT,
    chained: { ...DRAFT, standing: standing({ by_chain: true }) },
    asked: { ...DRAFT, standing: standing({ waiting: true }), approval: waits({ on_record: true, may_decide: false }) },
    posted: POSTED,
  };
  async function offered(role: Role, which: keyof typeof BILLS) {
    const view = page(BILLS[which], { role });
    await screen.findByRole("heading", { level: 1 });
    const names = screen.queryAllByRole("button").map((b) => b.getAttribute("aria-label") || b.textContent?.trim() || "");
    await userEvent.setup().click(screen.getByRole("button", { name: "Supplier invoice actions" }));
    names.push(...(await screen.findAllByRole("menuitem")).map((m) => m.textContent?.trim() || ""));
    view.unmount();
    return names.filter((n) => WATCHED.includes(n)).sort();
  }

  it("a role that can only read sees the paper and no move", async () => {
    for (const which of Object.keys(BILLS) as (keyof typeof BILLS)[]) expect([which, await offered([], which)]).toEqual([which, ["View"]]);
  });

  it("a clerk with `edit` corrects it, sends it and asks for its payment, and is not shown the decisions", async () => {
    const clerk = ["create", "edit"];
    expect(await offered(clerk, "draft")).toEqual(["Edit", "Submit for Approval", "View"]);
    expect(await offered(clerk, "chained")).toEqual(["Edit", "Submit for Approval", "View"]);
    expect(await offered(clerk, "asked")).toEqual(["Edit", "View"]);
    expect(await offered(clerk, "posted")).toEqual(["Request Payment", "View"]);
  });

  it("an approver posts, answers and reverses, and is not shown the clerk's moves", async () => {
    expect(await offered(["approve"], "draft")).toEqual(["Post", "View"]);
    expect(await offered(["approve"], "chained")).toEqual(["View"]);
    expect(await offered(["approve"], "asked")).toEqual(["Approve", "Reject", "View"]);
    expect(await offered(["approve"], "posted")).toEqual(["Reverse the Invoice", "View"]);
  });

  it.each(["ceo", "unknown"] as const)("everything is offered to %s: the CEO, or while the server did not say", async (role) => {
    expect(await offered(role, "draft")).toEqual(["Edit", "Post", "View"]);
    expect(await offered(role, "posted")).toEqual(["Request Payment", "Reverse the Invoice", "View"]);
  });
});
