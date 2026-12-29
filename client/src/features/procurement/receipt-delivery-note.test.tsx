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

import { GoodsReceivedPage } from "./goods-received";

const SIGNED = { delivery_note_id: "dn-1", ref: "DN-2026-0007", status: "DELIVERED", received_at: "2026-12-28T10:00:00Z", proof: "SIGNED", accepted: true };
const UNSIGNED = { ...SIGNED, delivery_note_id: "dn-2", ref: "DN-2026-0008", proof: "NONE", accepted: false };
const receipt = (over = {}) => ({ grn_id: "grn-1", ref: "GRN-1", po_id: "po-1", wms_inbound_id: null, delivery_note: null, ...over });
const open = (rows: object[], notes: object[] = [SIGNED, UNSIGNED]) =>
  renderScreen(<GoodsReceivedPage />, {
    path: "/procurement/goods-received",
    routes: { "/goods-received/delivery-notes": notes, "/goods-received": rows, "/purchase-orders": [{ po_id: "po-1", ref: "PO-1" }], "/entities": [] },
  });

describe("the delivery note of a goods receipt", () => {
  it("opens the note it points to, and offers no warehouse for goods that never came to us", async () => {
    open([receipt({ delivery_note: SIGNED })]);
    expect((await screen.findAllByRole("link", { name: "DN-2026-0007" }))[0]).toHaveAttribute("href", "/operations/delivery-notes/dn-1");
    expect(screen.getAllByText("Delivered to the Client").length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: "Send to warehouse" })).toBeNull();
  });

  it("gives it afterwards: a note the client has not signed is shown and cannot be chosen", async () => {
    const user = userEvent.setup();
    open([receipt()]);
    await user.click((await screen.findAllByRole("button", { name: "Add Delivery Note" }))[0]);
    const box = await screen.findByRole("dialog", { name: "Delivery Note of This Receipt" });
    await user.click(await within(box).findByRole("combobox"));
    expect(await screen.findByRole("option", { name: /DN-2026-0008, Delivered, Not Signed/ })).toHaveAttribute("aria-disabled", "true");
    await user.click(screen.getByRole("option", { name: /DN-2026-0007/ }));
    await user.click(within(box).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(link).toHaveBeenCalledWith("grn-1", "dn-1"));
  });

  it("says why there is nothing to choose", async () => {
    open([receipt()], []);
    await userEvent.setup().click((await screen.findAllByRole("button", { name: "Add Delivery Note" }))[0]);
    expect(await screen.findByText("No delivery note yet")).toBeInTheDocument();
  });

  it("says when the note was opened again since", async () => {
    open([receipt({ delivery_note: { ...SIGNED, status: "DRAFT", proof: null, accepted: false } })]);
    expect((await screen.findAllByText("Not Signed")).length).toBeGreaterThan(0);
  });
});
