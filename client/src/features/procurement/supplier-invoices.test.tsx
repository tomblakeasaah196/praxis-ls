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

const h = vi.hoisted(() => ({ create: vi.fn(), post: vi.fn() }));
vi.mock("@/lib/api-client", async () => (await import("@/test/screen-harness")).apiClientMock());
vi.mock("@/app/auth/auth-context", async () => (await import("@/test/screen-harness")).authContextMock());
vi.mock("@/lib/procurement-api", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  createSupplierInvoice: h.create,
  postSupplierInvoice: h.post,
}));

import { SupplierInvoicesPage } from "./supplier-invoices";

const access = {
  modules: ["MOD-61"], groups: [], byGroup: {}, isCeo: false, version: "v",
  actions: { "MOD-61": ["view", "create", "edit", "approve"] },
} as unknown as NavAccess;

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
    { supplier_invoice_id: "aaaaaaaa-1", ref: null, supplier_ref: "FT-9", supplier_id: "sup-1", status: "DRAFT", invoice_date: "2026-12-10", amount_ttc: 0, draft_ttc: 357750, owed: null },
    { supplier_invoice_id: "bbbbbbbb-2", ref: "DEMO-SIN-2026-0002", supplier_id: "sup-1", status: "POSTED_LOCKED", amount_ttc: 119250, owed: 113750 },
    { supplier_invoice_id: "cccccccc-3", ref: "DEMO-SIN-2026-0001", supplier_id: "sup-1", status: "PAID", amount_ttc: 50000, amount_paid: 50000, owed: 0 },
  ],
};

const show = () =>
  renderScreen(
    <ShellContext.Provider value={{ access, ready: true, resolved: true, prefs: EMPTY_SHELL_PREFS, setPrefs: () => {}, grantNotice: null, dismissGrantNotice: () => {} }}>
      <SupplierInvoicesPage />
    </ShellContext.Provider>,
    { routes: ROUTES },
  );

beforeEach(() => {
  searches.length = 0;
  h.create.mockReset().mockResolvedValue({ supplier_invoice_id: "new" });
  h.post.mockReset().mockResolvedValue({});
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
  const beforeVat = (form: Form, line: number) => form.getAllByRole("spinbutton", { name: "Before VAT" })[line - 1];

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
    await user.type(form.getByRole("spinbutton", { name: "Before VAT" }), amount);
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
    await user.type(form.getByRole("spinbutton", { name: /^Tax Withheld/ }), "16500");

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
    await user.type(form.getAllByRole("spinbutton", { name: "Before VAT" })[1], "5000");
    expect(form.getByRole("button", { name: "Create Draft" })).toBeDisabled();

    await user.click(form.getAllByRole("button", { name: "Remove Line" })[1]);
    await user.click(form.getByRole("button", { name: "Create Draft" }));
    await waitFor(() => expect(h.create).toHaveBeenCalledTimes(1));
    expect(h.create.mock.calls[0][0]).toMatchObject({ dossier_id: undefined, lines: [{ unit_price: 12000, expense_account: "6051" }] });
    expect(h.create.mock.calls[0][0].lines).toHaveLength(1);
  });
});
