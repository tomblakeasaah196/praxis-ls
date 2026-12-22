/**
 * An invoice is checked against the quotation its client accepted.
 *
 * The form used to end in a red sentence with no way on, and it left out,
 * silently, a line Sales had typed without a charge. It now says which lines
 * differ, takes a reason from someone who approves invoices, and asks for the
 * charge a line is missing.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ShellContext } from "@/app/layout/shell-context";
import { EMPTY_SHELL_PREFS } from "@/lib/preferences";
import type { NavAccess } from "@/lib/nav-access";

const CHARGE = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const VAT = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const APPROVER = ["view", "edit", "approve"];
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

async function edit(lines: Record<string, unknown>[], actions = ["view", "edit"]) {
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
  );
  const save = await screen.findByRole("button", { name: "Save Changes" });
  return { onSaved, save, user: userEvent.setup() };
}

async function refuse(violations: Record<string, unknown>[], number: string | null = "QT-0042") {
  const { ApiError } = await import("@/lib/api-client");
  h.save.mockRejectedValueOnce(
    new ApiError(number ? "NOT_PRICED_BY_QUOTATION" : "NO_ACCEPTED_QUOTATION", "refused", 422, { doc_number: number, violations } as never),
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
    const said = await screen.findByRole("status");
    expect(said).toHaveTextContent("This invoice differs from quotation QT-0042, which the client accepted");
    expect(within(said).getAllByRole("listitem").map((li) => li.textContent)).toEqual([
      "File Opening: quoted at 50,000 XAF, billed at 65,000 XAF",
      "Storage: not on the quotation",
    ]);
  });

  it("sends someone who may not approve to an approver", async () => {
    await refuse(violations);
    const { save, user } = await edit([line()]);
    await user.click(save);
    expect(await screen.findByText(/ask someone who approves invoices/)).toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: /Reason for the Difference/ })).toBeNull();
  });

  it("takes a reason from an approver, and saves with it", async () => {
    await refuse(violations);
    const { save, user, onSaved } = await edit([line()], APPROVER);
    await user.click(save);
    await user.type(await screen.findByRole("textbox", { name: /Reason for the Difference/ }), "Agreed with the client by phone");
    await user.click(save);
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(h.save.mock.calls[0][1]).not.toHaveProperty("pricing_override");
    expect(h.save.mock.calls[1][1].pricing_override).toEqual({ reason: "Agreed with the client by phone" });
  });

  it("does not send a reason too short to mean anything", async () => {
    await refuse(violations);
    const { save, user } = await edit([line()], APPROVER);
    await user.click(save);
    await user.type(await screen.findByRole("textbox", { name: /Reason for the Difference/ }), "ok");
    await refuse(violations);
    await user.click(save);
    await waitFor(() => expect(h.save).toHaveBeenCalledTimes(2));
    expect(h.save.mock.calls[1][1]).not.toHaveProperty("pricing_override");
  });

  it("says so when the file has no accepted quotation at all", async () => {
    await refuse([], null);
    const { save, user } = await edit([line()]);
    await user.click(save);
    expect(await screen.findByText("This operations file has no accepted quotation")).toBeInTheDocument();
  });
});
