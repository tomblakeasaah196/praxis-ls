/**
 * The lines of an invoice while they are written (owner, 23/12/2026): the client
 * is charged the VAT they accepted, our own services start at the standard rate
 * and one with no VAT says why; a charge paid for the client shows what it was
 * quoted at beside what the file really paid; and a charge the file's other
 * invoices bill already says so (E2E-117).
 *
 * The window used to show no VAT at all. It sent the code it had read, or
 * nothing, and the books then charged whatever the charge's own rule said.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { axe } from "jest-axe";
import { choose, optionsOf, untilOffered } from "@/test/choose";
import { ApiError } from "@/lib/api-client";
import { setLang } from "@/lib/i18n";

const CHARGE = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const ENTITY = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
const STD = "11111111-1111-4111-8111-111111111111";
const EXPORT = "22222222-2222-4222-8222-222222222222";
const REASON = "Goods in transit to Chad, exempt.";
const REGISTERED = { charged: true, regime: "REEL", tax_code_id: STD, rate_percent: 19.25 };
const FRANCHISE = { charged: false, regime: "FRANCHISE", tax_code_id: null, rate_percent: null };

const h = vi.hoisted(() => ({
  save: vi.fn(),
  invoice: {} as Record<string, unknown>,
  company: {} as Record<string, unknown>,
  costs: [] as Record<string, unknown>[],
  already: [] as Record<string, unknown>[],
  totals: {} as Record<string, unknown>,
  submit: vi.fn(),
}));

vi.mock("@/lib/api-client", async () => (await import("@/test/screen-harness")).apiClientMock());
vi.mock("@/lib/masterdata-api", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  listSalesTaxCodes: async () => ({
    codes: [
      { tax_code_id: EXPORT, code: "TVA_EXPORT", rate_percent: "0.0000" },
      { tax_code_id: STD, code: "TVA_STD", rate_percent: "19.2500" },
    ],
    degraded: false,
  }),
}));
vi.mock("@/lib/finance-api", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  loadClients: async () => [],
  loadEntities: async () => [],
  getInvoice: async () => h.invoice,
  getSalesVat: async () => h.company,
  listRealCosts: async () => h.costs,
  listAlreadyBilled: async () => h.already,
  submitInvoice: h.submit,
  getInvoiceTotals: async () => h.totals,
  updateInvoiceDraft: h.save,
}));

type Line = Record<string, unknown>;
const service = (over: Line = {}): Line => ({
  dictionary_item_id: CHARGE, label: "File Opening", qty: "2", unit_price: "50000.00", line_ht: "100000.00", is_disbursement: false,
  tax_code_id: STD, vat_reason: null, sale_tax_code_id: STD, sale_tax_rate_percent: "19.2500", ...over,
});
const passedOn = (over: Line = {}) => service({ label: "Port Dues", qty: "1", unit_price: "30000.00", line_ht: "30000.00", is_disbursement: true, tax_code_id: null, sale_tax_code_id: null, sale_tax_rate_percent: null, ...over });

async function edit(lines: Line[], company: Record<string, unknown> = REGISTERED) {
  h.invoice = { invoice_id: "inv-1", entity_id: ENTITY, status: "DRAFT", client_id: null, dossier_id: "file-1", lines };
  h.company = company;
  const { InvoiceEditForm } = await import("./invoice-forms");
  const { renderScreen } = await import("@/test/screen-harness");
  const view = renderScreen(<InvoiceEditForm invoiceId="inv-1" onClose={() => {}} onSaved={() => {}} />, { routes: {} });
  const save = await screen.findByRole("button", { name: /^(Save Changes|Enregistrer les modifications)$/ });
  await waitFor(() => expect(screen.queryByText(/Loading invoice/)).toBeNull());
  return { ...view, save, user: userEvent.setup() };
}
const vatOf = (name = "File Opening") => screen.getByLabelText(`VAT on ${name}`);
const why = (name = "File Opening") => screen.queryByLabelText(`Reason for no VAT on ${name}`) as HTMLInputElement | null;
const sent = () => h.save.mock.calls[0][1].lines as Line[];
/** One figure of the totals under the lines. */
const total = (label: string) => within(screen.getByText("Totals").parentElement!).getByText(label).nextElementSibling!.textContent;

