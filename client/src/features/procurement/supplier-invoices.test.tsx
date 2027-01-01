/**
 * A supplier's bill, entered and read on screen (E2E-77).
 *
 * The costs a forwarder buys go to accounts followed file by file, which the
 * ledger refuses without a file: the form never asked for one, and the bill was
 * refused at posting, for good. Nor could it carry its VAT or the tax withheld.
 *
 * Picking the charge now says the rest: the account it is booked on, whether it
 * needs a file, and the VAT it deducts, which each charge has an account for.
 *
 * And the form asks first for the purchase order the bill is for, or why there
 * is none (BIL-06).
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { Route, Routes, useLocation } from "react-router-dom";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { choose, pickRow, untilOffered } from "@/test/choose";
import { apiError, fixtures, pageOf, renderScreen, type RouteFixture } from "@/test/screen-harness";
import { ApiError } from "@/lib/api-client";
import { todayISO } from "@/lib/format";
import { ShellContext } from "@/app/layout/shell-context";
import { EMPTY_SHELL_PREFS } from "@/lib/preferences";
import type { NavAccess } from "@/lib/nav-access";

const h = vi.hoisted(() => ({ create: vi.fn(), update: vi.fn(), submit: vi.fn(), post: vi.fn(), reverse: vi.fn() }));
vi.mock("@/lib/api-client", async () => (await import("@/test/screen-harness")).apiClientMock());
vi.mock("@/app/auth/auth-context", async () => (await import("@/test/screen-harness")).authContextMock());
vi.mock("@/lib/procurement-api", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  createSupplierInvoice: h.create,
  updateSupplierInvoice: h.update,
  submitSupplierInvoice: h.submit,
  postSupplierInvoice: h.post,
  reverseSupplierInvoice: h.reverse,
}));

import { SupplierInvoicesPage } from "./supplier-invoices";

const accessWith = (actions: string[], more: Record<string, string[]> = {}) =>
  ({ modules: ["MOD-61", ...Object.keys(more)], groups: [], byGroup: {}, isCeo: false, version: "v", actions: { "MOD-61": actions, ...more } }) as unknown as NavAccess;

const ACCOUNTS = [
  { code: "6131", label_en: "Third-party road transport", label_fr: "Transport routier tiers", class: 6, requires_analytic: true },
  { code: "6051", label_en: "Office supplies", label_fr: "Fournitures de bureau", class: 6, requires_analytic: false },
];
const HAULAGE = "11111111-1111-4111-8111-111111111111";
const PORT = "22222222-2222-4222-8222-222222222222";
const CHARGES = [
  { dictionary_item_id: HAULAGE, code: "#E023", label_en: "Road Haulage", label_fr: "Transport routier", direction: "EXPENSE", is_disbursement: false, is_active: true, siblings: [] },
  { dictionary_item_id: PORT, code: "#D096", label_en: "Port Charges", label_fr: "Frais portuaires", direction: "DISBURSEMENT", is_disbursement: true, is_active: true, siblings: [] },
];
const ORDER = {
  po_id: "44444444-4444-4444-8444-444444444444", ref: "DEMO-PO-2026-0003", status: "APPROVED_LOCKED", entity_id: "ent-1", supplier_id: "sup-1", supplier_name: "Example Haulage",
  dossier_id: "file-1", file_ref: "DEMO-SFI-2026-0007", currency: "XAF", total_ht: "300000.00", total_vat: "57750.00", total_ttc: "357750.00", due_on: null, ordered_on: "2026-12-01", billed_ht: "0",
};
const orderSearches: string[] = [];
const searches: string[] = [];
const ROUTES: Record<string, RouteFixture> = {
  "/financial-dictionary/search": (path: string) => {
    searches.push(path);
    const typed = (new URLSearchParams(path.split("?")[1]).get("q") || "").toLowerCase();
    return CHARGES.filter((c) => c.label_en.toLowerCase().includes(typed));
  },
  [`/supplier-invoices/charges/${HAULAGE}`]: {
    dictionary_item_id: HAULAGE, expense_account: "6131", account_label_en: "Third-party road transport", account_label_fr: "Transport routier tiers",
    requires_analytic: true, vat_rate_percent: "19.2500",
  },
  [`/supplier-invoices/charges/${PORT}`]: {
    dictionary_item_id: PORT, expense_account: "4731", account_label_en: "Paid for clients", account_label_fr: "Débours clients",
    requires_analytic: true, vat_rate_percent: null,
  },
  "/supplier-invoices/orders": (path: string) => {
    orderSearches.push(path);
    return [ORDER];
  },
  [`/supplier-invoices/orders/${ORDER.po_id}`]: {
    ...ORDER,
    lines: [{
      dictionary_item_id: HAULAGE, label: "Road Haulage", qty: "2.0000", unit_price: "150000.00", vat_amount: 57750, tax_code_id: null, container_type_ref_id: null,
      expense_account: "6131", account_label_en: "Third-party road transport", account_label_fr: "Transport routier tiers", requires_analytic: true,
    }],
  },
  // A file with no approved costing has no budget line to name.
  "/supplier-invoices/budget-lines": [],
  "/tax-jurisdictions": [{ jurisdiction_id: "cm", country_code: "CM" }],
  "/tax-jurisdictions/cm/codes": [{ tax_code_id: "std", code: "TVA_STD", kind: "VAT", rate_percent: "19.25", applies_to: "sales" }],
  "/entities": [{ entity_id: "ent-1", legal_name: "Demo Freight SARL", code: "DEMO" }],
  "/suppliers": (path: string) => {
    // Asked for the ones a bill may come from, the server leaves the others out (picker-pages.test.js).
    const all = [{ supplier_id: "sup-1", name: "Example Haulage" }, { supplier_id: "sup-2", name: "Not Checked Yet" }];
    return path.includes("usable=1") ? all.slice(0, 1) : all;
  },
  "/operations": [{ dossier_id: "file-1", ref: "DEMO-SFI-2026-0007", client_name: "Example Trading", entity_id: "ent-1" }],
  "/chart-of-accounts": (path: string) => {
    const typed = new URLSearchParams(path.split("?")[1]).get("q") || "";
    return ACCOUNTS.filter((a) => `${a.code} ${a.label_en}`.toLowerCase().includes(typed.toLowerCase()));
  },
  // What is posted and still to pay is added up by the server, over every page (register-pages.test.js).
  "/supplier-invoices": pageOf([
    { supplier_invoice_id: "aaaaaaaa-1", ref: null, supplier_ref: "FT-9", supplier_id: "sup-1", supplier_name: "Example Haulage", status: "DRAFT", invoice_date: "2026-12-10", order_ref: "DEMO-PO-2026-0009", amount_ttc: 0, draft_ttc: 357750, owed: null, approval: { waiting: false, by_chain: false, refused_because: null } },
    { supplier_invoice_id: "bbbbbbbb-2", ref: "DEMO-SIN-2026-0002", supplier_id: "sup-1", supplier_name: "Example Haulage", status: "POSTED_LOCKED", no_po_reason: "RENT", due_on: "2027-01-05", amount_ttc: 119250, owed: 113750, owed_xaf: 113750 },
    { supplier_invoice_id: "cccccccc-3", ref: "DEMO-SIN-2026-0001", supplier_id: "sup-1", supplier_name: "Example Haulage", status: "PAID", amount_ttc: 50000, amount_paid: 50000, owed: 0, owed_xaf: 0 },
  ], { posted: 1, owed: 113750 }),
};

const show = (actions = ["view", "create", "edit", "approve"], routes: Record<string, RouteFixture> = {}) =>
  renderScreen(
    <ShellContext.Provider value={{ access: accessWith(actions), ready: true, resolved: true, prefs: EMPTY_SHELL_PREFS, setPrefs: () => {}, grantNotice: null, dismissGrantNotice: () => {} }}>
      <SupplierInvoicesPage />
    </ShellContext.Provider>,
    { routes: { ...ROUTES, ...routes } },
  );

beforeEach(() => {
  searches.length = 0;
  orderSearches.length = 0;
  h.create.mockReset().mockResolvedValue({ supplier_invoice_id: "new" });
  for (const call of [h.update, h.submit, h.post, h.reverse]) call.mockReset().mockResolvedValue({});
});

describe("the list", () => {
  it("names a draft as one, with what its lines come to and the supplier's own number, never an internal code", async () => {
    show();
    const row = (await screen.findAllByText("FT-9"))[0].closest("tr") as HTMLElement;
    expect(row).toHaveTextContent(/Draft/);
    expect(row).toHaveTextContent(/357,750 XAF/);
    expect(document.body).not.toHaveTextContent(/aaaaaaaa/);
    expect(document.body).not.toHaveTextContent(/POSTED_LOCKED|Posted locked/);
  });

  it("says which order a bill is for, or why it has none, and shows what is owed with its due date", async () => {
    show();
    expect((await screen.findAllByText("FT-9"))[0].closest("tr")).toHaveTextContent("DEMO-PO-2026-0009");
    const rent = screen.getAllByText("DEMO-SIN-2026-0002")[0].closest("tr") as HTMLElement;
    expect(rent).toHaveTextContent("Rent");
    expect(rent).toHaveTextContent(/113,750 XAF/);
    expect(rent).toHaveTextContent("05 Jan 2027");
  });

  it("says what is still to pay, on all the pages", async () => {
    show();
    const tile = (await screen.findAllByText("Still to Pay"))[0].closest("div") as HTMLElement;
    await waitFor(() => expect(tile.parentElement).toHaveTextContent(/113,750 XAF/));
  });
});

/** E2E-88: a bill went into the books on the day somebody pressed Post, whatever its own date. */
describe("posting a bill", () => {
  const openPost = async (user: ReturnType<typeof userEvent.setup>) => {
    show();
    await user.click((await screen.findAllByRole("button", { name: "Post" }))[0]);
    return within(await screen.findByRole("dialog"));
  };

  it("goes into the books on the bill's own date", async () => {
    const user = userEvent.setup();
    const form = await openPost(user);
    await user.click(form.getByRole("button", { name: "Post" }));
    await waitFor(() => expect(h.post).toHaveBeenCalledWith("aaaaaaaa-1", { entry_date: "2026-12-10" }));
  });

  it("offers the first open day when the bill's month is not open", async () => {
    const user = userEvent.setup();
    h.post.mockRejectedValueOnce(new ApiError("PERIOD_NOT_OPEN", "The server's own words.", 422, { books: { day: "2026-12-10", reason: "NO_MONTH", first_open: "2027-01-01" } } as never));
    const form = await openPost(user);
    await user.click(form.getByRole("button", { name: "Post" }));
    expect(await form.findByText("The books have no month for 10/12/2026. The first open month starts on 01/01/2027.")).toBeInTheDocument();
    expect(form.getByRole("button", { name: "Post" })).toBeDisabled();
    await user.click(form.getByRole("button", { name: "Use 01/01/2027" }));
    await user.click(form.getByRole("button", { name: "Post" }));
    await waitFor(() => expect(h.post).toHaveBeenLastCalledWith("aaaaaaaa-1", { entry_date: "2027-01-01" }));
  });
});

