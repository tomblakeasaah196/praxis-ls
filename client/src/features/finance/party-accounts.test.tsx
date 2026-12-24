/**
 * Money is recorded on the account of the client it concerns (E2E-77), so every
 * window that records some says whose it is, before anything is sent.
 *
 * The credit note window is here because it could not do its job: its Edit and
 * Post buttons sent an id the server never returned, and its list of invoices
 * asked for a status no invoice has, so a note was tied to nothing.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import * as React from "react";
import { choose, untilOffered } from "@/test/choose";
import { fixtures, renderScreen, type RouteFixture } from "@/test/screen-harness";
import { ShellContext } from "@/app/layout/shell-context";
import { EMPTY_SHELL_PREFS } from "@/lib/preferences";
import type { NavAccess } from "@/lib/nav-access";

const id = (n: string) => `${n.repeat(8)}-${n.repeat(4)}-4${n.repeat(3)}-8${n.repeat(3)}-${n.repeat(12)}`;
const ENTITY = id("a");
const CLIENT = id("b");
const FILE = id("c");
const INVOICE = id("d");
const NOTE = id("e");
const BANK = id("f");

const h = vi.hoisted(() => ({
  createCreditNote: vi.fn(),
  postCreditNote: vi.fn(),
  submitInvoice: vi.fn(),
  payAdvance: vi.fn(),
  createReceipt: vi.fn(),
  postReceipt: vi.fn(),
  totals: {} as Record<string, unknown>,
}));

vi.mock("@/lib/api-client", async () => (await import("@/test/screen-harness")).apiClientMock());
vi.mock("@/app/auth/auth-context", async () => (await import("@/test/screen-harness")).authContextMock());
vi.mock("@/lib/finance-api", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  createCreditNote: h.createCreditNote,
  postCreditNote: h.postCreditNote,
  submitInvoice: h.submitInvoice,
  payAdvance: h.payAdvance,
  createReceipt: h.createReceipt,
  postReceipt: h.postReceipt,
  getInvoiceTotals: async () => h.totals,
}));

const access = {
  modules: ["MOD-50", "MOD-51", "MOD-52"], groups: [], byGroup: {}, isCeo: false, version: "v",
  actions: Object.fromEntries(["MOD-50", "MOD-51", "MOD-52"].map((m) => [m, ["view", "create", "edit", "approve"]])),
} as unknown as NavAccess;

const ROUTES = {
  "/entities": [{ entity_id: ENTITY, legal_name: "Demo Freight SARL", code: "DEMO" }],
  "/clients": [{ client_id: CLIENT, name: "Example Trading", code: "EX" }],
  "/treasury-accounts": [{ treasury_account_id: BANK, label: "Main bank", kind: "BANK", currency: "XAF", coa_code: "5211" }],
  "/operations": [{ dossier_id: FILE, ref: "DEMO-SFI-2026-0007", client_id: CLIENT, client_name: "Example Trading", entity_id: ENTITY }],
  "/final-invoices": [{
    invoice_id: INVOICE, entity_id: ENTITY, client_id: CLIENT, client_name: "Example Trading", dossier_id: FILE, dossier_ref: "DEMO-SFI-2026-0007",
    doc_number: "DEMO-INV-2026-0012", invoice_date: "2026-12-15", total_ttc: 159250, owed: 100000, status: "POSTED_LOCKED",
  }],
  [`/final-invoices/${INVOICE}`]: {
    invoice_id: INVOICE, status: "POSTED_LOCKED",
    lines: [
      { dictionary_item_id: id("1"), label: "File Opening", qty: 1, unit_price: 100000, line_ht: 100000, is_disbursement: false },
      { dictionary_item_id: id("2"), label: "Port Charges", qty: 2, unit_price: 20000, line_ht: 40000, is_disbursement: true },
    ],
  },
};

const show = (ui: React.ReactElement, routes: Record<string, RouteFixture> = ROUTES) =>
  renderScreen(
    <ShellContext.Provider value={{ access, ready: true, resolved: true, prefs: EMPTY_SHELL_PREFS, setPrefs: () => {}, grantNotice: null, dismissGrantNotice: () => {} }}>
      {ui}
    </ShellContext.Provider>,
    { routes },
  );

beforeEach(() => {
  vi.clearAllMocks();
  fixtures.current = { routes: ROUTES };
  for (const fn of [h.createCreditNote, h.postCreditNote, h.submitInvoice, h.payAdvance, h.createReceipt, h.postReceipt]) fn.mockResolvedValue({});
  h.totals = { totals: { subtotal_ht: 100000, disbursement_total: 0, tax_total: 19250, total: 119250 }, advance_open: 0, line_count: 1, missing: [] };
});

describe("a credit note", () => {
  it("takes its client, its file and its lines from the invoice it credits", async () => {
    const { CreditNoteCreateForm } = await import("./credit-note-forms");
    const user = userEvent.setup();
    show(<CreditNoteCreateForm open onClose={() => {}} onCreated={() => {}} />);

    await user.click(screen.getByRole("button", { name: "Invoice to Credit" }));
    await user.click(await screen.findByRole("option", { name: /DEMO-INV-2026-0012 · Example Trading · DEMO-SFI-2026-0007/ }));

    expect(await screen.findByLabelText("Description, line 2")).toHaveValue("Port Charges");
    expect(screen.getByLabelText("Amount, line 2")).toHaveValue(40000);
    expect(screen.getByText("Still to Pay").closest("div")).toHaveTextContent(/100[,\s]000/);
    // The invoice says who it is for: nobody is asked again.
    expect(screen.queryByRole("combobox", { name: "Client" })).toBeNull();

    await user.click(screen.getAllByRole("button", { name: "Remove line" })[1]);
    await user.clear(screen.getByLabelText("Amount, line 1"));
    await user.type(screen.getByLabelText("Amount, line 1"), "20000");
    await user.click(screen.getByRole("button", { name: "Create Draft" }));
    await waitFor(() => expect(h.createCreditNote).toHaveBeenCalledTimes(1));
    expect(h.createCreditNote.mock.calls[0][0]).toEqual({
      entity_id: ENTITY,
      reverses_invoice_id: INVOICE,
      lines: [expect.objectContaining({ label: "File Opening", amount: 20000, dictionary_item_id: id("1") })],
    });
  });

  it("keeps lines somebody typed before choosing the invoice", async () => {
    const { CreditNoteCreateForm } = await import("./credit-note-forms");
    const user = userEvent.setup();
    show(<CreditNoteCreateForm open onClose={() => {}} onCreated={() => {}} />);
    await user.type(screen.getByLabelText("Description, line 1"), "Goodwill gesture");
    await user.click(screen.getByRole("button", { name: "Invoice to Credit" }));
    await user.click(await screen.findByRole("option", { name: /DEMO-INV-2026-0012/ }));
    await screen.findByText("Still to Pay");
    expect(screen.getByLabelText("Description, line 1")).toHaveValue("Goodwill gesture");
    expect(screen.queryByLabelText("Description, line 2")).toBeNull();
  });

  it("is posted under its own id", async () => {
    const { CreditNotePostForm } = await import("./credit-note-forms");
    const user = userEvent.setup();
    show(<CreditNotePostForm creditNote={{ invoice_id: NOTE, entity_id: ENTITY, status: "DRAFT" }} onClose={() => {}} onPosted={() => {}} />);
    await user.click(screen.getByRole("button", { name: "Post Credit Note" }));
    await waitFor(() => expect(h.postCreditNote).toHaveBeenCalledWith(NOTE, expect.objectContaining({ entry_date: expect.any(String) })));
  });
});

describe("an invoice to submit", () => {
  const open = async (missing: string[]) => {
    h.totals = { ...h.totals, missing };
    const { InvoiceSubmitForm } = await import("./invoice-forms");
    const onEdit = vi.fn();
    show(<InvoiceSubmitForm invoice={{ invoice_id: INVOICE, status: "DRAFT" }} onClose={() => {}} onSubmitted={() => {}} onEdit={onEdit} />);
    return { onEdit, user: userEvent.setup(), submit: screen.getByRole("button", { name: "Submit Invoice" }) };
  };

  it("says what it still needs, and opens the draft to complete it", async () => {
    const { onEdit, user, submit } = await open(["client_id", "dossier_id"]);
    expect(await screen.findByText("This invoice is not ready to submit")).toBeInTheDocument();
    expect(screen.getByText("It has no client. Choose who is billed.")).toBeInTheDocument();
    expect(screen.getByText("It has no operations file. Every invoice is recorded on the file it bills.")).toBeInTheDocument();
    expect(submit).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Edit Draft" }));
    expect(onEdit).toHaveBeenCalledWith(INVOICE);
  });

  it("is submitted with its date once nothing is missing", async () => {
    const { user, submit } = await open([]);
    await screen.findByText(/119[,\s]250/);
    expect(screen.queryByText("This invoice is not ready to submit")).toBeNull();
    await user.click(submit);
    await waitFor(() => expect(h.submitInvoice).toHaveBeenCalledWith(INVOICE, { entry_date: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) }));
  });
});

describe("money received", () => {
  it("an advance is not recorded until the client is chosen", async () => {
    const { ProformasPage } = await import("./proformas");
    const user = userEvent.setup();
    show(<ProformasPage />);
    await user.click(await screen.findByRole("button", { name: "Record Advance" }));
    const form = within(await screen.findByRole("dialog"));
    await untilOffered(form.getByRole("combobox", { name: /entity/i }), ENTITY);
    choose(form.getByRole("combobox", { name: /entity/i }), ENTITY);
    await user.type(form.getByRole("spinbutton", { name: /amount/i }), "60000");
    await user.type(form.getByPlaceholderText("Bank slip or transfer reference"), "SLIP-1");
    const save = form.getByRole("button", { name: "Record Advance" });
    expect(save).toBeDisabled();
    await untilOffered(form.getByRole("combobox", { name: /client/i }), CLIENT);
    choose(form.getByRole("combobox", { name: /client/i }), CLIENT);
    await user.click(save);
    await waitFor(() => expect(h.payAdvance).toHaveBeenCalledWith(expect.objectContaining({ client_id: CLIENT, amount: 60000 })));
  });

  it("a receipt names who paid, and is posted for the only company there is", async () => {
    const { ReceivablesPage } = await import("./receivables");
    const user = userEvent.setup();
    show(<ReceivablesPage />, {
      ...ROUTES,
      "/receivables": [{ receipt_id: NOTE, client_id: CLIENT, method: "BANK", amount: 50000, received_on: "2026-12-15", status: "DRAFT" }],
    });

    await user.click(await screen.findByRole("button", { name: "New Receipt" }));
    const create = await screen.findByRole("dialog");
    await user.type(within(create).getByRole("spinbutton", { name: /amount/i }), "50000");
    await untilOffered(within(create).getByRole("combobox", { name: /receiving account/i }), BANK);
    choose(within(create).getByRole("combobox", { name: /receiving account/i }), BANK);
    expect(within(create).getByRole("button", { name: "Create Receipt" })).toBeDisabled();
    await untilOffered(within(create).getByRole("combobox", { name: /client/i }), CLIENT);
    choose(within(create).getByRole("combobox", { name: /client/i }), CLIENT);
    await user.click(within(create).getByRole("button", { name: "Create Receipt" }));
    await waitFor(() => expect(h.createReceipt).toHaveBeenCalledWith(expect.objectContaining({ client_id: CLIENT, amount: 50000 })));

    await user.click((await screen.findAllByRole("button", { name: "Post" }))[0]);
    const post = await screen.findByRole("dialog");
    await user.click(await within(post).findByRole("button", { name: "Post Receipt" }));
    await waitFor(() => expect(h.postReceipt).toHaveBeenCalledWith(NOTE, expect.objectContaining({ entity_id: ENTITY })));
  });
});