beforeEach(() => {
  vi.clearAllMocks();
  h.save.mockResolvedValue({});
  h.costs = [];
  h.already = [];
});
afterEach(() => setLang("en"));

describe("what each line is charged", () => {
  it("is shown beside its amount, and the invoice's own totals under the lines", async () => {
    await edit([service(), passedOn()]);
    await untilOffered(vatOf(), "VAT 19.25%");
    expect(vatOf()).toHaveTextContent("VAT 19.25%");
    expect(screen.queryByLabelText("VAT on Port Dues")).toBeNull();
    // 100,000 of ours and its 19,250, and 30,000 paid for the client with nothing added.
    expect(total("Services (HT)")).toContain("100,000");
    expect(total("Disbursements")).toContain("30,000");
    expect(total("VAT")).toContain("19,250");
    expect(total("Total TTC")).toContain("149,250");
  });

  it("is the share the client accepted in a family sold at one price, until its figures change", async () => {
    // 10,000 of them at 49.05 each: the client accepted 490,476, not 490,500.
    await edit([service({ qty: "10000", unit_price: "49.05", line_ht: "490476.00" })]);
    expect(total("Services (HT)")).toContain("490,476");
    fireEvent.change(screen.getByLabelText("Quantity, line 1"), { target: { value: "5000" } });
    expect(total("Services (HT)")).toContain("245,250");
  });
});

describe("a line nobody has spoken for", () => {
  it("shows what its charge is sold at, and leaves the choice to the server", async () => {
    const { save, user } = await edit([service({ tax_code_id: null })]);
    await untilOffered(vatOf(), "VAT 19.25%");
    expect(vatOf()).toHaveTextContent("VAT 19.25%");
    expect(why()).toBeNull();
    await user.click(save);
    await waitFor(() => expect(h.save).toHaveBeenCalled());
    expect(sent()[0]).not.toHaveProperty("tax_code_id");
    expect(sent()[0]).not.toHaveProperty("vat_reason");
  });

  it("has no VAT, and nothing to explain, in a company that charges none", async () => {
    await edit([service({ tax_code_id: null })], FRANCHISE);
    expect(vatOf()).toHaveTextContent("No VAT");
    expect(why()).toBeNull();
    expect(total("VAT")).toBe("0");
  });
});

describe("a service without VAT", () => {
  it("asks why, and is saved with the choice and the reason", async () => {
    const { save, user } = await edit([service()]);
    await untilOffered(vatOf(), "VAT 19.25%");
    choose(vatOf(), "No VAT");
    expect(total("VAT")).toBe("0");
    fireEvent.change(why()!, { target: { value: `  ${REASON} ` } });
    await user.click(save);
    await waitFor(() => expect(h.save).toHaveBeenCalled());
    expect(sent()[0]).toMatchObject({ tax_code_id: null, vat_reason: REASON });
  });

  it("is saved without its reason too: the draft waits, and the reason stays owed", async () => {
    const { save, user } = await edit([service()]);
    await untilOffered(vatOf(), "VAT 19.25%");
    choose(vatOf(), "No VAT");
    await user.click(save);
    await waitFor(() => expect(h.save).toHaveBeenCalled());
    expect(sent()[0]).toMatchObject({ tax_code_id: null, vat_reason: "" });
  });

  it("reads back as it was saved: a choice made, with or without its reason", async () => {
    await edit([service({ tax_code_id: null, vat_reason: REASON }), service({ label: "Storage", tax_code_id: null, vat_reason: "" })]);
    expect(vatOf()).toHaveTextContent("No VAT");
    expect(why()).toHaveValue(REASON);
    expect(vatOf("Storage")).toHaveTextContent("No VAT");
    expect(why("Storage")).toHaveValue("");
  });

  it("at the export rate it asks as well, unless the charge itself is sold at 0 %", async () => {
    await edit([service({ tax_code_id: EXPORT }), service({ label: "Export Handling", tax_code_id: EXPORT, sale_tax_code_id: EXPORT, sale_tax_rate_percent: "0.0000" })]);
    expect(optionsOf(vatOf())).toEqual(["No VAT", "VAT 19.25%", "VAT 0% (Exports)"]);
    expect(why()).toBeInTheDocument();
    expect(why("Export Handling")).toBeNull();
  });

  it("reads without a fault to a screen reader", async () => {
    const { baseElement } = await edit([service({ tax_code_id: null, vat_reason: "" }), passedOn()]);
    fireEvent.blur(why()!);
    expect(why()).toHaveAccessibleDescription("At least 10 characters.");
    expect(await axe(baseElement)).toHaveNoViolations();
  });

  it("is asked in French of a French reader", async () => {
    setLang("fr");
    await edit([service({ label: "Ouverture de dossier", tax_code_id: null, vat_reason: "" })]);
    expect(screen.getByLabelText("TVA sur Ouverture de dossier")).toHaveTextContent("Sans TVA");
    expect(screen.getByLabelText("Motif de l'absence de TVA sur Ouverture de dossier")).toBeInTheDocument();
  });
});