/** E2E-109: the reversal never asked its day, and was refused when today has no open month. */
describe("reversing a bill", () => {
  it("asks the day, and offers the first open one when today's month is not open", async () => {
    const user = userEvent.setup();
    h.reverse.mockRejectedValueOnce(new ApiError("NO_PERIOD", "The server's own words.", 422, { books: { day: todayISO(), reason: "NO_MONTH", first_open: "2027-01-01" } } as never));
    show();
    const row = (await screen.findAllByText("DEMO-SIN-2026-0002"))[0].closest("tr") as HTMLElement;
    await user.click(within(row).getByRole("button", { name: "Reverse" }));
    const form = within(await screen.findByRole("dialog"));
    await user.type(form.getByRole("textbox", { name: /^Reason/ }), "Entered twice");
    await user.click(form.getByRole("button", { name: "Reverse Invoice" }));
    await waitFor(() => expect(h.reverse).toHaveBeenLastCalledWith("bbbbbbbb-2", { reason: "Entered twice", entry_date: todayISO() }));
    expect(await form.findByText(/The first open month starts on 01\/01\/2027\./)).toBeInTheDocument();
    expect(form.getByRole("button", { name: "Reverse Invoice" })).toBeDisabled();
    await user.click(form.getByRole("button", { name: "Use 01/01/2027" }));
    await user.click(form.getByRole("button", { name: "Reverse Invoice" }));
    await waitFor(() => expect(h.reverse).toHaveBeenLastCalledWith("bbbbbbbb-2", { reason: "Entered twice", entry_date: "2027-01-01" }));
  });
});

