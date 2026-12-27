/**
 * A supplier's bill, entered and read on screen (E2E-77).
 *
 * The costs a forwarder buys go to accounts followed file by file, which the
 * ledger refuses without a file: the form never asked for one, and the bill was
 * refused at posting, for good. Nor could it carry its VAT or the tax withheld.
 *
 * Picking the charge now says the rest: the account it is booked on, whether it
 * needs a file, and the VAT it deducts, which each charge has an account for.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { choose, untilOffered } from "@/test/choose";
import { apiError, fixtures, renderScreen, type RouteFixture } from "@/test/screen-harness";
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

const accessWith = (actions: string[]) =>
  ({ modules: ["MOD-61"], groups: [], byGroup: {}, isCeo: false, version: "v", actions: { "MOD-61": actions } }) as unknown as NavAccess;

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
  "/tax-jurisdictions": [{ jurisdiction_id: "cm", country_code: "CM" }],
  "/tax-jurisdictions/cm/codes": [{ tax_code_id: "std", code: "TVA_STD", kind: "VAT", rate_percent: "19.25", applies_to: "sales" }],
  "/entities": [{ entity_id: "ent-1", legal_name: "Demo Freight SARL", code: "DEMO" }],
  "/suppliers": [
    { supplier_id: "sup-1", name: "Example Haulage", registration_status: "ACTIVE", verification_status: "VERIFIED", avl_status: "APPROVED" },
    { supplier_id: "sup-2", name: "Not Checked Yet", registration_status: "DRAFT", verification_status: null, avl_status: null },
  ],
  "/operations": [{ dossier_id: "file-1", ref: "DEMO-SFI-2026-0007", client_name: "Example Trading", entity_id: "ent-1" }],
  "/chart-of-accounts": (path: string) => {
    const typed = new URLSearchParams(path.split("?")[1]).get("q") || "";
    return ACCOUNTS.filter((a) => `${a.code} ${a.label_en}`.toLowerCase().includes(typed.toLowerCase()));
  },
  "/supplier-invoices": [
    { supplier_invoice_id: "aaaaaaaa-1", ref: null, supplier_ref: "FT-9", supplier_id: "sup-1", status: "DRAFT", invoice_date: "2026-12-10", amount_ttc: 0, draft_ttc: 357750, owed: null, approval: { waiting: false, by_chain: false, refused_because: null } },
    { supplier_invoice_id: "bbbbbbbb-2", ref: "DEMO-SIN-2026-0002", supplier_id: "sup-1", status: "POSTED_LOCKED", amount_ttc: 119250, owed: 113750, owed_xaf: 113750 },
    { supplier_invoice_id: "cccccccc-3", ref: "DEMO-SIN-2026-0001", supplier_id: "sup-1", status: "PAID", amount_ttc: 50000, amount_paid: 50000, owed: 0, owed_xaf: 0 },
  ],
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

  it("counts as still to pay only what is posted and not paid, less the tax withheld", async () => {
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
  const BILL = { supplier_invoice_id: "dddddddd-4", ref: null, supplier_ref: "FT-10", supplier_id: "sup-1", status: "DRAFT", invoice_date: "2026-12-10", entry_on: null, draft_ttc: 178875, vat_total: "28875.00", wht_total: "3300.00", currency: "XAF" };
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
    expect(dialog).toHaveTextContent(/ · FT-10Before VAT150,000VAT28,875Tax Withheld-3,300To Pay the Supplier175,575/);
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
        ...BILL, entity_id: "ent-1", dossier_id: "file-1", due_on: "2027-01-09", currency: "XAF", wht_total: "1000.00",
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
    await waitFor(() => expect(form.getByRole("combobox", { name: /^Supplier(?! VAT)/ })).toHaveTextContent("Example Haulage"));
    expect(form.getByText("To Pay the Supplier").parentElement).toHaveTextContent("177,875");

    // The paper costs less than it was entered at: its VAT follows.
    const paper = form.getAllByRole("textbox", { name: "Before VAT" })[1];
    await user.clear(paper);
    await user.type(paper, "80000");
    await user.click(form.getByRole("button", { name: "Save Changes" }));
    await waitFor(() => expect(h.update).toHaveBeenCalledTimes(1));
    expect(h.update.mock.calls[0]).toEqual(["dddddddd-4", expect.objectContaining({
      entity_id: "ent-1", supplier_id: "sup-1", dossier_id: "file-1", supplier_ref: "FT-10", invoice_date: "2026-12-10", due_on: "2027-01-09", wht_total: 1000,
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

describe("entering a bill", () => {
  async function start(user: ReturnType<typeof userEvent.setup>) {
    show();
    await user.click(await screen.findByRole("button", { name: "New Invoice" }));
    const form = within(await screen.findByRole("dialog"));
    const supplier = form.getByRole("combobox", { name: /^Supplier(?! VAT)/ });
    await untilOffered(supplier, "Example Haulage");
    expect(() => choose(supplier, "Not Checked Yet")).toThrow();
    choose(supplier, "Example Haulage");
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