describe("a charge paid for the client: quoted beside real", () => {
  const PORT = "99999999-9999-4999-8999-999999999999";
  const cost = (over = {}) => ({ dictionary_item_id: PORT, quoted: 30000, recorded: 59625, billed: 0, left: 59625, left_vat: 9625, ...over });
  const port = (over: Line = {}) => passedOn({ dictionary_item_id: PORT, ...over });
  const bill = () => screen.queryByRole("button", { name: "Bill the Real Cost" });

  it("shows both, and bills what was really paid with its supplier's VAT told apart", async () => {
    h.costs = [cost()];
    const { save, user } = await edit([port()]);
    expect(await screen.findByText("Quoted: 30,000 XAF. Real cost on the file: 59,625 XAF.")).toBeInTheDocument();
    await user.click(bill()!);
    expect(total("Disbursements")).toContain("59,625");
    expect(bill()).toBeNull();
    await user.click(save);
    await waitFor(() => expect(h.save).toHaveBeenCalled());
    expect(sent()[0]).toMatchObject({ qty: 1, unit_price: 50000, supplier_vat_amount: 9625, is_disbursement: true });
  });

  it("keeps the quantity when a price for one comes to the amount, and bills one amount when none does", async () => {
    h.costs = [cost({ left: 90000, left_vat: 0 })];
    const { save, user } = await edit([port({ qty: "3", unit_price: "10000" })]);
    await screen.findByText(/^Quoted/);
    await user.click(bill()!);
    await user.click(save);
    await waitFor(() => expect(h.save).toHaveBeenCalledTimes(1));
    expect(sent()[0]).toMatchObject({ qty: 3, unit_price: 30000, supplier_vat_amount: null });
  });

  it("bills one amount when no price for one comes to it", async () => {
    h.costs = [cost({ left: 100001, left_vat: 0 })];
    const { save, user } = await edit([port({ qty: "12500", unit_price: "5" })]);
    await screen.findByText(/^Quoted/);
    await user.click(bill()!);
    await user.click(save);
    await waitFor(() => expect(h.save).toHaveBeenCalledTimes(1));
    expect(sent()[0]).toMatchObject({ qty: 1, unit_price: 100001 });
  });

  it("says when nothing was recorded, when another invoice has it, and speaks once for two boxes of one charge", async () => {
    h.costs = [cost({ recorded: 0, left: 0, left_vat: 0 })];
    const { unmount } = await edit([port()]);
    expect(await screen.findByText("Quoted: 30,000 XAF. No cost recorded on the file yet.")).toBeInTheDocument();
    expect(bill()).toBeNull();
    unmount();

    // The invoice that has it is named under it. A file with two accepted quotations has invoices that answer to the other.
    h.costs = [cost({ quoted: null, billed: 59625, left: 0, left_vat: 0 })];
    h.already = [{ dictionary_item_id: PORT, quoted: null, billed: 59625, on: [on()] }];
    const { unmount: next } = await edit([port({ label: "Port Dues 20'" }), port({ label: "Port Dues 40'" })]);
    expect(await screen.findByText("These 2 lines together. Real cost on the file: 59,625 XAF.")).toBeInTheDocument();
    expect(screen.getByText("Already billed on DEMO-INV-2027-0001: 59,625 XAF.")).toBeInTheDocument();
    expect(screen.getAllByText(/Real cost on the file/)).toHaveLength(1);
    expect(bill()).toBeNull();
    next();

    h.already = [];
    await edit([port()]);
    expect(await screen.findByText("Real cost on the file: 59,625 XAF. Already on its other invoices: 59,625 XAF.")).toBeInTheDocument();
  });
});