/** INV-04: Post put a bill straight in the books, whatever approval chain the company had on them. */
describe("a bill and its approval", () => {
  const BILL = { supplier_invoice_id: "dddddddd-4", ref: null, supplier_ref: "FT-10", supplier_id: "sup-1", supplier_name: "Example Haulage", status: "DRAFT", invoice_date: "2026-12-10", entry_on: null, draft_ttc: 178875, vat_total: "28875.00", wht_total: "3300.00", currency: "XAF" };
  type Approval = { waiting: boolean; by_chain: boolean; refused_because: string | null };
  const list = (approval: Approval, more = {}) => ({ "/supplier-invoices": [{ ...BILL, ...more, approval }] });
  const buttons = async () => {
    const row = (await screen.findAllByText("FT-10"))[0].closest("tr") as HTMLElement;
    return within(row).queryAllByRole("button").map((b) => b.textContent?.trim()).filter((name) => name !== "View");
  };

  it("one the chain decides is sent for approval on its day, never posted from here", async () => {
    const user = userEvent.setup();
    show(undefined, list({ waiting: false, by_chain: true, refused_because: null }));
    expect(await buttons()).toEqual(["Edit", "Submit for Approval"]);
    await user.click((await screen.findAllByRole("button", { name: "Submit for Approval" }))[0]);
    const dialog = await screen.findByRole("dialog");
    const form = within(dialog);
    // Which bill it is, and what the supplier will be paid.
    expect(dialog).toHaveTextContent(/Example Haulage · FT-10Before VAT150,000VAT28,875Tax Withheld-3,300To Pay the Supplier175,575/);
    await user.click(form.getByRole("button", { name: "Submit for Approval" }));
    await waitFor(() => expect(h.submit).toHaveBeenCalledWith("dddddddd-4", { entry_date: "2026-12-10" }));
    expect(await screen.findByText("Sent for approval.")).toBeInTheDocument();
    expect(h.post).not.toHaveBeenCalled();
  });

  it("while its approvers read it, it says so and nobody changes it", async () => {
    show(undefined, list({ waiting: true, by_chain: true, refused_because: null }));
    expect(await buttons()).toEqual([]);
    expect(screen.getAllByText("Waiting for approval").length).toBeGreaterThan(0);
  });

  it("with no chain, whoever may post it posts it; the others ask, once", async () => {
    const direct = { waiting: false, by_chain: false, refused_because: null };
    const { unmount } = show(undefined, list(direct));
    expect(await buttons()).toEqual(["Edit", "Post"]);
    unmount();
    const clerk = show(["view", "create", "edit"], list(direct));
    expect(await buttons()).toEqual(["Edit", "Submit for Approval"]);
    clerk.unmount();
    const asked = show(["view", "create", "edit"], list({ ...direct, waiting: true }));
    expect(await buttons()).toEqual(["Edit"]);
    asked.unmount();
    show(undefined, list({ ...direct, waiting: true }));
    expect(await buttons()).toEqual(["Edit", "Post"]);
  });

  it("sent back, it says why, and is corrected without losing what the form does not show", async () => {
    const user = userEvent.setup();
    const CONTAINER = "33333333-3333-4333-8333-333333333333";
    const refused = { waiting: false, by_chain: true, refused_because: "The paper costs 80,000" };
    const line = { qty: "1.0000", tax_code_id: null, container_type_ref_id: null, dictionary_item_id: null, expense_account: "6051", account_label_en: "Office supplies", account_label_fr: "Fournitures de bureau", requires_analytic: false };
    show(undefined, {
      ...list(refused, { entry_on: "2027-01-01" }),
      "/supplier-invoices/dddddddd-4": {
        ...BILL, entity_id: "ent-1", dossier_id: "file-1", no_po_reason: "OTHER", no_po_note: "Ordered by phone", due_on: "2027-01-09", currency: "XAF", wht_total: "1000.00",
        lines: [
          { ...line, label: "Haulage", qty: "3.0000", unit_price: "20000.00", vat_amount: "11550", dictionary_item_id: HAULAGE, container_type_ref_id: CONTAINER, expense_account: "6131", account_label_en: "Third-party road transport", requires_analytic: true },
          { ...line, label: "Paper", unit_price: "90000.00", vat_amount: "17325" },
        ],
      },
    });
    expect((await screen.findAllByText("Sent back: The paper costs 80,000")).length).toBeGreaterThan(0);
    await user.click((await screen.findAllByRole("button", { name: "Edit" }))[0]);
    const form = within(await screen.findByRole("dialog"));
    expect(await form.findByText("The paper costs 80,000")).toBeInTheDocument();
    expect(form.getByRole("button", { name: "Supplier" })).toHaveTextContent("Example Haulage");
    expect(form.getByText("To Pay the Supplier").parentElement).toHaveTextContent("177,875");

    // The paper costs less than it was entered at: its VAT follows.
    const paper = form.getAllByRole("textbox", { name: "Before VAT" })[1];
    await user.clear(paper);
    await user.type(paper, "80000");
    await user.click(form.getByRole("button", { name: "Save Changes" }));
    await waitFor(() => expect(h.update).toHaveBeenCalledTimes(1));
    expect(h.update.mock.calls[0]).toEqual(["dddddddd-4", expect.objectContaining({
      entity_id: "ent-1", supplier_id: "sup-1", po_id: null, no_po_reason: "OTHER", no_po_note: "Ordered by phone", dossier_id: "file-1", supplier_ref: "FT-10", invoice_date: "2026-12-10", due_on: "2027-01-09", wht_total: 1000,
      lines: [
        expect.objectContaining({ dictionary_item_id: HAULAGE, qty: 3, unit_price: 20000, vat_amount: 11550, container_type_ref_id: CONTAINER, expense_account: "6131" }),
        expect.objectContaining({ label: "Paper", unit_price: 80000, vat_amount: 15400, expense_account: "6051" }),
      ],
    })]);
    expect(h.create).not.toHaveBeenCalled();
  });

  it("offers again the day it was sent with", async () => {
    const user = userEvent.setup();
    show(undefined, list({ waiting: false, by_chain: true, refused_because: "Wrong file" }, { entry_on: "2027-01-01" }));
    await user.click((await screen.findAllByRole("button", { name: "Submit for Approval" }))[0]);
    await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Submit for Approval" }));
    await waitFor(() => expect(h.submit).toHaveBeenCalledWith("dddddddd-4", { entry_date: "2027-01-01" }));
  });
});

