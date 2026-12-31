/**
 * A purchase order comes from an approved purchase request or says why it has
 * none, and it is received in one or several deliveries, before or after it is
 * paid (BIL-13).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { apiClientMock, authContextMock, renderScreen } from "@/test/screen-harness";
import { choose, pickRow } from "@/test/choose";

vi.mock("@/lib/api-client", async () => apiClientMock());
vi.mock("@/app/auth/auth-context", async () => authContextMock());
const h = vi.hoisted(() => {
  const ok = () => vi.fn((..._a: unknown[]) => Promise.resolve({}));
  return { create: ok(), receive: ok(), move: ok(), request: ok() };
});
vi.mock("@/lib/procurement-api", async (original) => ({
  ...(await original<object>()),
  createPurchaseOrder: h.create,
  createGrn: h.receive,
  transitionPO: h.move,
  transitionPR: h.request,
}));

import { ApiError } from "@/lib/api-client";
import { GoodsReceivedPage } from "./goods-received";
import { PurchaseOrder360Page } from "./purchase-order-360";
import { PurchaseOrdersPage } from "./purchase-orders";
import { PurchaseRequestsPage } from "./purchase-requests";

const STRAPS = "11111111-1111-4111-8111-111111111111";
const TARPS = "22222222-2222-4222-8222-222222222222";
const REQUEST = {
  pr_id: "pr-1", ref: "PR-2026-0004", department: "Transport", justification: "Straps for the new trucks", asked_on: "2026-12-20", asked_by: null, order_state: "PART",
  lines: [
    { dictionary_item_id: STRAPS, label: "Lashing Straps", qty: 10, unit_price: 5000, ordered: 4, to_order: 6 },
    { dictionary_item_id: TARPS, label: "Tarpaulins", qty: 2, unit_price: 40000, ordered: 2, to_order: 0 },
  ],
};
const item = (over = {}) => ({ dictionary_item_id: STRAPS, label: "Lashing Straps", ordered: 10, received: 4, to_come: 6, ...over });
const order = (over = {}) => ({ po_id: "po-1", ref: "PO-1", status: "APPROVED_LOCKED", total_ttc: 100, currency: "XAF", entity_id: "ent-1", receipt: { state: "NONE", items: [item({ received: 0, to_come: 10 })] }, ...over });
const PARTLY = order({ receipt: { state: "PART", items: [item(), item({ dictionary_item_id: TARPS, label: "Tarpaulins", ordered: 2, received: 2, to_come: 0 })] } });

/** The register, and one of its orders read on its own: the receipt reads the one that is chosen. */
const register = (rows: () => { po_id?: string }[]) => (path: string) => {
  const one = path.match(/^\/purchase-orders\/([^/?]+)$/)?.[1];
  return one ? rows().find((o) => o.po_id === one) : rows();
};

/** What an open order still allows (purchase_order.rules movesOf). */
const OPEN_ORDER = { allowed_transitions: ["CLOSED"], allowed_unlock: [] };
/** One order on its own page. */
const page = (po: { po_id: string }) =>
  renderScreen(<PurchaseOrder360Page />, {
    path: `/procurement/purchase-orders/${po.po_id}`,
    pattern: "/procurement/purchase-orders/:poId",
    routes: { [`/purchase-orders/${po.po_id}`]: po, "/entities": [{ entity_id: "ent-1", code: "E1" }] },
  });
const more = async (user: ReturnType<typeof userEvent.setup>, name: string) => {
  await user.click(await screen.findByRole("button", { name: "Purchase order actions" }));
  await user.click(await screen.findByRole("menuitem", { name }));
};

const orders = (rows: { po_id?: string }[]) =>
  renderScreen(<PurchaseOrdersPage />, {
    path: "/procurement/purchase-orders",
    routes: { "/purchase-orders/requests/pr-1": REQUEST, "/purchase-orders/requests": [REQUEST], "/purchase-orders": register(() => rows), "/entities": [{ entity_id: "ent-1", code: "E1" }] },
  });

beforeEach(() => vi.clearAllMocks());

