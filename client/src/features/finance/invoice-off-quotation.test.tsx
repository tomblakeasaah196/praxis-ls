/**
 * An invoice is checked against the quotation its client accepted.
 *
 * The form used to end in a red sentence with no way on, and it left out,
 * silently, a line Sales had typed without a charge. It now says which lines
 * differ, takes a reason from whoever the server says may write it, and asks for
 * the charge a line is missing.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { choose } from "@/test/choose";
import { ShellContext } from "@/app/layout/shell-context";
import { setLang } from "@/lib/i18n";
import { EMPTY_SHELL_PREFS } from "@/lib/preferences";
import type { NavAccess } from "@/lib/nav-access";

const CHARGE = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const VAT = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const h = vi.hoisted(() => ({
  save: vi.fn(),
  invoice: {} as Record<string, unknown>,
}));

vi.mock("@/lib/finance-api", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  loadClients: async () => [],
  loadEntities: async () => [],
  getInvoice: async () => h.invoice,
  updateInvoiceDraft: h.save,
}));
vi.mock("@/lib/api-client", async () => (await import("@/test/screen-harness")).apiClientMock());

const line = (over = {}) => ({ dictionary_item_id: CHARGE, label: "File Opening", qty: "1", unit_price: "65000.00", is_disbursement: false, tax_code_id: VAT, ...over });

async function edit(lines: Record<string, unknown>[], actions = ["view", "edit"], routes: Record<string, unknown> = {}, saveLabel = "Save Changes") {
  h.invoice = { invoice_id: "inv-1", status: "DRAFT", client_id: null, lines };
  const { InvoiceEditForm } = await import("./invoice-forms");
  const { renderScreen } = await import("@/test/screen-harness");
  const onSaved = vi.fn();
  const access = { modules: ["MOD-51"], groups: [], byGroup: {}, isCeo: false, version: "v", actions: { "MOD-51": actions } } as unknown as NavAccess;
  renderScreen(
    <ShellContext.Provider
      value={{ access, ready: true, resolved: true, prefs: EMPTY_SHELL_PREFS, setPrefs: () => {}, grantNotice: null, dismissGrantNotice: () => {} }}
    >
      <InvoiceEditForm invoiceId="inv-1" onClose={() => {}} onSaved={onSaved} />
    </ShellContext.Provider>,
    { routes },
  );
  const save = await screen.findByRole("button", { name: saveLabel });
  return { onSaved, save, user: userEvent.setup() };
}

async function refuse(violations: Record<string, unknown>[], { number = "QT-0042", mayExplain = false }: { number?: string | null; mayExplain?: boolean } = {}) {
  const { ApiError } = await import("@/lib/api-client");
  h.save.mockRejectedValueOnce(
    new ApiError(number ? "NOT_PRICED_BY_QUOTATION" : "NO_ACCEPTED_QUOTATION", "refused", 422, { doc_number: number, violations, may_explain: mayExplain } as never),
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  h.save.mockReset();
  h.save.mockResolvedValue({});
});

describe("Edit Invoice Draft: what is sent", () => {
  it("keeps the VAT a line was quoted with", async () => {
    const { save, user } = await edit([line()]);
    await user.click(save);
    await waitFor(() => expect(h.save).toHaveBeenCalledTimes(1));
    expect(h.save.mock.calls[0][1].lines).toEqual([expect.objectContaining({ dictionary_item_id: CHARGE, qty: 1, unit_price: 65000, tax_code_id: VAT })]);
  });

  it("names each charge in the reader's language, and leaves words typed by hand alone", async () => {
    setLang("fr");
    try {
      const names = { item_label_en: "File Opening", item_label_fr: "Ouverture de Dossier" };
      await edit([line(names), line({ ...names, label: "Weekend release" })], ["view", "edit"], {}, "Enregistrer les modifications");
      expect(screen.getByText("Ouverture de Dossier")).toBeInTheDocument();
      expect(screen.getByText("Weekend release")).toBeInTheDocument();
      expect(screen.queryByText("File Opening")).toBeNull();
    } finally {
      setLang("en");
    }
  });

  it("asks for the charge of a line that has none, instead of leaving it out", async () => {
    const { save, user } = await edit([line(), line({ dictionary_item_id: null, label: "Weekend release", unit_price: "35000" })]);
    await user.click(save);
    expect(await screen.findByText("Pick the charge for “Weekend release”, or remove that line.")).toBeInTheDocument();
    expect(h.save).not.toHaveBeenCalled();
  });
});

describe("Edit Invoice Draft: an invoice that differs from the accepted quotation", () => {
  const violations = [
    { line_no: 1, label: "File Opening", code: "PRICE_MISMATCH", quoted: 50000, billed: 65000 },
    { line_no: 2, label: "Storage", code: "NOT_QUOTED", billed: 9000 },
  ];

  it("says which lines differ, and by how much", async () => {
    await refuse(violations);
    const { save, user } = await edit([line()]);
    await user.click(save);
    const said = (await screen.findByText("This invoice differs from quotation QT-0042, which the client accepted")).closest<HTMLElement>('[role="status"]')!;
    expect(within(said).getAllByRole("listitem").map((li) => li.textContent)).toEqual([
      "File Opening: quoted at 50,000 XAF, billed at 65,000 XAF",
      "Storage: not on the quotation",
    ]);
  });

  it("names the invoices that bill a line already, and a quantity above the one quoted", async () => {
    const on = { invoice_id: "inv-0", doc_number: "DEMO-INV-2027-0001", status: "POSTED_LOCKED", day: "2027-01-04", amount: 50000 };
    await refuse([
      { line_no: 1, label: "File Opening", code: "ALREADY_BILLED", quoted: 50000, billed: 50000, on: [on] },
      { line_no: 2, label: "Handling", code: "ABOVE_QUOTED", quoted: 40, billed: 42.5 },
      { line_no: 3, label: "Storage", code: "QUOTED_ONCE", quoted: 3 },
    ]);
    const { save, user } = await edit([line()]);
    await user.click(save);
    await screen.findByText("This invoice differs from quotation QT-0042, which the client accepted");
    expect(screen.getAllByRole("listitem").map((li) => li.textContent)).toEqual([
      "File Opening: already billed on DEMO-INV-2027-0001, 50,000 XAF of the 50,000 XAF quoted",
      "Handling: quoted for 40, billed for 42.5",
      "Storage: billed on several lines that together pass the quantity quoted (3). Remove the extra one, or correct the quantities.",
    ]);
  });

  it("sends someone who may not write the reason to an approver", async () => {
    await refuse(violations);
    const { save, user } = await edit([line()]);
    await user.click(save);
    expect(await screen.findByText(/ask someone who approves invoices/)).toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: /Reason for the Difference/ })).toBeNull();
  });

  // The server knows what differs, who is saving and whether anybody will approve it (E2E-117).
  it("takes the reason from whoever the server says may write it, and saves with it", async () => {
    await refuse([{ line_no: 1, label: "Handling", code: "ABOVE_QUOTED", quoted: 40, billed: 42 }], { mayExplain: true });
    const { save, user, onSaved } = await edit([line()]);
    await user.click(save);
    await user.type(await screen.findByRole("textbox", { name: /Reason for the Difference/ }), "Two more boxes, agreed by phone");
    expect(screen.queryByText(/ask someone who approves invoices/)).toBeNull();
    await user.click(save);
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(h.save.mock.calls[0][1]).not.toHaveProperty("pricing_override");
    expect(h.save.mock.calls[1][1].pricing_override).toEqual({ reason: "Two more boxes, agreed by phone" });
  });

  it("stops offering it when the lines are changed to something else than a quantity", async () => {
    await refuse([{ line_no: 1, label: "File Opening", code: "ABOVE_QUOTED", quoted: 1, billed: 2 }], { mayExplain: true });
    const { save, user } = await edit([line()]);
    await user.click(save);
    await user.type(await screen.findByRole("textbox", { name: /Reason for the Difference/ }), "Two more boxes, agreed by phone");
    await refuse([violations[0]]);
    await user.click(save);
    expect(await screen.findByText(/ask someone who approves invoices/)).toBeInTheDocument();
    expect(screen.getAllByRole("listitem").map((li) => li.textContent)).toEqual(["File Opening: quoted at 50,000 XAF, billed at 65,000 XAF"]);
    expect(screen.queryByRole("textbox", { name: /Reason for the Difference/ })).toBeNull();
  });

  it("does not send a reason too short to mean anything", async () => {
    await refuse(violations, { mayExplain: true });
    const { save, user } = await edit([line()]);
    await user.click(save);
    await user.type(await screen.findByRole("textbox", { name: /Reason for the Difference/ }), "ok");
    await refuse(violations, { mayExplain: true });
    await user.click(save);
    await waitFor(() => expect(h.save).toHaveBeenCalledTimes(2));
    expect(h.save.mock.calls[1][1]).not.toHaveProperty("pricing_override");
  });

  it("says so when the file has no accepted quotation at all", async () => {
    await refuse([], { number: null });
    const { save, user } = await edit([line()]);
    await user.click(save);
    expect(await screen.findByText("This operations file has no accepted quotation")).toBeInTheDocument();
  });
});

/**
 * What we pay for the client is billed at what it cost us, the supplier's VAT
 * included (QUO-05), and it is the charge that says so, never a box to tick.
 */