const openNew = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.click(await screen.findByRole("button", { name: "New Invoice" }));
  return within(await screen.findByRole("dialog"));
};
const saved = async (user: ReturnType<typeof userEvent.setup>, form: ReturnType<typeof within>) => {
  await waitFor(() => expect(form.getByRole("button", { name: "Create Draft" })).toBeEnabled());
  await user.click(form.getByRole("button", { name: "Create Draft" }));
  await waitFor(() => expect(h.create).toHaveBeenCalledTimes(1));
  return h.create.mock.calls[0][0];
};

/** INV-61: on an operations file the cash is asked first, and the supplier's invoice proves it. */
describe("a bill on an operations file", () => {
  const BUDGET = { container_type_code: null, container_type_en: null, container_type_fr: null, currency: "XAF", billed: 0, asked: 0, cash_request_id: null, cash_request_ref: null };
  const haulage = { ...BUDGET, costing_line_id: "line-haulage", label: "Road Haulage", dictionary_item_id: HAULAGE, item_label_en: "Road Haulage", item_label_fr: "Transport routier", budget_ttc: 400000, left: 400000 };
  const port = { ...BUDGET, costing_line_id: "line-port", label: "Port Charges", dictionary_item_id: PORT, item_label_en: "Port Charges", item_label_fr: "Frais portuaires", budget_ttc: 90000, left: 90000 };
  const COVERED = { costing_line_id: "line-haulage", label: "Road Haulage", cash_request_id: "req-1", cash_request_ref: "DEMO-REG-2027-0001", cash_given: true, left: 100000, currency: "XAF" };
  const Landed = () => {
    const at = useLocation();
    return <output>{JSON.stringify({ to: at.pathname + at.search, state: at.state })}</output>;
  };
  const showWith = (budget: unknown[], access: Record<string, string[]> = { "MOD-76": ["view", "edit"], "MOD-49": ["view"] }) =>
    renderScreen(
      <ShellContext.Provider value={{ access: accessWith(["view", "create", "edit", "approve"], access), ready: true, resolved: true, prefs: EMPTY_SHELL_PREFS, setPrefs: () => {}, grantNotice: null, dismissGrantNotice: () => {} }}>
        <Routes>
          <Route path="/" element={<SupplierInvoicesPage />} />
          <Route path="*" element={<Landed />} />
        </Routes>
      </ShellContext.Provider>,
      { routes: { ...ROUTES, "/supplier-invoices/budget-lines": budget } },
    );
  const filled = async (user: ReturnType<typeof userEvent.setup>) => {
    const form = await openNew(user);
    await user.click(form.getByRole("button", { name: "Purchase Order" }));
    await user.click(await screen.findByRole("option", { name: /DEMO-PO-2026-0003/ }));
    await form.findByRole("combobox", { name: /^Budget Line/ });
    return form;
  };

  it("names the budget line of its charge by itself, and another one when somebody says so", async () => {
    const user = userEvent.setup();
    showWith([haulage, port]);
    const form = await filled(user);
    const line = form.getByRole("combobox", { name: /^Budget Line/ });
    expect(line).toHaveTextContent("Road Haulage");
    choose(line, "Not in the Budget");
    expect((await saved(user, form)).lines).toEqual([expect.objectContaining({ not_budgeted: true })]);
    await user.click(await screen.findByRole("button", { name: "New Invoice" }));
  });

  it("asks which one when two budget lines are for the same charge", async () => {
    const user = userEvent.setup();
    showWith([haulage, { ...haulage, costing_line_id: "line-haulage-2", container_type_code: "40HC" }]);
    const form = await filled(user);
    expect(form.getByRole("button", { name: "Create Draft" })).toBeDisabled();
    choose(form.getByRole("combobox", { name: /^Budget Line/ }), "Road Haulage · 40HC");
    expect((await saved(user, form)).lines).toEqual([expect.objectContaining({ costing_line_id: "line-haulage-2" })]);
  });

  it("refused on a line a payment request covers, it goes to that payment with what was typed", async () => {
    const user = userEvent.setup();
    h.create.mockRejectedValueOnce(new ApiError("BILL_LINE_COVERED", "The server's own words.", 409, COVERED as never));
    showWith([{ ...haulage, asked: 300000, left: 100000, cash_request_ref: "DEMO-REG-2027-0001" }]);
    const form = await filled(user);
    expect(form.getByText(/^Covered in part by payment request DEMO-REG-2027-0001: 100,000.* is left to invoice here\.$/)).toBeInTheDocument();
    await user.type(form.getByLabelText("Supplier's Invoice Number"), "F-12");
    await saved(user, form);
    expect(await form.findByText("A Payment Request Already Covers This")).toBeInTheDocument();
    await user.click(form.getByRole("button", { name: "Attach It to That Request" }));
    expect(JSON.parse((await screen.findByRole("status")).textContent || "")).toEqual({
      to: "/costing/reconciliation?dossier=file-1&line=line-haulage",
      state: { invoice: { costing_line_id: "line-haulage", supplier: { id: "sup-1", name: "Example Haulage" }, supplier_ref: "F-12", invoice_date: todayISO(), amount: "357750", vat: "57750" } },
    });
  });

  it("offers only what the reader can do, and the request itself while it is not paid", async () => {
    const user = userEvent.setup();
    h.create.mockRejectedValueOnce(new ApiError("BILL_LINE_COVERED", "The server's own words.", 409, COVERED as never));
    const { unmount } = showWith([haulage], {});
    const form = await filled(user);
    await saved(user, form);
    expect(await form.findByText("A Payment Request Already Covers This")).toBeInTheDocument();
    expect(form.queryByRole("button", { name: "Attach It to That Request" })).toBeNull();
    unmount();

    h.create.mockReset().mockRejectedValueOnce(new ApiError("BILL_LINE_COVERED", "The server's own words.", 409, { ...COVERED, cash_given: false, cash_request_ref: null, left: 0 } as never));
    showWith([haulage]);
    const again = await filled(user);
    await saved(user, again);
    expect(await again.findByText(/is covered by a payment request that is not approved yet\..*Once it is paid, attach this invoice to it/)).toBeInTheDocument();
    await user.click(again.getByRole("button", { name: "Open the Payment Request" }));
    expect(await screen.findByRole("status")).toHaveTextContent("/payments/requests/req-1");
  });
});