describe("what a purchase order comes from", () => {
  it("is not saved until it names its request or says why it has none", async () => {
    const user = userEvent.setup();
    orders([]);
    await user.click((await screen.findAllByRole("button", { name: /New (PO|Order)/ }))[0]);
    const box = await screen.findByRole("dialog", { name: "New Purchase Order" });
    await user.click(within(box).getByRole("button", { name: "Create Order" }));
    expect(await within(box).findByText("Choose the request, or say this order has none.")).toBeInTheDocument();
    await user.click(within(box).getByRole("button", { name: "This order has no purchase request" }));
    expect(await within(box).findByText("Say why there is no request.")).toBeInTheDocument();
    expect(h.create).not.toHaveBeenCalled();

    await choose(within(box).getByRole("combobox", { name: /Why There Is No Request/ }), "OTHER");
    await user.type(within(box).getByRole("textbox", { name: /The Reason/ }), "Bought at the counter");
    await user.click(within(box).getByRole("button", { name: "Create Order" }));
    await waitFor(() => expect(h.create).toHaveBeenCalled());
    expect(h.create.mock.calls[0][0]).toMatchObject({ pr_id: null, no_request_reason: "OTHER", no_request_note: "Bought at the counter" });
  });

  it("is made from an approved request, with what is still to order on it", async () => {
    const user = userEvent.setup();
    renderScreen(<PurchaseRequestsPage />, {
      path: "/procurement/purchase-requests",
      routes: {
        "/purchase-orders/requests/pr-1": REQUEST,
        "/purchase-requests": [{ pr_id: "pr-1", ref: "PR-2026-0004", status: "APPROVED", order_state: "PART", orders: [{ po_id: "po-9", ref: "PO-9", status: "ISSUED_LOCKED" }] }],
      },
    });
    expect((await screen.findAllByText("Partly Ordered")).length).toBeGreaterThan(0);
    expect(screen.getAllByRole("link", { name: "PO-9" })[0]).toHaveAttribute("href", "/procurement/purchase-orders/po-9");
    await user.click(screen.getAllByRole("button", { name: "Make Order" })[0]);
    const box = await screen.findByRole("dialog", { name: "New Purchase Order" });
    await within(box).findByText(/PR-2026-0004/);
    await user.click(within(box).getByRole("button", { name: "Create Order" }));
    await waitFor(() => expect(h.create).toHaveBeenCalled());
    // The tarpaulins are all ordered already, and four of the ten straps.
    expect(h.create.mock.calls[0][0]).toMatchObject({
      pr_id: "pr-1",
      no_request_reason: null,
      items: [{ dictionary_item_id: STRAPS, label: "Lashing Straps", qty: 6, unit_price: 5000 }],
    });
  });

  it("ends a request nobody will order the rest of", async () => {
    renderScreen(<PurchaseRequestsPage />, {
      path: "/procurement/purchase-requests",
      routes: { "/purchase-requests": [{ pr_id: "pr-1", ref: "PR-1", status: "APPROVED", order_state: "PART", orders: [] }] },
    });
    await userEvent.setup().click((await screen.findAllByRole("button", { name: "Nothing More to Order" }))[0]);
    await waitFor(() => expect(h.request).toHaveBeenCalledWith("pr-1", "ORDERED"));
  });

  it("is said on the list: the request's number, or the reason", async () => {
    orders([order({ request_ref: "PR-2026-0004" }), order({ po_id: "po-2", ref: "PO-2", no_request_reason: "URGENT" })]);
    expect((await screen.findAllByText("PR-2026-0004")).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/^No request: /).length).toBeGreaterThan(0);
  });
});

