/**
 * Goods delivered straight to a client: the receipt points to the delivery note
 * they signed and opens it, and a note nobody signed cannot be chosen (BIL-10).
 */
import { describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { apiClientMock, authContextMock, renderScreen } from "@/test/screen-harness";

vi.mock("@/lib/api-client", async () => apiClientMock());
vi.mock("@/app/auth/auth-context", async () => authContextMock());
const link = vi.hoisted(() => vi.fn((..._a: unknown[]) => Promise.resolve({})));
vi.mock("@/lib/procurement-api", async (original) => ({ ...(await original<object>()), linkReceiptDeliveryNote: link }));

import { GoodsReceipt360Page } from "./goods-receipt-360";

const SIGNED = { delivery_note_id: "dn-1", ref: "DN-2026-0007", status: "DELIVERED", received_at: "2026-12-28T10:00:00Z", proof: "SIGNED", accepted: true };
const UNSIGNED = { ...SIGNED, delivery_note_id: "dn-2", ref: "DN-2026-0008", proof: "NONE", accepted: false };
const receipt = (over = {}) => ({ grn_id: "grn-1", ref: "GRN-1", po_id: "po-1", wms_inbound_id: null, delivery_note: null, lines: [], paper: null, approval: null, ...over });
const open = (grn: object, notes: object[] = [SIGNED, UNSIGNED]) =>
  renderScreen(<GoodsReceipt360Page />, {
    path: "/procurement/goods-received/grn-1",
    pattern: "/procurement/goods-received/:receiptId",
    routes: { "/goods-received/delivery-notes": notes, "/goods-received/grn-1": grn },
  });
const choose = async (name: string) => {
  const user = userEvent.setup();
  await user.click(await screen.findByRole("button", { name: "Goods receipt actions" }));
  await user.click(await screen.findByRole("menuitem", { name }));
};

describe("the delivery note of a goods receipt", () => {
  it("opens the note it points to, and offers no warehouse for goods that never came to us", async () => {
    open(receipt({ delivery_note: SIGNED }));
    expect(await screen.findByRole("link", { name: /DN-2026-0007/ })).toHaveAttribute("href", "/operations/delivery-notes/dn-1");
    expect(screen.getByText("Delivered to the Client")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Send to the Warehouse" })).toBeNull();
  });

  it("gives it afterwards: a note the client has not signed is shown and cannot be chosen", async () => {
    const user = userEvent.setup();
    open(receipt());
    await choose("Add Delivery Note");
    const box = await screen.findByRole("dialog", { name: "Delivery Note of This Receipt" });
    await user.click(await within(box).findByRole("combobox"));
    expect(await screen.findByRole("option", { name: /DN-2026-0008, Delivered, Not Signed/ })).toHaveAttribute("aria-disabled", "true");
    await user.click(screen.getByRole("option", { name: /DN-2026-0007/ }));
    await user.click(within(box).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(link).toHaveBeenCalledWith("grn-1", "dn-1"));
  });

  it("says why there is nothing to choose", async () => {
    open(receipt(), []);
    await choose("Add Delivery Note");
    expect(await screen.findByText("No delivery note yet")).toBeInTheDocument();
  });

  it("says when the note was opened again since", async () => {
    open(receipt({ delivery_note: { ...SIGNED, status: "DRAFT", proof: null, accepted: false } }));
    expect(await screen.findByText("Not Signed")).toBeInTheDocument();
  });
});
