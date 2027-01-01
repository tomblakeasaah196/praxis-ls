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
import { choose, optionsOf, untilOffered, pickRow } from "@/test/choose";
import { fixtures, renderScreen, type RouteFixture } from "@/test/screen-harness";
import { ApiError } from "@/lib/api-client";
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
const OTHER_ENTITY = id("7");

const h = vi.hoisted(() => ({
  createCreditNote: vi.fn(),
  postCreditNote: vi.fn(),
  submitCreditNote: vi.fn(),
  submitInvoice: vi.fn(),
  payAdvance: vi.fn(),
  createReceipt: vi.fn(),
  postReceipt: vi.fn(),
  allocateReceipt: vi.fn(),
  totals: {} as Record<string, unknown>,
  /** What is left to credit on the invoice a note takes back. */
  credit: null as Record<string, unknown> | null,
  /** Whether the company asks somebody to approve one. */
  asks: true,
  /** The days the books cannot take. */
  closed: {} as Record<string, unknown>,
  /** Why the figures cannot be read, when they cannot. */
  refusal: null as Error | null,
}));

vi.mock("@/lib/api-client", async () => (await import("@/test/screen-harness")).apiClientMock());
vi.mock("@/app/auth/auth-context", async () => (await import("@/test/screen-harness")).authContextMock());
vi.mock("@/lib/finance-api", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  createCreditNote: h.createCreditNote,
  postCreditNote: h.postCreditNote,
  submitCreditNote: h.submitCreditNote,
  submitInvoice: h.submitInvoice,
  payAdvance: h.payAdvance,
  createReceipt: h.createReceipt,
  postReceipt: h.postReceipt,
  allocateReceipt: h.allocateReceipt,
  getInvoiceTotals: async (_id: string, day: string) => {
    if (h.refusal) throw h.refusal;
    return { ...h.totals, books: h.closed[day] ?? null };
  },
  getCreditNoteTotals: async (_id: string, day: string) => ({ ...h.totals, unnamed: [], needs_approval: h.asks, books: h.closed[day] ?? null, credit: h.credit }),
}));

const access = {
  modules: ["MOD-50", "MOD-51", "MOD-52"], groups: [], byGroup: {}, isCeo: false, version: "v",
  actions: Object.fromEntries(["MOD-50", "MOD-51", "MOD-52"].map((m) => [m, ["view", "create", "edit", "approve"]])),
} as unknown as NavAccess;

