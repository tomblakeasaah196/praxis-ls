/**
 * OUTBOUND: the row opens the order and carries no button; picking, packing,
 * dispatching and cancelling are on its page, for the same people as before.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { authContextMock, pageOf } from "@/test/screen-harness";
// Before the helpers that load the app: the mocks below are built from it.
import { recordingClientMock, sent } from "@/test/recording-client";
import { menuOf, showAs, where } from "@/test/record-page";
import { rowOffers } from "@/test/register-row";

vi.mock("@/lib/api-client", async () => recordingClientMock());
vi.mock("@/app/auth/auth-context", async () => authContextMock());

import { OutboundPage } from "./outbound";
import { Outbound360Page } from "./outbound-360";

const ID = "0a1b2c3d-0000-4000-8000-000000000001";
const ORDER = { outbound_order_id: ID, status: "CREATED", client_name: "Demo Client", dossier_ref: "SEA-26-001", dossier_id: "d-1", line_count: 1, created_at: "2026-12-30T08:00:00Z" };
const LINE = { outbound_line_id: "l-1", outbound_order_id: ID, item_name: "Pallet A", item_sku: "PA-1", qty: "4", picked: false, packed: false };
const SCREENS = { "/wms/outbound": <OutboundPage />, "/wms/outbound/:orderId": <Outbound360Page /> };
const answers = (order: object = {}, line: object = {}) => ({
  "/outbound": pageOf([ORDER], { all: 1, created: 1, picking: 0, packed: 0, dispatched: 0, cancelled: 0 }),
  [`/outbound/${ID}`]: { ...ORDER, ...order },
  [`/outbound/${ID}/lines`]: [{ ...LINE, ...line }],
});
const page = (status: string, actions: string[], line = {}) => showAs({ actions: { "MOD-36": actions } }, `/wms/outbound/${ID}`, answers({ status }, line), SCREENS);
const heading = () => screen.findByRole("heading", { level: 1, name: "Outbound Order #0a1b2c3d" });
const button = (name: string) => screen.queryByRole("button", { name });
const press = (name: string) => userEvent.setup({ delay: null }).click(screen.getByRole("button", { name }));

beforeEach(() => {
  sent.length = 0;
});

describe("the list", () => {
  it("opens the order from its row, which carries no button", async () => {
    showAs({ actions: { "MOD-36": ["edit", "approve"] } }, "/wms/outbound", answers(), SCREENS);
    const { row, open, buttons } = await rowOffers("#0a1b2c3d");
    expect(buttons).toEqual([]);
    expect(row).toHaveTextContent("Demo Client");
    await userEvent.click(open);
    expect(await heading()).toBeInTheDocument();
  });

  it("New Order opens the new order", async () => {
    showAs({ actions: { "MOD-36": ["create"] } }, "/wms/outbound", { ...answers(), "/outbound": (path: string) => (path === "/outbound" ? ORDER : pageOf([])) }, SCREENS);
    await userEvent.click(await screen.findByRole("button", { name: "New Order" }));
    await waitFor(() => expect(where()).toBe(`/wms/outbound/${ID}`));
    expect(sent).toEqual([{ method: "POST", path: "/outbound", body: {} }]);
  });
});

describe("the page: who is offered what", () => {
  it.each([
    ["CREATED", [], null, []],
    ["CREATED", ["edit"], "Start Picking", []],
    ["PICKING", ["edit"], "Mark as Packed", []],
    // Dispatching and cancelling are `approve` on the server.
    ["PACKED", ["edit"], null, []],
    ["PACKED", ["approve"], "Dispatch the Order", ["Cancel the Order"]],
    ["CREATED", ["edit", "approve"], "Start Picking", ["Cancel the Order"]],
    ["DISPATCHED", ["edit", "approve"], null, []],
    ["CANCELLED", ["edit", "approve"], null, []],
  ])("%s, holding %j", async (status, held, main, dots) => {
    page(status, held);
    await heading();
    for (const name of ["Start Picking", "Mark as Packed", "Dispatch the Order"]) expect(Boolean(button(name))).toBe(name === main);
    expect(await menuOf("Outbound order actions")).toEqual(dots);
  });

  it("asks before the goods leave", async () => {
    page("PACKED", ["approve"]);
    await heading();
    await press("Dispatch the Order");
    expect(sent).toEqual([]);
    await userEvent.click(within(await screen.findByRole("dialog", { name: "Dispatch this order?" })).getByRole("button", { name: "Dispatch the Order" }));
    await waitFor(() => expect(sent).toEqual([{ method: "POST", path: `/outbound/${ID}/status`, body: { status: "DISPATCHED" } }]));
  });

  it("picks a line; it is packed only once picked", async () => {
    page("PICKING", ["edit"]);
    await heading();
    expect(await screen.findByRole("button", { name: "Packed: Pallet A" })).toBeDisabled();
    await press("Picked: Pallet A");
    await waitFor(() => expect(sent).toEqual([{ method: "PATCH", path: `/outbound/${ID}/lines/l-1`, body: { picked: true } }]));
  });

  it("shows a reader which lines are picked, and offers nothing", async () => {
    page("PICKING", [], { picked: true });
    await heading();
    expect((await screen.findAllByText("Picked")).length).toBeGreaterThan(1);
    expect(button("Picked: Pallet A")).toBeNull();
    expect(button("Add Line")).toBeNull();
  });

  it("takes lines until it is packed", async () => {
    page("PACKED", ["edit"]);
    await heading();
    expect(button("Add Line")).toBeNull();
  });
});
