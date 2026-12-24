/**
 * A supplier's bill, entered and read on screen (E2E-77).
 *
 * The costs a forwarder buys go to accounts followed file by file, which the
 * ledger refuses without a file: the form never asked for one, and the bill was
 * refused at posting, for good. Nor could it carry its VAT or the tax withheld.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { choose, untilOffered } from "@/test/choose";
import { renderScreen, type RouteFixture } from "@/test/screen-harness";
import { ShellContext } from "@/app/layout/shell-context";
import { EMPTY_SHELL_PREFS } from "@/lib/preferences";
import type { NavAccess } from "@/lib/nav-access";

const h = vi.hoisted(() => ({ create: vi.fn() }));
vi.mock("@/lib/api-client", async () => (await import("@/test/screen-harness")).apiClientMock());
vi.mock("@/app/auth/auth-context", async () => (await import("@/test/screen-harness")).authContextMock());
vi.mock("@/lib/procurement-api", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  createSupplierInvoice: h.create,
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
const ROUTES: Record<string, RouteFixture> = {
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
    { supplier_invoice_id: "aaaaaaaa-1", ref: null, supplier_ref: "FT-9", supplier_id: "sup-1", status: "DRAFT", amount_ttc: 0, draft_ttc: 357750, owed: null },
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
  h.create.mockReset().mockResolvedValue({ supplier_invoice_id: "new" });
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

describe("entering a bill", () => {
  async function start(user: ReturnType<typeof userEvent.setup>) {
    show();
    await user.click(await screen.findByRole("button", { name: "New Invoice" }));
    const form = within(await screen.findByRole("dialog"));
    const supplier = form.getByRole("combobox", { name: /^Supplier/ });
    await untilOffered(supplier, "Example Haulage");
    expect(() => choose(supplier, "Not Checked Yet")).toThrow();
    choose(supplier, "Example Haulage");
    return form;
  }
  async function charge(user: ReturnType<typeof userEvent.setup>, form: ReturnType<typeof within>, typed: string, amount: string) {
    await user.click(form.getByRole("button", { name: "Account" }));
    await user.type(await screen.findByRole("combobox", { name: "Account" }), typed);
    await user.click(await screen.findByRole("option", { name: new RegExp(typed, "i") }));
    await user.type(form.getByRole("spinbutton", { name: "Before VAT" }), amount);
  }

  it("asks for the operations file when the account is followed file by file, and sends the VAT and the tax withheld", async () => {
    const user = userEvent.setup();
    const form = await start(user);
    await charge(user, form, "road", "300000");
    await user.type(form.getByRole("spinbutton", { name: /^VAT/ }), "57750");
    await user.type(form.getByRole("spinbutton", { name: /^Tax Withheld/ }), "16500");

    expect(form.getByText("The account chosen is followed file by file: choose the file.")).toBeInTheDocument();
    expect(form.getByRole("button", { name: "Create Draft" })).toBeDisabled();
    expect(form.getByText("To Pay the Supplier").parentElement).toHaveTextContent("341,250");

    await user.type(form.getByRole("combobox", { name: /^Operations File/ }), "SFI");
    await user.click(await screen.findByRole("option", { name: /DEMO-SFI-2026-0007/ }));
    await waitFor(() => expect(form.getByRole("button", { name: "Create Draft" })).toBeEnabled());
    await user.click(form.getByRole("button", { name: "Create Draft" }));

    await waitFor(() => expect(h.create).toHaveBeenCalledTimes(1));
    expect(h.create.mock.calls[0][0]).toMatchObject({
      entity_id: "ent-1", supplier_id: "sup-1", dossier_id: "file-1", vat_total: 57750, wht_total: 16500,
      lines: [{ unit_price: 300000, expense_account: "6131" }],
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