const ROUTES = {
  "/entities": [{ entity_id: ENTITY, legal_name: "Demo Freight SARL", code: "DEMO" }],
  "/clients": [{ client_id: CLIENT, name: "Example Trading", code: "EX" }],
  "/treasury-accounts": [{ treasury_account_id: BANK, entity_id: ENTITY, label: "Main bank", kind: "BANK", currency: "XAF", coa_code: "5211", is_primary: true, is_active: true }],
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

const show = (ui: React.ReactElement, routes: Record<string, RouteFixture> = ROUTES, path = "/") =>
  renderScreen(
    <ShellContext.Provider value={{ access, ready: true, resolved: true, prefs: EMPTY_SHELL_PREFS, setPrefs: () => {}, grantNotice: null, dismissGrantNotice: () => {} }}>
      {ui}
    </ShellContext.Provider>,
    { routes, path },
  );

beforeEach(() => {
  vi.clearAllMocks();
  fixtures.current = { routes: ROUTES };
  for (const fn of [h.createCreditNote, h.postCreditNote, h.submitCreditNote, h.submitInvoice, h.payAdvance, h.createReceipt, h.postReceipt, h.allocateReceipt]) fn.mockResolvedValue({});
  h.closed = {};
  h.credit = null;
  h.asks = true;
  h.refusal = null;
  h.totals = { totals: { subtotal_ht: 100000, disbursement_total: 0, tax_total: 19250, total: 119250 }, advance_applied: 0, net_due: 119250, line_count: 1, missing: [] };
});

describe("a credit note", () => {
  it("takes its client, its file and its lines from the invoice it credits", async () => {
    const { CreditNoteCreateForm } = await import("./credit-note-forms");
    const user = userEvent.setup();
    show(<CreditNoteCreateForm open onClose={() => {}} onCreated={() => {}} />);

    await user.click(screen.getByRole("button", { name: "Invoice to Credit" }));
    await user.click(await screen.findByRole("option", { name: /DEMO-INV-2026-0012 · Example Trading · DEMO-SFI-2026-0007/ }));

    expect(await screen.findByLabelText("Description, line 2")).toHaveValue("Port Charges");
    expect(screen.getByLabelText("Amount, line 2")).toHaveValue("40,000");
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

  it("says what is left to credit once something was, on a new note and on a saved one", async () => {
    const { CreditNoteCreateForm, CreditNoteEditForm } = await import("./credit-note-forms");
    const user = userEvent.setup();
    const routes = {
      ...ROUTES,
      "/final-invoices": [{ ...ROUTES["/final-invoices"][0], credited: "71550.00" }],
      [`/credit-notes/${NOTE}`]: {
        invoice_id: NOTE, entity_id: ENTITY, status: "DRAFT", reverses_invoice_id: INVOICE, original_number: "DEMO-INV-2026-0012",
        original_total: "159250.00", original_credited: "71550.00", client_name: "Example Trading", dossier_ref: "DEMO-SFI-2026-0007", lines: [],
      },
    };
    const first = show(<CreditNoteCreateForm open onClose={() => {}} onCreated={() => {}} />, routes);
    await user.click(screen.getByRole("button", { name: "Invoice to Credit" }));
    await user.click(await screen.findByRole("option", { name: /DEMO-INV-2026-0012/ }));
    expect((await screen.findByText("Left to Credit")).closest("div")).toHaveTextContent(/87[,\s]700/);
    first.unmount();

    show(<CreditNoteEditForm creditNoteId={NOTE} onClose={() => {}} onSaved={() => {}} />, routes);
    expect((await screen.findByText("Left to Credit")).closest("div")).toHaveTextContent(/87[,\s]700/);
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

  it("for no invoice, takes the client and the company of the file it is recorded on", async () => {
    const { CreditNoteCreateForm } = await import("./credit-note-forms");
    const user = userEvent.setup();
    show(<CreditNoteCreateForm open onClose={() => {}} onCreated={() => {}} />, {
      ...ROUTES,
      "/entities": [{ entity_id: OTHER_ENTITY, legal_name: "Second Company SARL", code: "SEC" }, ...ROUTES["/entities"]],
    });
    await user.click(screen.getByRole("combobox", { name: /operations file/i }));
    await user.click(await screen.findByRole("option", { name: /DEMO-SFI-2026-0007/ }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Entity" })).toHaveTextContent("Demo Freight SARL"));
    expect(screen.getByRole("button", { name: "Client" })).toHaveTextContent("Example Trading");
    await user.type(screen.getByLabelText("Description, line 1"), "Goodwill gesture");
    await user.type(screen.getByLabelText("Amount, line 1"), "5000");
    await user.click(screen.getByRole("button", { name: "Create Draft" }));
    await waitFor(() => expect(h.createCreditNote).toHaveBeenCalledTimes(1));
    expect(h.createCreditNote.mock.calls[0][0]).toMatchObject({ entity_id: ENTITY, client_id: CLIENT, dossier_id: FILE });
  });

  /** E2E-100: it was posted blind, without its totals nor a word about a closed month. */
  describe("to submit", () => {
    const open = async (label = "Submit for Approval") => {
      const { CreditNoteSubmitForm } = await import("./credit-note-forms");
      const onEdit = vi.fn();
      show(<CreditNoteSubmitForm creditNote={{ invoice_id: NOTE, entity_id: ENTITY, status: "DRAFT" }} onClose={() => {}} onSubmitted={() => {}} onEdit={onEdit} />);
      return { onEdit, user: userEvent.setup(), post: await screen.findByRole("button", { name: label }) };
    };

    it("is posted at once in a company that asks nobody to approve one", async () => {
      h.asks = false;
      const { user, post } = await open("Post Credit Note");
      await user.click(post);
      await waitFor(() => expect(h.postCreditNote).toHaveBeenCalledWith(NOTE, { entry_date: expect.any(String) }));
      expect(h.submitCreditNote).not.toHaveBeenCalled();
    });

    it("shows what it comes to and what its invoice has left to credit, then goes for approval under its own id", async () => {
      h.credit = { number: "DEMO-INV-2026-0012", currency: "XAF", total: 119250, open: 159250, above: false };
      const { user, post } = await open();
      expect((await screen.findByText("Total TTC")).nextElementSibling).toHaveTextContent(/119[,\s]250/);
      expect(screen.getByText("VAT").nextElementSibling).toHaveTextContent(/19[,\s]250/);
      expect(screen.getByText("Left to credit on DEMO-INV-2026-0012").nextElementSibling).toHaveTextContent(/159[,\s]250/);
      await user.click(post);
      await waitFor(() => expect(h.submitCreditNote).toHaveBeenCalledWith(NOTE, { entry_date: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) }));
    });

    it("says it takes back more than its invoice has left, and opens the draft", async () => {
      h.credit = { number: "DEMO-INV-2026-0012", currency: "XAF", total: 119250, open: 87700, above: true };
      const { user, post, onEdit } = await open();
      expect(await screen.findByText(/^This credit note comes to 119[,\s]250 XAF with its VAT, and only 87[,\s]700 XAF of DEMO-INV-2026-0012 is left to credit/)).toBeInTheDocument();
      expect(post).toBeDisabled();
      await user.click(screen.getByRole("button", { name: "Edit Draft" }));
      expect(onEdit).toHaveBeenCalledWith(NOTE);
    });

    it("says the books cannot take its date, with the first day they can", async () => {
      const { user, post } = await open();
      await screen.findByText("Total TTC");
      const day = screen.getByRole("textbox", { name: /credit note date/i });
      h.closed = { "2026-11-15": { day: "2026-11-15", reason: "NO_MONTH", first_open: "2027-01-01" } };
      await user.clear(day);
      await user.type(day, "15/11/2026");
      await user.tab();
      expect(await screen.findByText("The books have no month for 15/11/2026. The first open month starts on 01/01/2027.")).toBeInTheDocument();
      expect(post).toBeDisabled();
      await user.click(screen.getByRole("button", { name: "Use 01/01/2027" }));
      await waitFor(() => expect(post).toBeEnabled());
      await user.click(post);
      await waitFor(() => expect(h.submitCreditNote).toHaveBeenCalledWith(NOTE, { entry_date: "2027-01-01" }));
    });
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

  // A quotation lets a charge be typed by hand; the invoice made from it cannot be posted until one is chosen.
  it("names a line whose charge is still to be chosen, and shows no figures before", async () => {
    h.totals = { ...h.totals, totals: null, unnamed: [{ line_no: 5, label: "Weekend release" }] };
    const { onEdit, user, submit } = await open([]);
    expect(await screen.findByText("Pick the charge for “Weekend release”, or remove that line.")).toBeInTheDocument();
    expect(screen.queryByText("Before posting")).toBeNull();
    expect(submit).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Edit Draft" }));
    expect(onEdit).toHaveBeenCalledWith(INVOICE);
  });

  it("says why there are no figures when they cannot be worked out", async () => {
    h.refusal = new ApiError("NO_POSTING_RULE", "Line #R009 Handling has no Sale rule, so it cannot be posted on this document. Add a Sale rule to it in the Financial Dictionary.", 422, { dictionary_item_id: id("9"), context: "sale" } as never);
    await open([]);
    expect(await screen.findByText(/^Line #R009 Handling has no Sale rule/)).toBeInTheDocument();
  });

  it("is submitted with its date once nothing is missing", async () => {
    const { user, submit } = await open([]);
    await screen.findByText(/119[,\s]250/);
    expect(screen.queryByText("This invoice is not ready to submit")).toBeNull();
    expect(screen.queryByText("Advance to deduct")).toBeNull();
    await user.click(submit);
    await waitFor(() => expect(h.submitInvoice).toHaveBeenCalledWith(INVOICE, { entry_date: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) }));
  });
});

/** E2E-88: the date chosen here was lost, and the approver was refused for a month nobody had chosen. */
describe("the date of an invoice", () => {
  const submitForm = async (invoice: Record<string, unknown>) => {
    const { InvoiceSubmitForm } = await import("./invoice-forms");
    show(<InvoiceSubmitForm invoice={{ invoice_id: INVOICE, status: "DRAFT", ...invoice }} onClose={() => {}} onSubmitted={() => {}} onEdit={() => {}} />);
    return { user: userEvent.setup(), submit: screen.getByRole("button", { name: "Submit Invoice" }) };
  };

  it("is refused before anybody is asked to approve it when the books have no month for it, with the first day that can be used", async () => {
    h.closed = { "2026-11-15": { day: "2026-11-15", reason: "NO_MONTH", first_open: "2027-01-01" } };
    const { user, submit } = await submitForm({ issued_on: "2026-11-15" });
    expect(await screen.findByText("The books have no month for 15/11/2026. The first open month starts on 01/01/2027.")).toBeInTheDocument();
    expect(submit).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Use 01/01/2027" }));
    await waitFor(() => expect(submit).toBeEnabled());
    expect(screen.queryByText("Choose Another Date")).toBeNull();
    await user.click(submit);
    await waitFor(() => expect(h.submitInvoice).toHaveBeenCalledWith(INVOICE, { entry_date: "2027-01-01" }));
  });

  it("is still the one it was submitted with after its approver sent it back", async () => {
    const { user, submit } = await submitForm({ issued_on: "2027-01-04" });
    await screen.findByText(/119[,\s]250/);
    await user.click(submit);
    await waitFor(() => expect(h.submitInvoice).toHaveBeenCalledWith(INVOICE, { entry_date: "2027-01-04" }));
  });
});

describe("an invoice whose client paid in advance", () => {
  it("shows what will be deducted, and what is then left to pay", async () => {
    h.totals = { ...h.totals, advance_applied: 100000, net_due: 19250 };
    const { InvoiceSubmitForm } = await import("./invoice-forms");
    show(<InvoiceSubmitForm invoice={{ invoice_id: INVOICE, status: "DRAFT" }} onClose={() => {}} onSubmitted={() => {}} onEdit={() => {}} />);
    expect((await screen.findByText("Advance to deduct")).nextElementSibling).toHaveTextContent(/−100[,\s]000/);
    expect(screen.getByText("Still to Pay").nextElementSibling).toHaveTextContent(/19[,\s]250/);
  });

  // The figure alone did not say which payments were counted (BIL-02).
  it("names each deposit it takes off, as the paper will", async () => {
    const deposit = (number: string | null, amount: number) => ({ advance_id: `adv-${amount}`, number, received_on: "2027-01-05", amount, vat: 0 });
    h.totals = { ...h.totals, advance_applied: 100000, net_due: 19250, deposits: [deposit("PRO-2027-0001", 60000), deposit(null, 40000)] };
    const { InvoiceSubmitForm } = await import("./invoice-forms");
    show(<InvoiceSubmitForm invoice={{ invoice_id: INVOICE, status: "DRAFT" }} onClose={() => {}} onSubmitted={() => {}} onEdit={() => {}} />);
    expect((await screen.findByText("Deposit PRO-2027-0001")).nextElementSibling).toHaveTextContent(/−60[,\s]000/);
    expect(screen.getByText(/^Deposit of 05 Jan/).nextElementSibling).toHaveTextContent(/−40[,\s]000/);
    expect(screen.queryByText("Advance to deduct")).toBeNull();
  });

  it("names the receipt whose invoice was credited, beside the deposits (INV-54)", async () => {
    h.totals = {
      ...h.totals, advance_applied: 100000, net_due: 19250,
      deposits: [
        { advance_id: "adv-1", number: "PRO-2027-0001", received_on: "2027-01-05", amount: 60000, vat: 0 },
        { kind: "RECEIPT", receipt_id: "rec-1", number: "REC-2027-0004", received_on: "2027-01-06", amount: 40000, vat: 0 },
      ],
    };
    const { InvoiceSubmitForm } = await import("./invoice-forms");
    show(<InvoiceSubmitForm invoice={{ invoice_id: INVOICE, status: "DRAFT" }} onClose={() => {}} onSubmitted={() => {}} onEdit={() => {}} />);
    expect((await screen.findByText("Receipt REC-2027-0004")).nextElementSibling).toHaveTextContent(/−40[,\s]000/);
    expect(screen.getByText("Deposit PRO-2027-0001").nextElementSibling).toHaveTextContent(/−60[,\s]000/);
  });
});

describe("money received", () => {
  it("an advance is not recorded until its client and that client's own file are chosen", async () => {
    const { ProformasPage } = await import("./proformas");
    const user = userEvent.setup();
    const asked: string[] = [];
    show(<ProformasPage />, {
      ...ROUTES,
      "/operations": (path: string) => {
        asked.push(path);
        return [{ dossier_id: FILE, ref: "DEMO-SFI-2026-0007", client_id: CLIENT, client_name: "Example Trading", entity_id: ENTITY }];
      },
    });
    await user.click(await screen.findByRole("button", { name: "Record a Deposit Received" }));
    const form = within(await screen.findByRole("dialog"));
    await untilOffered(form.getByRole("combobox", { name: /entity/i }), ENTITY);
    choose(form.getByRole("combobox", { name: /entity/i }), ENTITY);
    await user.type(form.getByRole("textbox", { name: /amount/i }), "60000");
    await user.type(form.getByPlaceholderText("Bank slip or transfer reference"), "SLIP-1");
    const save = form.getByRole("button", { name: "Record a Deposit Received" });
    expect(save).toBeDisabled();
    await pickRow(form.getByRole("button", { name: "Client" }), "Example Trading");
    // The owner's rule of 24/12/2026 (E2E-79), said where the file is chosen.
    expect(await form.findByText("Choose the client's file. If there is none yet, open it first.")).toBeInTheDocument();
    expect(save).toBeDisabled();
    await user.click(form.getByRole("combobox", { name: /operations file/i }));
    await user.click(await screen.findByRole("option", { name: /DEMO-SFI-2026-0007/ }));
    // Only this client's files, in the company that received the money.
    expect(asked.some((path) => path.includes(`client_id=${CLIENT}`) && path.includes(`entity_id=${ENTITY}`))).toBe(true);
    expect(form.queryByText("Choose the client's file. If there is none yet, open it first.")).toBeNull();
    await user.click(save);
    await waitFor(() => expect(h.payAdvance).toHaveBeenCalledWith(expect.objectContaining({ client_id: CLIENT, dossier_id: FILE, amount: 60000 })));
  });

  /** BIL-03: the disbursements first, then the services with their VAT. */
  it.each([
    ["what the deposit covers is said before it is recorded", { counted: true, disbursement: 8000000, service: 1000000, vat: 161426, beyond: 0 }],
    ["nothing is said for a company that does not count VAT on its deposits", { counted: false }],
  ])("%s", async (_what, answer) => {
    const { ProformasPage } = await import("./proformas");
    const user = userEvent.setup();
    const asked: string[] = [];
    show(<ProformasPage />, { ...ROUTES, "/proformas/deposit-cover": (path: string) => { asked.push(path); return answer; } });
    await user.click(await screen.findByRole("button", { name: "Record a Deposit Received" }));
    const form = within(await screen.findByRole("dialog"));
    await user.click(form.getByRole("combobox", { name: /operations file/i }));
    await user.click(await screen.findByRole("option", { name: /DEMO-SFI-2026-0007/ }));
    await user.type(form.getByRole("textbox", { name: /amount/i }), "9000000");
    await waitFor(() => expect(asked.at(-1)).toContain("amount=9000000"));
    expect(asked.at(-1)).toContain(`dossier_id=${FILE}`);
    if (!answer.counted) {
      expect(form.queryByText("Disbursements")).toBeNull();
      return;
    }
    expect((await form.findByText("Disbursements")).nextElementSibling).toHaveTextContent(/8[,\s]000[,\s]000/);
    expect(form.getByText("Services (HT)").nextElementSibling).toHaveTextContent(/838[,\s]574/);
    expect(form.getByText("VAT").nextElementSibling).toHaveTextContent(/161[,\s]426/);
    expect(form.queryByText("Beyond the quotation")).toBeNull();
  });

  it("an advance goes into one of the company's own bank, cash or mobile money accounts, its main one unless another is chosen", async () => {
    const { ProformasPage } = await import("./proformas");
    const user = userEvent.setup();
    const account = (n: string, over: Record<string, unknown>) =>
      ({ treasury_account_id: id(n), entity_id: ENTITY, kind: "BANK", currency: "XAF", is_active: true, is_primary: false, ...over });
    show(<ProformasPage />, {
      ...ROUTES,
      "/treasury-accounts": [
        account("1", { label: "Cash box", kind: "CASH", coa_code: "57111" }),
        account("2", { label: "Main bank", coa_code: "5211", is_primary: true }),
        account("3", { label: "Closed bank", coa_code: "5213", is_active: false }),
        account("4", { label: "Their bank", coa_code: "5214", entity_id: OTHER_ENTITY, is_primary: true }),
      ],
    });
    await user.click(await screen.findByRole("button", { name: "Record a Deposit Received" }));
    const form = within(await screen.findByRole("dialog"));
    // The file names the client and the company, and the company its own accounts.
    await user.click(form.getByRole("combobox", { name: /operations file/i }));
    await user.click(await screen.findByRole("option", { name: /DEMO-SFI-2026-0007/ }));
    const received = form.getByRole("combobox", { name: /treasury account/i });
    await waitFor(() => expect(received).toHaveTextContent("Main bank · 5211"));
    expect(optionsOf(received).filter((words) => /·/.test(words))).toEqual(["Cash box · 57111", "Main bank · 5211"]);
    choose(received, id("1"));
    await user.type(form.getByRole("textbox", { name: /amount/i }), "60000");
    await user.type(form.getByPlaceholderText("Bank slip or transfer reference"), "SLIP-1");
    await user.click(form.getByRole("button", { name: "Record a Deposit Received" }));
    await waitFor(() => expect(h.payAdvance).toHaveBeenCalledWith(expect.objectContaining({ entity_id: ENTITY, client_id: CLIENT, treasury_coa: "57111" })));
  });

  it("choosing another client lets go of the first one's file", async () => {
    const { ProformasPage } = await import("./proformas");
    const user = userEvent.setup();
    const second = id("9");
    show(<ProformasPage />, {
      ...ROUTES,
      "/clients": [{ client_id: CLIENT, name: "Example Trading" }, { client_id: second, name: "Second Trading" }],
      "/operations": [{ dossier_id: FILE, ref: "DEMO-SFI-2026-0007", client_id: CLIENT, client_name: "Example Trading", entity_id: ENTITY }],
    });
    await user.click(await screen.findByRole("button", { name: "Record a Deposit Received" }));
    const form = within(await screen.findByRole("dialog"));
    // The file first: it says whose it is and which company runs it.
    await user.click(form.getByRole("combobox", { name: /operations file/i }));
    await user.click(await screen.findByRole("option", { name: /DEMO-SFI-2026-0007/ }));
    expect(await form.findByRole("button", { name: "Change" })).toBeInTheDocument();
    await pickRow(form.getByRole("button", { name: "Client" }), "Second Trading");
    expect(form.queryByRole("button", { name: "Change" })).toBeNull();
    expect(form.getByRole("combobox", { name: /operations file/i })).toBeInTheDocument();
  });

  const RECEIPT = {
    receipt_id: NOTE, client_id: CLIENT, client_name: "Example Trading", method: "BANK", treasury_account_id: BANK, account_label: "Main bank", entity_name: "Demo Freight SARL",
    amount: 50000, received_on: "2026-12-15", status: "DRAFT", left_to_use: 0,
  };
  async function receipts(row: Record<string, unknown> = {}, routes: Record<string, RouteFixture> = {}) {
    const { ReceivablesPage } = await import("./receivables");
    show(<ReceivablesPage />, { ...ROUTES, "/receivables": [{ ...RECEIPT, ...row }], ...routes });
    return userEvent.setup();
  }

  it("a receipt names who paid, and is posted on the day it was received without asking whose books", async () => {
    const user = await receipts();

    await user.click(await screen.findByRole("button", { name: "New Receipt" }));
    const create = await screen.findByRole("dialog");
    await user.type(within(create).getByRole("textbox", { name: /amount/i }), "50000");
    // The only bank there is, is the one it went to.
    await waitFor(() => expect(within(create).getByRole("combobox", { name: /receiving account/i })).toHaveTextContent("Main bank"));
    expect(within(create).getByRole("button", { name: "Create Receipt" })).toBeDisabled();
    await pickRow(within(create).getByRole("button", { name: "Client" }), "Example Trading");
    await user.click(within(create).getByRole("button", { name: "Create Receipt" }));
    await waitFor(() => expect(h.createReceipt).toHaveBeenCalledWith(expect.objectContaining({ client_id: CLIENT, amount: 50000, treasury_account_id: BANK })));

    await user.click((await screen.findAllByRole("button", { name: "Post" }))[0]);
    const post = within(await screen.findByRole("dialog"));
    expect(post.getByText("Main bank")).toBeInTheDocument();
    expect(post.queryByRole("combobox", { name: /entity/i })).not.toBeInTheDocument();
    await user.click(post.getByRole("button", { name: "Post Receipt" }));
    await waitFor(() => expect(h.postReceipt).toHaveBeenCalledWith(NOTE, { entity_id: undefined, entry_date: "2026-12-15", source_doc_ref: undefined }));
  });

  it("a receipt opens with what the client still owes, and keeps what somebody typed instead (CST-24)", async () => {
    const user = await receipts({}, { "/receivables/ageing": { total: 118000, open_count: 2 } });
    await user.click(await screen.findByRole("button", { name: "New Receipt" }));
    const form = within(await screen.findByRole("dialog"));
    const amount = form.getByRole("textbox", { name: /amount/i });
    expect(amount).toHaveValue("");
    await pickRow(form.getByRole("button", { name: "Client" }), "Example Trading");
    await waitFor(() => expect(amount).toHaveValue("118,000"));
    await user.type(amount, "50000");
    await user.click(form.getByRole("button", { name: "Create Receipt" }));
    await waitFor(() => expect(h.createReceipt).toHaveBeenCalledWith(expect.objectContaining({ client_id: CLIENT, amount: 50000 })));
  });

  it("a link to a receipt opens it once: what is recorded while its window is closed does not bring it back", async () => {
    const { ReceivablesPage } = await import("./receivables");
    let status = "DRAFT";
    h.postReceipt.mockImplementation(async () => { status = "POSTED"; });
    show(<ReceivablesPage />, {
      ...ROUTES,
      "/receivables": () => [{ ...RECEIPT, status }],
      [`/receivables/${NOTE}`]: { ...RECEIPT, allocations: [] },
    }, `/payments/receivables?focus=${NOTE}`);
    const user = userEvent.setup();
    const drawer = within(await screen.findByRole("dialog", { name: /Receipt · 50,000/ }));
    expect(drawer.getByText(/Example Trading/)).toBeInTheDocument();
    await user.click(drawer.getByRole("button", { name: "Close" }));

    await user.click((await screen.findAllByRole("button", { name: "Post" }))[0]);
    await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Post Receipt" }));
    // Read again, and posted: its row has nothing left to post.
    await waitFor(() => expect(screen.queryAllByRole("button", { name: "Post" })).toEqual([]));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  describe("money that reaches an account kept in dollars (E2E-95)", () => {
    const DOLLARS = { treasury_account_id: BANK, entity_id: ENTITY, label: "Dollar bank", kind: "BANK", currency: "USD", coa_code: "52112", is_primary: true, is_active: true };
    const IN_DOLLARS: Record<string, RouteFixture> = {
      "/treasury-accounts": [DOLLARS],
      [`/treasury-accounts/${BANK}/exchange`]: { on: "2026-12-25", amount: 610000, currency: "XAF", rate: 1, account_amount: 1000, account_currency: "USD", account_rate: 610 },
    };

    it("a receipt is typed in dollars and says the francs counted for the client", async () => {
      const user = await receipts({}, IN_DOLLARS);
      await user.click(await screen.findByRole("button", { name: "New Receipt" }));
      const form = within(await screen.findByRole("dialog"));
      await waitFor(() => expect(form.getByRole("combobox", { name: /receiving account/i })).toHaveTextContent("Dollar bank · 52112 · USD"));
      await user.type(form.getByRole("textbox", { name: /^amount \(USD\)/i }), "1000");
      const counted = form.getByRole("textbox", { name: /counted for the client \(XAF\)/i });
      await waitFor(() => expect(counted).toHaveValue("610,000"));
      expect(form.getByText("1 USD = 610 XAF on 25/12/2026")).toBeInTheDocument();
      await pickRow(form.getByRole("button", { name: "Client" }), "Example Trading");
      await user.click(form.getByRole("button", { name: "Create Receipt" }));
      // The server works the francs out itself, on the day of the receipt.
      await waitFor(() => expect(h.createReceipt).toHaveBeenCalledWith(expect.objectContaining({ client_id: CLIENT, account_amount: 1000, amount: undefined })));
    });

    it("an advance takes the francs agreed with the client when they are typed", async () => {
      const { ProformasPage } = await import("./proformas");
      const user = userEvent.setup();
      show(<ProformasPage />, { ...ROUTES, ...IN_DOLLARS });
      await user.click(await screen.findByRole("button", { name: "Record a Deposit Received" }));
      const form = within(await screen.findByRole("dialog"));
      await user.click(form.getByRole("combobox", { name: /operations file/i }));
      await user.click(await screen.findByRole("option", { name: /DEMO-SFI-2026-0007/ }));
      await waitFor(() => expect(form.getByRole("combobox", { name: /treasury account/i })).toHaveTextContent("Dollar bank · 52112 · USD"));
      await user.type(form.getByRole("textbox", { name: /^amount \(USD\)/i }), "1000");
      const counted = form.getByRole("textbox", { name: /counted for the client \(XAF\)/i });
      await waitFor(() => expect(counted).toHaveValue("610,000"));
      await user.clear(counted);
      await user.type(counted, "600000");
      await user.type(form.getByPlaceholderText("Bank slip or transfer reference"), "SLIP-1");
      await user.click(form.getByRole("button", { name: "Record a Deposit Received" }));
      await waitFor(() => expect(h.payAdvance).toHaveBeenCalledWith(expect.objectContaining({ account_amount: 1000, amount: 600000 })));
    });

    // 600,000 francs agreed for 1,000 dollars were counted for 1,000 euros, 55,957 short.
    describe("what was typed for one account is not kept for another", () => {
      const EURO_BANK = id("8");
      const EUROS = { ...DOLLARS, treasury_account_id: EURO_BANK, label: "Euro bank", currency: "EUR", coa_code: "52113", is_primary: false };
      const inEuros = { on: "2026-12-25", amount: 655957, currency: "XAF", rate: 1, account_amount: 1000, account_currency: "EUR", account_rate: 655.957 };
      const BOTH: Record<string, RouteFixture> = { ...IN_DOLLARS, "/treasury-accounts": [DOLLARS, EUROS], [`/treasury-accounts/${EURO_BANK}/exchange`]: inEuros };
      const typeCounted = async (user: ReturnType<typeof userEvent.setup>, form: ReturnType<typeof within>) => {
        await user.type(form.getByRole("textbox", { name: /^amount \(USD\)/i }), "1000");
        const counted = form.getByRole("textbox", { name: /counted for the client \(XAF\)/i });
        await waitFor(() => expect(counted).toHaveValue("610,000"));
        await user.clear(counted);
        await user.type(counted, "600000");
      };
      const workedOut = (form: ReturnType<typeof within>) =>
        waitFor(() => expect(form.getByRole("textbox", { name: /counted for the client \(XAF\)/i })).toHaveValue("655,957"));

      it("on a receipt", async () => {
        const user = await receipts({}, BOTH);
        await user.click(await screen.findByRole("button", { name: "New Receipt" }));
        const form = within(await screen.findByRole("dialog"));
        const account = form.getByRole("combobox", { name: /receiving account/i });
        await untilOffered(account, BANK);
        choose(account, BANK);
        await typeCounted(user, form);
        choose(account, EURO_BANK);
        await workedOut(form);
        await pickRow(form.getByRole("button", { name: "Client" }), "Example Trading");
        await user.click(form.getByRole("button", { name: "Create Receipt" }));
        await waitFor(() => expect(h.createReceipt).toHaveBeenCalledWith(expect.objectContaining({ treasury_account_id: EURO_BANK, account_amount: 1000, amount: undefined })));
      });

      it("on an advance, when its account changes and when its company does", async () => {
        const { ProformasPage } = await import("./proformas");
        const user = userEvent.setup();
        show(<ProformasPage />, {
          ...ROUTES, ...BOTH,
          "/entities": [...ROUTES["/entities"], { entity_id: OTHER_ENTITY, legal_name: "Demo Warehouse SARL", code: "DWH" }],
          "/treasury-accounts": [DOLLARS, { ...EUROS, entity_id: OTHER_ENTITY, is_primary: true }, { ...EUROS, treasury_account_id: id("9"), label: "Second euro bank" }],
          [`/treasury-accounts/${id("9")}/exchange`]: inEuros,
        });
        await user.click(await screen.findByRole("button", { name: "Record a Deposit Received" }));
        const form = within(await screen.findByRole("dialog"));
        await user.click(form.getByRole("combobox", { name: /operations file/i }));
        await user.click(await screen.findByRole("option", { name: /DEMO-SFI-2026-0007/ }));
        const account = () => form.getByRole("combobox", { name: /treasury account/i });
        await waitFor(() => expect(account()).toHaveTextContent("Dollar bank"));

        await typeCounted(user, form);
        choose(account(), id("9"));
        await workedOut(form);

        choose(account(), BANK);
        await waitFor(() => expect(form.getByRole("textbox", { name: /counted for the client \(XAF\)/i })).toHaveValue("610,000"));
        await user.clear(form.getByRole("textbox", { name: /counted for the client \(XAF\)/i }));
        await user.type(form.getByRole("textbox", { name: /counted for the client \(XAF\)/i }), "600000");
        choose(form.getByRole("combobox", { name: /entity/i }), OTHER_ENTITY);
        await waitFor(() => expect(account()).toHaveTextContent("Euro bank"));
        await workedOut(form);
      });
    });
  });

  it("a receipt of a closed month is posted on the first day that can be used, once somebody agrees", async () => {
    h.postReceipt.mockRejectedValueOnce(new ApiError("PERIOD_NOT_OPEN", "The server's own words.", 422, { books: { day: "2026-12-15", reason: "CLOSED", first_open: "2027-01-01" } } as never));
    const user = await receipts();
    await user.click((await screen.findAllByRole("button", { name: "Post" }))[0]);
    const post = within(await screen.findByRole("dialog"));
    await user.click(post.getByRole("button", { name: "Post Receipt" }));
    expect(await post.findByText("The month of 15/12/2026 is closed in the books. The next open month starts on 01/01/2027.")).toBeInTheDocument();
    expect(post.getByRole("button", { name: "Post Receipt" })).toBeDisabled();
    await user.click(post.getByRole("button", { name: /01\/01\/2027/ }));
    await user.click(post.getByRole("button", { name: "Post Receipt" }));
    await waitFor(() => expect(h.postReceipt).toHaveBeenLastCalledWith(NOTE, expect.objectContaining({ entry_date: "2027-01-01" })));
  });

  it("cash that names no till is asked for its company only when there are several", async () => {
    const user = await receipts({ method: "CASH", treasury_account_id: null, account_label: null, entity_name: null }, {
      "/entities": [...ROUTES["/entities"], { entity_id: OTHER_ENTITY, legal_name: "Demo Warehouse SARL", code: "DWH" }],
    });
    await user.click((await screen.findAllByRole("button", { name: "Post" }))[0]);
    const post = within(await screen.findByRole("dialog"));
    const company = await post.findByRole("combobox", { name: /entity/i });
    expect(post.getByRole("button", { name: "Post Receipt" })).toBeDisabled();
    choose(company, OTHER_ENTITY);
    await user.click(post.getByRole("button", { name: "Post Receipt" }));
    await waitFor(() => expect(h.postReceipt).toHaveBeenCalledWith(NOTE, expect.objectContaining({ entity_id: OTHER_ENTITY })));
  });

  it("a receipt that was reversed says its money never arrived, and offers none of it (INV-53)", async () => {
    const REVERSED = { status: "REVERSED", amount: 20000, left_to_use: 0, doc_number: "DEMO-REC-2026-0003" };
    const user = await receipts(REVERSED, { [`/receivables/${NOTE}`]: { ...RECEIPT, ...REVERSED, allocations: [{ allocation_id: id("9"), doc_number: "DEMO-INV-2026-0014", amount: 20000 }], open_invoices: [] } });
    expect((await screen.findAllByText("Reversed")).length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: "Use on an Invoice" })).not.toBeInTheDocument();
    await user.click(screen.getAllByText("DEMO-REC-2026-0003")[0]);
    const drawer = within(await screen.findByRole("dialog"));
    expect(await drawer.findByText("This Receipt Was Reversed")).toBeInTheDocument();
    // It pays nothing, so it lists nothing as paid.
    expect(drawer.queryByText("DEMO-INV-2026-0014")).not.toBeInTheDocument();
    expect(drawer.queryByRole("button", { name: "Use on an Invoice" })).not.toBeInTheDocument();
  });

  describe("before its invoice was made", () => {
    const POSTED = { status: "POSTED_LOCKED", amount: 20000, left_to_use: 20000, doc_number: "DEMO-REC-2026-0003" };
    const use = async (user: ReturnType<typeof userEvent.setup>) => {
      await user.click((await screen.findAllByRole("button", { name: "Use on an Invoice" }))[0]);
      return within(await screen.findByRole("dialog"));
    };

    it("is used on an invoice made afterwards, for as much as both can take", async () => {
      const owes = (n: string, doc: string, outstanding: number) => ({ invoice_id: id(n), doc_number: doc, invoice_date: "2026-12-20", outstanding });
      const user = await receipts(POSTED, {
        [`/receivables/${NOTE}`]: { ...RECEIPT, ...POSTED, allocations: [], open_invoices: [owes("1", "DEMO-INV-2026-0014", 8000), owes("2", "DEMO-INV-2026-0015", 319250)] },
      });
      const form = await use(user);
      expect(form.getByText("DEMO-REC-2026-0003 · Example Trading · 20,000 XAF left on this receipt")).toBeInTheDocument();
      const invoice = await form.findByRole("combobox", { name: /invoice/i });
      expect(form.getByRole("button", { name: "Use This Amount" })).toBeDisabled();
      choose(invoice, id("1"));
      expect(form.getByRole("textbox", { name: /amount to use/i })).toHaveValue("8,000");
      choose(invoice, id("2"));
      expect(form.getByRole("textbox", { name: /amount to use/i })).toHaveValue("20,000");
      await user.click(form.getByRole("button", { name: "Use This Amount" }));
      await waitFor(() => expect(h.allocateReceipt).toHaveBeenCalledWith(NOTE, { invoice_id: id("2"), amount: 20000 }));
    });

    it("waits when the client has no unpaid invoice yet", async () => {
      const user = await receipts(POSTED, { [`/receivables/${NOTE}`]: { ...RECEIPT, ...POSTED, allocations: [], open_invoices: [] } });
      const form = await use(user);
      expect(await form.findByText("The money stays in the client's favour. Once their next invoice is posted, you can use it here.")).toBeInTheDocument();
      expect(form.queryByRole("button", { name: "Use This Amount" })).not.toBeInTheDocument();
    });

    it("is not offered on a receipt whose money is all on invoices", async () => {
      await receipts({ ...POSTED, left_to_use: 0 });
      expect((await screen.findAllByText("DEMO-REC-2026-0003")).length).toBeGreaterThan(0);
      expect(screen.queryByRole("button", { name: "Use on an Invoice" })).not.toBeInTheDocument();
    });
  });
});
