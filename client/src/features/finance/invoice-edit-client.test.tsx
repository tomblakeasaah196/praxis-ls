/**
 * Edit Invoice Draft: a draft's client can be swapped, never removed.
 *
 * The field used to offer "No client" on every draft, and choosing it saved
 * nothing: the old client stayed. The decision is that an invoice billed to
 * someone does not go back to billing nobody, so only a draft that has no client
 * yet can be left without one again.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { apiClientMock, renderScreen } from "@/test/screen-harness";
import { pickRow } from "@/test/choose";

const CLIENT_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const CLIENT_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const h = vi.hoisted(() => ({ invoice: {} as Record<string, unknown>, save: vi.fn() }));

vi.mock("@/lib/finance-api", async (original) => ({
  ...(await original<object>()),
  getInvoice: async () => h.invoice,
  updateInvoiceDraft: h.save,
}));
vi.mock("@/lib/api-client", async () => apiClientMock());

import { InvoiceEditForm } from "./invoice-forms";

const LINE = { invoice_line_id: "l-1", label: "Haulage", qty: "1.0000", unit_price: "1000.00", dictionary_item_id: "d-1" };

async function open(draft: Record<string, unknown>) {
  h.invoice = { invoice_id: "inv-1", status: "DRAFT", lines: [LINE], ...draft };
  renderScreen(<InvoiceEditForm invoiceId="inv-1" onClose={() => {}} onSaved={() => {}} />, {
    // The invoice's own client is not in the first page: the 51st of a long list.
    routes: { "/clients": [{ client_id: CLIENT_B, name: "Example Freight" }] },
  });
  return screen.findByRole("button", { name: "Client" });
}
const saved = async () => {
  await userEvent.setup().click(screen.getByRole("button", { name: "Save Changes" }));
  await waitFor(() => expect(h.save).toHaveBeenCalledTimes(1));
  return h.save.mock.calls[0];
};

describe("Edit Invoice Draft: the client", () => {
  beforeEach(() => h.save.mockReset().mockResolvedValue({}));

  it("names the client of the draft whatever the list holds, and saves another in their place", async () => {
    const client = await open({ client_id: CLIENT_A, client_name: "Specimen Shipping" });
    expect(client).toHaveTextContent("Specimen Shipping");
    await pickRow(client, "Example Freight");
    expect(screen.getByRole("button", { name: "Client" })).toHaveTextContent("Example Freight");
    expect(await saved()).toEqual(["inv-1", expect.objectContaining({ client_id: CLIENT_B })]);
  });

  it("offers no way to remove the client of a draft that has one", async () => {
    await open({ client_id: CLIENT_A, client_name: "Specimen Shipping" });
    expect(screen.queryByRole("button", { name: "Clear Client" })).toBeNull();
  });

  it("still lets a draft without a client stay without one", async () => {
    await pickRow(await open({ client_id: null, client_name: null }), "Example Freight");
    await userEvent.setup().click(screen.getByRole("button", { name: "Clear Client" }));
    expect(screen.getByRole("button", { name: "Client" })).not.toHaveTextContent("Example Freight");
    expect((await saved())[1].client_id ?? null).toBeNull();
  });
});