/** BIL-06: the server took a purchase order, and no screen ever asked for one. */
describe("a bill and its purchase order", () => {
  const pickOrder = async (user: ReturnType<typeof userEvent.setup>, form: ReturnType<typeof within>) => {
    await user.click(form.getByRole("button", { name: "Purchase Order" }));
    await user.click(await screen.findByRole("option", { name: /DEMO-PO-2026-0003/ }));
    await waitFor(() => expect(form.getByRole("button", { name: "Purchase Order" })).toHaveTextContent("DEMO-PO-2026-0003 · Example Haulage"));
  };

  it("the order fills the supplier, the file and the lines, and the bill is saved on it", async () => {
    const user = userEvent.setup();
    show();
    const form = await openNew(user);
    await pickOrder(user, form);
    expect(orderSearches.length).toBeGreaterThan(0);
    const supplier = form.getByRole("button", { name: "Supplier" });
    expect(supplier).toHaveTextContent("Example Haulage");
    expect(supplier).toBeDisabled();
    // Compared before VAT, as the server does.
    expect(form.getByText("Order DEMO-PO-2026-0003, before VAT").parentElement).toHaveTextContent(/300,000/);
    expect(form.getByText("Same as the order")).toBeInTheDocument();
    expect(await saved(user, form)).toMatchObject({
      po_id: ORDER.po_id, no_po_reason: null, supplier_id: "sup-1", dossier_id: "file-1", currency: "XAF",
      // Two at 150,000, as ordered: the quantity is what the match compares.
      lines: [{ dictionary_item_id: HAULAGE, qty: 2, unit_price: 150000, vat_amount: 57750, expense_account: "6131" }],
    });
  });

  it("says how far the bill is from its order, with what was billed on it already", async () => {
    const user = userEvent.setup();
    show(undefined, { [`/supplier-invoices/orders/${ORDER.po_id}`]: { ...(ROUTES[`/supplier-invoices/orders/${ORDER.po_id}`] as object), billed_ht: "100000.00" } });
    const form = await openNew(user);
    await pickOrder(user, form);
    expect(form.getByText("Billed on it already").parentElement).toHaveTextContent(/100,000/);
    expect(form.getByText(/^100,000.* more than the order$/)).toBeInTheDocument();
    const before = form.getByRole("textbox", { name: "Before VAT" });
    await user.clear(before);
    await user.type(before, "150000");
    expect(form.getByText(/^50,000.* left to bill on the order$/)).toBeInTheDocument();
  });

  it("withholds what the order does, each part its share, until somebody types another amount (INV-33)", async () => {
    const user = userEvent.setup();
    show(undefined, { [`/supplier-invoices/orders/${ORDER.po_id}`]: { ...(ROUTES[`/supplier-invoices/orders/${ORDER.po_id}`] as object), withheld_rate: "5.5000" } });
    const form = await openNew(user);
    await pickOrder(user, form);
    const withheld = form.getByRole("textbox", { name: /^Tax Withheld/ });
    await waitFor(() => expect(withheld).toHaveValue("16,500"));
    expect(form.getByText("5.5% of the amount before VAT, as on the order.")).toBeInTheDocument();
    const before = form.getByRole("textbox", { name: "Before VAT" });
    await user.clear(before);
    await user.type(before, "100000");
    expect(withheld).toHaveValue("5,500");
    await user.clear(withheld);
    await user.type(withheld, "4000");
    await user.clear(before);
    await user.type(before, "300000");
    expect(withheld).toHaveValue("4,000");
    expect(form.queryByText(/as on the order\.$/)).toBeNull();
    expect(await saved(user, form)).toMatchObject({ wht_total: 4000 });
  });

  it("without one it cannot be saved until it says why and when it is due", async () => {
    const user = userEvent.setup();
    show();
    const form = await openNew(user);
    await pickRow(form.getByRole("button", { name: "Supplier" }), "Example Haulage");
    await user.click(form.getByRole("button", { name: "Not in the list: write it" }));
    await user.type(form.getByRole("textbox", { name: "What is billed, line 1" }), "January");
    await user.click(form.getByRole("button", { name: "Account" }));
    await user.type(await screen.findByRole("combobox", { name: "Account" }), "office");
    await user.click(await screen.findByRole("option", { name: /office/i }));
    await user.type(form.getByRole("textbox", { name: "Before VAT" }), "500000");
    const save = form.getByRole("button", { name: "Create Draft" });
    expect(save).toBeDisabled();

    await user.click(form.getByRole("button", { name: "This invoice has no purchase order" }));
    expect(form.queryByRole("button", { name: "Purchase Order" })).toBeNull();
    const why = form.getByRole("combobox", { name: /^Why There Is No Order/ });
    choose(why, "Another reason");
    await user.type(form.getByRole("textbox", { name: /^Due On/ }), "05012027");
    // Another reason is said in words.
    expect(save).toBeDisabled();
    await user.type(form.getByRole("textbox", { name: /^The Reason/ }), "Ordered by phone");
    expect(save).toBeEnabled();
    choose(why, "Rent");
    expect(await saved(user, form)).toMatchObject({ po_id: null, no_po_reason: "RENT", due_on: "2027-01-05" });
  });

  it("asks before it enters a number that differs from another only by its signs (INV-57)", async () => {
    const user = userEvent.setup();
    const alike = () => new ApiError("BILL_NUMBER_ALIKE", "refused", 409, { entered: "F-779", invoice_date: "2026-12-01", other_year: false, doc_number: null, supplier_invoice_id: "x" } as never);
    h.create.mockRejectedValueOnce(alike());
    show();
    const form = await openNew(user);
    await pickOrder(user, form);
    await user.type(form.getByLabelText("Supplier's Invoice Number"), "F779");
    await saved(user, form);
    expect(h.create.mock.calls[0][0]).not.toHaveProperty("accept_alike");
    expect(await screen.findByText("Is F779 another invoice than F-779?")).toBeInTheDocument();

    // Going back enters nothing, and the form is still there to be corrected.
    await user.click(screen.getByRole("button", { name: "Go Back" }));
    expect(h.create).toHaveBeenCalledTimes(1);
    h.create.mockRejectedValueOnce(alike());
    await user.click(form.getByRole("button", { name: "Create Draft" }));
    await user.click(await screen.findByRole("button", { name: "Yes, It Is Another One" }));
    await waitFor(() => expect(h.create).toHaveBeenCalledTimes(3));
    expect(h.create.mock.calls[2][0]).toMatchObject({ supplier_ref: "F779", accept_alike: true });
  });

  it("asks about the same number in the year before or after, with both dates (INV-57)", async () => {
    const user = userEvent.setup();
    h.create.mockRejectedValueOnce(new ApiError("BILL_NUMBER_ALIKE", "refused", 409, { entered: "0007", invoice_date: "2027-01-06", other_year: true, doc_number: null, supplier_invoice_id: "x" } as never));
    show();
    const form = await openNew(user);
    await pickOrder(user, form);
    await user.type(form.getByLabelText("Supplier's Invoice Number"), "0007");
    await saved(user, form);
    expect(await screen.findByText("Is this another invoice than 0007 of 06 Jan 2027?")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Yes, It Is Another One" }));
    await waitFor(() => expect(h.create).toHaveBeenCalledTimes(2));
    expect(h.create.mock.calls[1][0]).toMatchObject({ supplier_ref: "0007", accept_alike: true });
  });

  it("an order chosen after the lines were typed does not replace them, and sets the currency", async () => {
    const user = userEvent.setup();
    show(undefined, { [`/supplier-invoices/orders/${ORDER.po_id}`]: { ...(ROUTES[`/supplier-invoices/orders/${ORDER.po_id}`] as object), currency: "EUR" } });
    const form = await openNew(user);
    await user.type(form.getByRole("textbox", { name: "Before VAT" }), "280000");
    await pickOrder(user, form);
    expect(form.getByRole("textbox", { name: "Before VAT" })).toHaveValue("280,000");
    expect(form.getByText(/^20,000.*EUR left to bill on the order$/)).toBeInTheDocument();
  });
});

describe("entering a bill", () => {
  async function start(user: ReturnType<typeof userEvent.setup>) {
    show();
    const form = await openNew(user);
    await user.click(form.getByRole("button", { name: "This invoice has no purchase order" }));
    choose(form.getByRole("combobox", { name: /^Why There Is No Order/ }), "Shipping line or carrier on credit");
    await user.type(form.getByRole("textbox", { name: /^Due On/ }), "31012027");
    await user.click(form.getByRole("button", { name: "Supplier" }));
    await screen.findByRole("option", { name: "Example Haulage" });
    expect(screen.queryByRole("option", { name: "Not Checked Yet" })).toBeNull();
    await user.click(screen.getByRole("option", { name: "Example Haulage" }));
    return form;
  }
  type User = ReturnType<typeof userEvent.setup>;
  type Form = ReturnType<typeof within>;
  const pick = async (user: User, form: Form, line: number, typed: string) => {
    await user.click(form.getByRole("button", { name: `Charge, line ${line}` }));
    await user.type(await screen.findByRole("textbox", { name: `Charge, line ${line}` }), typed);
    await user.click(await screen.findByRole("option", { name: new RegExp(typed, "i") }));
  };
  const beforeVat = (form: Form, line: number) => form.getAllByRole("textbox", { name: "Before VAT" })[line - 1];

  it("a charge brings its account, its VAT and its need of a file", async () => {
    const user = userEvent.setup();
    const form = await start(user);
    await pick(user, form, 1, "haulage");
    expect(await form.findByRole("button", { name: "Account" })).toHaveTextContent("6131 · Third-party road transport");
    // No supplier bills us a service of ours.
    expect(searches.every((path) => path.includes("bought=true"))).toBe(true);
    await user.type(beforeVat(form, 1), "300000");
    await waitFor(() => expect(form.getByRole("combobox", { name: "Supplier VAT on Road Haulage" })).toHaveTextContent(/19.25/));

    await user.click(form.getByRole("button", { name: "Add Line" }));
    await pick(user, form, 2, "port");
    await user.type(beforeVat(form, 2), "200000");
    // What the bill shows on a charge paid for the client is chosen, never assumed.
    const vat = form.getByRole("combobox", { name: "Supplier VAT on Port Charges" });
    expect(vat).toHaveTextContent("No VAT");
    await untilOffered(vat, /19.25/);
    choose(vat, /19.25/);

    const total = form.getByText("To Pay the Supplier").closest("dl") as HTMLElement;
    expect(total).toHaveTextContent(/Before VAT500,000VAT96,250To Pay the Supplier596,250/);
    expect(form.getByText("This cost is followed file by file: choose the file.")).toBeInTheDocument();
    await user.type(form.getByRole("combobox", { name: /^Operations File/ }), "SFI");
    await user.click(await screen.findByRole("option", { name: /DEMO-SFI-2026-0007/ }));
    await waitFor(() => expect(form.getByRole("button", { name: "Create Draft" })).toBeEnabled());
    await user.click(form.getByRole("button", { name: "Create Draft" }));
    await waitFor(() => expect(h.create).toHaveBeenCalledTimes(1));
    expect(h.create.mock.calls[0][0]).toMatchObject({
      dossier_id: "file-1",
      invoice_date: todayISO(),
      lines: [
        { dictionary_item_id: HAULAGE, label: "Road Haulage", unit_price: 300000, vat_amount: 57750, expense_account: "6131" },
        { dictionary_item_id: PORT, label: "Port Charges", unit_price: 200000, vat_amount: 38500, expense_account: "4731" },
      ],
    });
  });

  it("says why when a charge's account cannot be read, and still lets it be chosen by hand", async () => {
    const user = userEvent.setup();
    const form = await start(user);
    fixtures.current.routes![`/supplier-invoices/charges/${HAULAGE}`] = apiError(500, "The books cannot be read at the moment.");
    await pick(user, form, 1, "haulage");
    expect(await form.findByText("The books cannot be read at the moment.")).toBeInTheDocument();
    expect(form.getByRole("button", { name: "Account" })).toHaveTextContent("Search account…");
  });

  async function charge(user: User, form: Form, typed: string, amount: string) {
    await user.click(form.getByRole("button", { name: "Account" }));
    await user.type(await screen.findByRole("combobox", { name: "Account" }), typed);
    await user.click(await screen.findByRole("option", { name: new RegExp(typed, "i") }));
    await user.type(form.getByRole("textbox", { name: "Before VAT" }), amount);
  }

  it("asks for the operations file when the account is followed file by file, and sends the VAT and the tax withheld", async () => {
    const user = userEvent.setup();
    const form = await start(user);
    // Something the dictionary does not have is written, and booked by hand.
    await user.click(form.getByRole("button", { name: "Not in the list: write it" }));
    await user.type(form.getByRole("textbox", { name: "What is billed, line 1" }), "Night delivery");
    await charge(user, form, "road", "300000");
    choose(form.getByRole("combobox", { name: "Supplier VAT on Night delivery" }), "Type the Amount");
    await user.type(form.getByRole("textbox", { name: "Supplier VAT amount of Night delivery" }), "57750");
    await user.type(form.getByRole("textbox", { name: /^Tax Withheld/ }), "16500");

    expect(form.getByText("This cost is followed file by file: choose the file.")).toBeInTheDocument();
    expect(form.getByRole("button", { name: "Create Draft" })).toBeDisabled();
    expect(form.getByText("To Pay the Supplier").parentElement).toHaveTextContent("341,250");

    await user.type(form.getByRole("combobox", { name: /^Operations File/ }), "SFI");
    await user.click(await screen.findByRole("option", { name: /DEMO-SFI-2026-0007/ }));
    await waitFor(() => expect(form.getByRole("button", { name: "Create Draft" })).toBeEnabled());
    await user.click(form.getByRole("button", { name: "Create Draft" }));

    await waitFor(() => expect(h.create).toHaveBeenCalledTimes(1));
    expect(h.create.mock.calls[0][0]).toMatchObject({
      entity_id: "ent-1", supplier_id: "sup-1", dossier_id: "file-1", wht_total: 16500,
      lines: [{ label: "Night delivery", unit_price: 300000, vat_amount: 57750, expense_account: "6131" }],
    });
  });

  it("needs no file for an office cost, and never drops a line that was left half filled", async () => {
    const user = userEvent.setup();
    const form = await start(user);
    await charge(user, form, "office", "12000");
    await waitFor(() => expect(form.getByRole("button", { name: "Create Draft" })).toBeEnabled());

    // A second line with an amount and no account: it used to be left out of the save.
    await user.click(form.getByRole("button", { name: "Add Line" }));
    await user.type(form.getAllByRole("textbox", { name: "Before VAT" })[1], "5000");
    expect(form.getByRole("button", { name: "Create Draft" })).toBeDisabled();

    await user.click(form.getAllByRole("button", { name: "Remove Line" })[1]);
    await user.click(form.getByRole("button", { name: "Create Draft" }));
    await waitFor(() => expect(h.create).toHaveBeenCalledTimes(1));
    expect(h.create.mock.calls[0][0]).toMatchObject({ dossier_id: undefined, lines: [{ unit_price: 12000, expense_account: "6051" }] });
    expect(h.create.mock.calls[0][0].lines).toHaveLength(1);
  });

  // E2E-109: with two companies the bill stayed on the first one chosen, whatever its file.
  it("is for the company whose file it is on", async () => {
    const user = userEvent.setup();
    show(undefined, {
      "/entities": [{ entity_id: "ent-1", legal_name: "Demo Freight SARL", code: "DEMO" }, { entity_id: "ent-2", legal_name: "Second Demo SARL", code: "TWO" }],
      "/operations": [
        { dossier_id: "file-1", ref: "DEMO-SFI-2026-0007", client_name: "Example Trading", entity_id: "ent-1" },
        { dossier_id: "file-2", ref: "TWO-AFI-2026-0001", client_name: "Sample Imports", entity_id: "ent-2" },
      ],
    });
    await user.click(await screen.findByRole("button", { name: "New Invoice" }));
    const form = within(await screen.findByRole("dialog"));
    const company = () => form.getByRole("combobox", { name: /^Entity/ });
    await untilOffered(company(), "Second Demo SARL");
    const file = async (typed: string, name: RegExp) => {
      await user.type(form.getByRole("combobox", { name: /^Operations File/ }), typed);
      await user.click(await screen.findByRole("option", { name }));
    };
    await file("SFI", /DEMO-SFI-2026-0007/);
    await waitFor(() => expect(company()).toHaveTextContent("Demo Freight SARL"));
    await user.click(form.getByRole("button", { name: "Change" }));
    await file("AFI", /TWO-AFI-2026-0001/);
    await waitFor(() => expect(company()).toHaveTextContent("Second Demo SARL"));
  });

  // E2E-109: "Showing class 6 only" stood under a charge booked on a class 4 account.
  it("says class 6 only under an account of class 6, or none", async () => {
    const user = userEvent.setup();
    const form = await start(user);
    expect(form.getByRole("button", { name: "Showing class 6 only: browse all" })).toBeInTheDocument();
    await pick(user, form, 1, "port");
    expect(await form.findByRole("button", { name: "Account" })).toHaveTextContent("4731 · Paid for clients");
    expect(form.getByRole("button", { name: "Show class 6 only" })).toBeInTheDocument();
    expect(form.queryByRole("button", { name: "Showing class 6 only: browse all" })).toBeNull();
  });
});