describe("an order received in part", () => {
  it("says so beside where it stands, and still offers to receive the rest", async () => {
    page({ ...PARTLY, ...OPEN_ORDER });
    expect(await screen.findByText("Partly Received")).toBeInTheDocument();
    expect(screen.getByText("Approved")).toBeInTheDocument();
    // What is here cannot be ordered again: it is closed, not opened.
    expect(screen.queryByRole("button", { name: "Request Unlock" })).toBeNull();
    expect(screen.getByRole("button", { name: "Receive Goods" })).toBeInTheDocument();
  });

  it("is said on the list too, and one paid before anything came is still awaited", async () => {
    orders([PARTLY, order({ po_id: "po-2", ref: "PO-2", status: "PAID" })]);
    expect((await screen.findAllByText("Partly Received")).length).toBeGreaterThan(0);
    expect(screen.getAllByText("Not Received Yet").length).toBeGreaterThan(0);
  });

  it("starts the next delivery at what is still to come, and stops above it", async () => {
    const user = userEvent.setup();
    page({ ...PARTLY, ...OPEN_ORDER });
    await user.click(await screen.findByRole("button", { name: "Receive Goods" }));
    const box = await screen.findByRole("dialog", { name: "Record Goods Received" });
    expect(await within(box).findByText("4 of 10 already here, 6 still to come")).toBeInTheDocument();
    expect(within(box).queryByText("Tarpaulins")).toBeNull();
    const received = within(box).getByRole("spinbutton", { name: /Received Now/ });
    expect(received).toHaveValue(6);
    await user.clear(received);
    await user.type(received, "7");
    expect(await within(box).findByText("At most 6")).toBeInTheDocument();
    expect(within(box).getByRole("button", { name: "Record Receipt" })).toBeDisabled();
    await user.clear(received);
    await user.type(received, "2");
    await user.click(within(box).getByRole("button", { name: "Record Receipt" }));
    await waitFor(() => expect(h.receive).toHaveBeenCalled());
    expect(h.receive.mock.calls[0][0]).toMatchObject({ po_id: "po-1", entity_id: "ent-1", lines: [{ dictionary_item_id: STRAPS, received: 2 }] });
  });

  it("is closed with what arrived, and only with a reason", async () => {
    const user = userEvent.setup();
    page({ ...PARTLY, ...OPEN_ORDER });
    await more(user, "Close Order");
    const box = await screen.findByRole("dialog", { name: "Close PO-1 with What Arrived?" });
    const close = within(box).getByRole("button", { name: "Close Order" });
    expect(close).toBeDisabled();
    await user.type(within(box).getByRole("textbox"), "The supplier stopped making them");
    await user.click(close);
    await waitFor(() => expect(h.move).toHaveBeenCalledWith("po-1", "CLOSED", { reason: "The supplier stopped making them" }));
  });

  it("keeps the reason when the server refuses it, and says why beside it", async () => {
    const user = userEvent.setup();
    h.move.mockRejectedValueOnce(new ApiError("INVALID_TRANSITION", "Somebody closed it already.", 422));
    page({ ...PARTLY, ...OPEN_ORDER });
    await more(user, "Close Order");
    const box = await screen.findByRole("dialog", { name: "Close PO-1 with What Arrived?" });
    await user.type(within(box).getByRole("textbox"), "The supplier stopped");
    await user.click(within(box).getByRole("button", { name: "Close Order" }));
    expect(await within(box).findByText("Somebody closed it already.")).toBeInTheDocument();
    expect(within(box).getByRole("textbox")).toHaveValue("The supplier stopped");
  });

  it("says a closing reason is too long before it is sent", async () => {
    const user = userEvent.setup();
    page({ ...PARTLY, ...OPEN_ORDER });
    await more(user, "Close Order");
    const box = await screen.findByRole("dialog", { name: "Close PO-1 with What Arrived?" });
    await user.click(within(box).getByRole("textbox"));
    await user.paste("a".repeat(501));
    expect(await within(box).findByText("At most 500 characters.")).toBeInTheDocument();
    expect(within(box).getByRole("button", { name: "Close Order" })).toBeDisabled();
    expect(h.move).not.toHaveBeenCalled();
  });

  it("offers neither on an order everything came on", async () => {
    // It closes by itself, once it is paid.
    page(order({ status: "RECEIVED", receipt: { state: "ALL", items: [item({ received: 10, to_come: 0 })] }, ...OPEN_ORDER }));
    await screen.findByRole("heading", { level: 1, name: "PO-1" });
    expect(screen.queryByRole("button", { name: "Receive Goods" })).toBeNull();
    await userEvent.setup().click(screen.getByRole("button", { name: "Purchase order actions" }));
    expect((await screen.findAllByRole("menuitem")).map((m) => m.textContent)).toEqual(["Print"]);
  });
});

describe("Goods Received", () => {
  it("shows what the last delivery left to come, not what was read before it", async () => {
    const user = userEvent.setup();
    let rows = [order()];
    renderScreen(<GoodsReceivedPage />, {
      path: "/procurement/goods-received",
      routes: { "/goods-received": [], "/purchase-orders": register(() => rows), "/entities": [] },
    });
    const record = async () => {
      await user.click((await screen.findAllByRole("button", { name: "New GRN" }))[0]);
      const box = await screen.findByRole("dialog", { name: "Record Goods Received" });
      await pickRow(within(box).getByRole("button", { name: "Purchase Order" }), /PO-1/);
      return box;
    };
    let box = await record();
    expect(await within(box).findByRole("spinbutton", { name: /Received Now/ })).toHaveValue(10);
    rows = [PARTLY];
    await user.click(within(box).getByRole("button", { name: "Record Receipt" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    box = await record();
    await waitFor(() => expect(within(box).getByRole("spinbutton", { name: /Received Now/ })).toHaveValue(6));
  });

  it("lists only the orders with something still to come", async () => {
    const user = userEvent.setup();
    renderScreen(<GoodsReceivedPage />, {
      path: "/procurement/goods-received",
      routes: { "/goods-received": [], "/purchase-orders": [PARTLY, order({ po_id: "po-2", ref: "PO-2", status: "PAID", receipt: { state: "ALL", items: [] } })], "/entities": [] },
    });
    await user.click((await screen.findAllByRole("button", { name: "New GRN" }))[0]);
    const box = await screen.findByRole("dialog", { name: "Record Goods Received" });
    await user.click(within(box).getByRole("button", { name: "Purchase Order" }));
    expect(await screen.findByRole("option", { name: /PO-1.*Partly Received/ })).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: /PO-2/ })).toBeNull();
  });
});