describe("Edit Invoice Draft: a charge paid for the client", () => {
  const handling = (over = {}) => line({ label: "Handling", qty: "2.0000", unit_price: "1250000.00", is_disbursement: true, supplier_vat_amount: "481250.00", tax_code_id: null, ...over });
  const sent = () => h.save.mock.calls[0][1].lines;

  it("shows the supplier's VAT and the amount billed, and sends both back", async () => {
    const { save, user } = await edit([handling()]);
    expect(screen.getByText("Disbursement")).toBeInTheDocument();
    expect(screen.queryByRole("checkbox")).toBeNull();
    const row = screen.getByRole("combobox", { name: "Supplier VAT on Handling" }).closest("div")!;
    expect(row).toHaveTextContent(/481[,\s]250/);
    expect(row).toHaveTextContent(/2[,\s]981[,\s]250/);
    await user.click(save);
    await waitFor(() => expect(h.save).toHaveBeenCalledTimes(1));
    expect(sent()).toEqual([expect.objectContaining({ qty: 2, unit_price: 1250000, is_disbursement: true, supplier_vat_amount: 481250 })]);
    // Never our own VAT on it.
    expect(sent()[0]).not.toHaveProperty("tax_code_id");
  });

  it("moves with the price at the rate it was charged, and goes when there is none", async () => {
    const { save, user } = await edit([handling()]);
    const price = screen.getByLabelText("Unit price, line 1");
    await user.clear(price);
    await user.type(price, "1000000");
    const row = () => screen.getByRole("combobox", { name: "Supplier VAT on Handling" }).closest("div")!;
    expect(row()).toHaveTextContent(/2[,\s]385[,\s]000/);
    choose(screen.getByRole("combobox", { name: "Supplier VAT on Handling" }), "none");
    expect(row()).toHaveTextContent(/2[,\s]000[,\s]000/);
    await user.click(save);
    await waitFor(() => expect(h.save).toHaveBeenCalledTimes(1));
    expect(sent()).toEqual([expect.objectContaining({ unit_price: 1000000, supplier_vat_amount: null })]);
  });

  it("another charge brings its own nature, and nothing of the last one's VAT", async () => {
    const dues = { dictionary_item_id: "e".repeat(8) + "-eeee-4eee-8eee-" + "e".repeat(12), code: "#D096", label_en: "Port Charges", label_fr: "Frais portuaires", direction: "DISBURSEMENT", is_disbursement: true, siblings: [] };
    const { save, user } = await edit([line()], ["view", "edit"], { "/financial-dictionary/search": [dues] });
    await user.click(screen.getByRole("button", { name: "Charge, line 1" }));
    await user.type(screen.getByRole("textbox", { name: "Charge, line 1" }), "port");
    await user.click(await screen.findByRole("option", { name: /Port Charges/ }));
    expect(await screen.findByRole("combobox", { name: "Supplier VAT on Port Charges" })).toBeInTheDocument();
    await user.click(save);
    await waitFor(() => expect(h.save).toHaveBeenCalledTimes(1));
    // Nobody said the supplier charged VAT, so none is billed.
    expect(sent()).toEqual([expect.objectContaining({ dictionary_item_id: dues.dictionary_item_id, is_disbursement: true, supplier_vat_amount: null })]);
    expect(sent()[0]).not.toHaveProperty("tax_code_id");
  });

  it("says when the prices compared include that VAT", async () => {
    await refuse([{ line_no: 1, label: "Handling", code: "PRICE_MISMATCH", quoted: 1490625, billed: 1250000, vat_included: true }]);
    const { save, user } = await edit([handling({ supplier_vat_amount: null })]);
    await user.click(save);
    expect(await screen.findByText(/Handling: quoted at 1,490,625 XAF, billed at 1,250,000 XAF, supplier VAT included/)).toBeInTheDocument();
  });

  it("names a charge no client is ever billed, and what to do", async () => {
    const { ApiError } = await import("@/lib/api-client");
    h.save.mockRejectedValueOnce(new ApiError("CHARGE_NEVER_BILLED", "refused", 422, { lines: [{ line_no: 1, label: "Staff Transport Fees" }] } as never));
    const { save, user } = await edit([line()]);
    await user.click(save);
    expect(await screen.findByText("Not billed to clients: Staff Transport Fees. Remove it, then save again.")).toBeInTheDocument();
  });
});