/** One of the file's other invoices, as the server names it. */
const on = (over = {}) => ({ invoice_id: "inv-0", doc_number: "DEMO-INV-2027-0001", status: "POSTED_LOCKED", day: "2027-01-04", amount: 100000, ...over });

describe("a charge the file's other invoices bill already", () => {
  const billed = (over = {}) => ({ dictionary_item_id: CHARGE, billed: 100000, quoted: 100000, on: [on()], ...over });
  const said = () => screen.findByText(/^Already billed on/);

  it("is said under the line, with what it takes to bill it again", async () => {
    h.already = [billed()];
    await edit([service()]);
    expect(await said()).toHaveTextContent("Already billed on DEMO-INV-2027-0001: 100,000 XAF of the 100,000 XAF quoted. Billing more needs a written reason.");
    expect(await said()).toHaveClass("text-warn");
  });

  it("in parts it asks for nothing, until the parts pass what was quoted", async () => {
    h.already = [billed({ billed: 25000, quoted: 125000 })];
    await edit([service()]);
    expect(await said()).toHaveTextContent(/of the 125,000 XAF quoted\.$/);
    expect(await said()).not.toHaveClass("text-warn");
    fireEvent.change(screen.getByLabelText("Quantity, line 1"), { target: { value: "3" } });
    expect(await said()).toHaveTextContent(/Billing more needs a written reason\.$/);
  });

  it("counts every line of the charge, and speaks once", async () => {
    h.already = [billed({ billed: 50000, quoted: 200000 })];
    await edit([service(), service({ label: "File Opening, second file" })]);
    expect(await said()).toHaveTextContent(/Billing more needs a written reason\.$/);
    expect(screen.getAllByText(/^Already billed on/)).toHaveLength(1);
  });

  it("a charge paid for the client is free up to what the file really paid", async () => {
    h.already = [billed({ billed: 30000, quoted: 30000 })];
    h.costs = [{ dictionary_item_id: CHARGE, quoted: 30000, recorded: 60000, billed: 30000, left: 30000, left_vat: 0 }];
    await edit([passedOn()]);
    expect(await said()).toHaveTextContent(/of the 30,000 XAF quoted\.$/);
    fireEvent.change(screen.getByLabelText("Unit price, line 1"), { target: { value: "31000" } });
    expect(await said()).toHaveTextContent(/Billing more needs a written reason\.$/);
  });

  it("names an invoice with no number by its day, three of them at most, and holds nothing back when there is no quotation", async () => {
    const draft = on({ invoice_id: "inv-2", doc_number: null, status: "DRAFT" });
    h.already = [billed({ quoted: null, on: [on(), draft, on({ invoice_id: "inv-3", doc_number: null, status: "SUBMITTED_FOR_APPROVAL" }), on({ invoice_id: "inv-4" }), on({ invoice_id: "inv-5" })] })];
    const { unmount } = await edit([service()]);
    expect(await said()).toHaveTextContent(/^Already billed on DEMO-INV-2027-0001, a draft of 04 Jan 2027, an invoice of 04 Jan 2027 waiting for approval and 2 more: 100,000 XAF\.$/);
    unmount();
    setLang("fr");
    h.already = [billed({ on: [draft] })];
    await edit([service()]);
    expect(await screen.findByText(/^Déjà facturé sur un brouillon du 04 janv\. 2027 : .*Facturer davantage demande un motif écrit\.$/)).toBeInTheDocument();
  });
});

