/**
 * Edit Invoice Draft: a draft's client can be swapped, never removed.
 *
 * The picker used to offer "No client" on every draft, and choosing it saved
 * nothing: the old client stayed. The decision is that an invoice billed to
 * someone does not go back to billing nobody, so the option is offered only to
 * a draft that has no client yet.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen } from "@testing-library/react";

const CLIENT_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const CLIENT_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
let invoice: Record<string, unknown> = {};

vi.mock("@/lib/finance-api", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    loadClients: async () => [
      { id: CLIENT_A, label: "Specimen Shipping" },
      { id: CLIENT_B, label: "Example Freight" },
    ],
    loadDictionaryItems: async () => [],
    getInvoice: async () => invoice,
    updateInvoiceDraft: vi.fn(),
  };
});

vi.mock("@/lib/api-client", async () => {
  const { apiClientMock } = await import("@/test/screen-harness");
  return apiClientMock();
});

async function renderEdit() {
  const { InvoiceEditForm } = await import("./invoice-forms");
  const { renderScreen } = await import("@/test/screen-harness");
  renderScreen(
    <InvoiceEditForm invoiceId="inv-1" onClose={() => {}} onSaved={() => {}} />,
  );
  const select = (await screen.findByRole("combobox", {
    name: /^client$/i,
  })) as HTMLSelectElement;
  await screen.findByRole("option", { name: "Example Freight" });
  return select;
}

const optionNames = (select: HTMLSelectElement) =>
  Array.from(select.options).map((o) => o.textContent);

describe("Edit Invoice Draft: the client", () => {
  beforeEach(() => vi.clearAllMocks());

  it("offers no way to remove the client of a draft that has one", async () => {
    invoice = { invoice_id: "inv-1", status: "DRAFT", client_id: CLIENT_A, lines: [] };
    const select = await renderEdit();
    expect(optionNames(select)).not.toContain("No client");
    expect(optionNames(select)).toContain("Example Freight");
  });

  it("still lets a draft without a client stay without one", async () => {
    invoice = { invoice_id: "inv-1", status: "DRAFT", client_id: null, lines: [] };
    const select = await renderEdit();
    expect(optionNames(select)).toContain("No client");
  });
});
