/**
 * INVENTORY: the row opens the item and carries no button; its states and its
 * movements are on its page, for whoever the server lets change it.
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

import { InventoryPage } from "./inventory";
import { Inventory360Page } from "./inventory-360";

const ITEM = { inventory_item_id: "i-1", sku: "PA-1", description: "Pallet A", qty_on_hand: "12.0000", uom: "pallet", state: "AVAILABLE", zone: "A", aisle: "3", location_id: "l-1" };
const SCREENS = { "/wms/inventory": <InventoryPage />, "/wms/inventory/:itemId": <Inventory360Page /> };
const asked: string[] = [];
const answers = (item: object = {}) => ({
  "/inventory": (path: string) => {
    asked.push(path);
    return pageOf([ITEM], { all: 9, available: 6, qa_hold: 1, allocated: 1, dispatched: 0, damaged: 1 });
  },
  "/inventory/i-1": { ...ITEM, ...item },
  "/inventory/i-1/movements": [],
});
const page = (state: string, actions: string[]) => showAs({ actions: { "MOD-35": actions } }, "/wms/inventory/i-1", answers({ state }), SCREENS);
const heading = () => screen.findByRole("heading", { level: 1, name: "PA-1 · Pallet A" });
const press = (name: string) => userEvent.setup({ delay: null }).click(screen.getByRole("button", { name }));

beforeEach(() => {
  sent.length = 0;
  asked.length = 0;
});

describe("the list", () => {
  it("opens the item from its row, which carries no button", async () => {
    showAs({ actions: { "MOD-35": ["edit"] } }, "/wms/inventory", answers(), SCREENS);
    const { open, buttons } = await rowOffers("PA-1");
    expect(buttons).toEqual([]);
    await userEvent.click(open);
    expect(await heading()).toBeInTheDocument();
    expect(where()).toBe("/wms/inventory/i-1");
  });

  it("is filtered by its totals, on the server", async () => {
    showAs({ actions: { "MOD-35": [] } }, "/wms/inventory", answers(), SCREENS);
    await rowOffers("PA-1");
    await press("On QA Hold: 1");
    await waitFor(() => expect(asked.at(-1)).toContain("state=QA_HOLD"));
  });
});

describe("the page: every state it can become, for whoever may edit it", () => {
  it.each([
    ["AVAILABLE", "Allocate the Stock", ["Put on QA Hold", "Mark as Damaged"]],
    ["QA_HOLD", "Release to Stock", ["Mark as Damaged"]],
    ["ALLOCATED", "Mark as Dispatched", ["Release to Stock"]],
    ["DAMAGED", "Release to Stock", []],
    ["DISPATCHED", null, []],
  ])("%s", async (state, main, dots) => {
    page(state, ["edit"]);
    await heading();
    for (const name of ["Allocate the Stock", "Release to Stock", "Mark as Dispatched"])
      expect(screen.queryAllByRole("button", { name }).length).toBe(name === main ? 1 : 0);
    expect(await menuOf("Stock item actions")).toEqual(dots);
  });

  it("offers a reader nothing the server would refuse", async () => {
    page("AVAILABLE", ["create"]);
    await heading();
    expect(screen.queryByRole("button", { name: "Allocate the Stock" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Record the Movement" })).toBeNull();
    expect(await menuOf("Stock item actions")).toEqual([]);
  });

  it("asks before it changes the state", async () => {
    page("AVAILABLE", ["edit"]);
    await heading();
    await press("Stock item actions");
    await userEvent.click(await screen.findByRole("menuitem", { name: "Put on QA Hold" }));
    const ask = within(await screen.findByRole("dialog", { name: "Put this stock on QA hold?" }));
    expect(sent).toEqual([]);
    await userEvent.click(ask.getByRole("button", { name: "Put on QA Hold" }));
    await waitFor(() => expect(sent).toEqual([{ method: "POST", path: "/inventory/i-1/state", body: { state: "QA_HOLD" } }]));
  });

  it("an issue takes away what was typed, whatever its sign", async () => {
    page("AVAILABLE", ["edit"]);
    await heading();
    await userEvent.click(screen.getByRole("combobox", { name: "Movement" }));
    await userEvent.click(await screen.findByRole("option", { name: "Issue (−)" }));
    await userEvent.type(screen.getByLabelText("Quantity"), "5");
    await press("Record the Movement");
    await waitFor(() => expect(sent).toMatchObject([{ path: "/inventory/i-1/move", body: { movement_kind: "ADJUST", qty: -5 } }]));
  });
});