describe("before it is submitted", () => {
  it("names the services that still do not say why, and sends the person back to the draft", async () => {
    h.totals = {
      totals: { subtotal_ht: 100000, disbursement_total: 0, tax_total: 0, total: 100000 }, advance_applied: 0, net_due: 100000,
      line_count: 1, missing: [], unnamed: [], books: null, vat_reasons: [{ line_no: 1, label: "File Opening" }],
      by_price: [{ line_no: 2, label: "Handling", quoted_as: "Forklift at the depot" }],
    };
    const { InvoiceSubmitForm } = await import("./invoice-forms");
    const { renderScreen } = await import("@/test/screen-harness");
    const onEdit = vi.fn();
    renderScreen(<InvoiceSubmitForm invoice={{ invoice_id: "inv-1", status: "DRAFT" }} onClose={() => {}} onSubmitted={() => {}} onEdit={onEdit} />, { routes: {} });
    const said = (await screen.findByText("Say why there is no VAT on “File Opening”, in at least 10 characters.")).closest<HTMLElement>('[role="status"]')!;
    expect(screen.getByRole("button", { name: "Submit Invoice" })).toBeDisabled();
    // A line Sales typed by hand, known by its price alone: Finance checks it.
    expect(screen.getByText("“Handling” bills “Forklift at the depot” of the quotation. Only their price is the same.")).toBeInTheDocument();
    fireEvent.click(within(said).getByRole("button", { name: "Edit Draft" }));
    expect(onEdit).toHaveBeenCalled();
  });

  const again = { line_no: 1, label: "File Opening", code: "ALREADY_BILLED", quoted: 100000, billed: 100000, on: [on()] };
  const words = "“File Opening” is already billed on DEMO-INV-2027-0001: 100,000 XAF of the 100,000 XAF quoted. Remove it, or save the draft with a reason.";
  async function submitting(over = {}) {
    h.totals = {
      totals: { subtotal_ht: 100000, disbursement_total: 0, tax_total: 19250, total: 119250 }, advance_applied: 0, net_due: 119250,
      line_count: 1, missing: [], unnamed: [], books: null, vat_reasons: [], by_price: [], billed_again: [], ...over,
    };
    const { InvoiceSubmitForm } = await import("./invoice-forms");
    const { renderScreen } = await import("@/test/screen-harness");
    const onSubmitted = vi.fn();
    renderScreen(<InvoiceSubmitForm invoice={{ invoice_id: "inv-1", status: "DRAFT" }} onClose={() => {}} onSubmitted={onSubmitted} onEdit={() => {}} />, { routes: {} });
    await screen.findByText("Total TTC");
    return { onSubmitted, button: screen.getByRole("button", { name: "Submit Invoice" }) };
  }

  it("a line another invoice bills already holds it back, and names that invoice", async () => {
    const { button } = await submitting({ billed_again: [again] });
    expect(screen.getByText("This invoice is not ready to submit")).toBeInTheDocument();
    expect(screen.getByText(words)).toBeInTheDocument();
    expect(button).toBeDisabled();
  });

  it("says the same when that other invoice was written while this window was open", async () => {
    h.submit.mockRejectedValueOnce(new ApiError("NOT_PRICED_BY_QUOTATION", "refused", 422, { doc_number: "QT-0042", violations: [again] } as never));
    const { button, onSubmitted } = await submitting();
    fireEvent.click(button);
    expect(await screen.findByText(words)).toBeInTheDocument();
    expect(button).toBeDisabled();
    expect(onSubmitted).not.toHaveBeenCalled();
  });
});

describe("a quotation in another currency that kept no rate", () => {
  it("says so in the server's words, instead of claiming that something differs", async () => {
    const said = "The accepted quotation QT-0042 is in USD and was sent before its exchange rate was kept with it, so these prices cannot be compared with it. Ask someone who approves invoices to save them with a reason.";
    h.save.mockRejectedValueOnce(new ApiError("NOT_PRICED_BY_QUOTATION", said, 422, { doc_number: "QT-0042", violations: [] } as never));
    const { save, user } = await edit([service()]);
    await user.click(save);
    expect(await screen.findByText("These prices cannot be compared with the quotation")).toBeInTheDocument();
    expect(screen.getByText(said)).toBeInTheDocument();
    expect(screen.queryByText(/This invoice differs/)).toBeNull();
  });
});
