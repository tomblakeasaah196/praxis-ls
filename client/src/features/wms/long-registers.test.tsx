/**
 * A warehouse with more than fifty of something (owner, 30/12/2026).
 *
 * The count sheet took the first 50 lines of the whole stock and kept those of
 * the place being counted, so a place whose goods came later was counted as
 * empty. An item's history stopped at 50 movements and did not say so.
 */
import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { apiClientMock, authContextMock, many, registerOf, renderScreen } from "@/test/screen-harness";
import { pickRow } from "@/test/choose";
import { ShellContext } from "@/app/layout/shell-context";
import { EMPTY_SHELL_PREFS } from "@/lib/preferences";

vi.mock("@/lib/api-client", async () => apiClientMock());
vi.mock("@/app/auth/auth-context", async () => authContextMock());
const h = vi.hoisted(() => ({ count: vi.fn(), move: vi.fn() }));
vi.mock("@/lib/wms-api", async (original) => ({ ...(await original<object>()), createCycleCount: h.count, moveStock: h.move }));

import { CycleCountsPage } from "./cycle-count";
import { Inventory360 } from "./inventory-360";

const show = (page: React.ReactElement, routes: Record<string, unknown>) =>
  renderScreen(
    <ShellContext.Provider
      value={{
        access: { modules: ["MOD-35", "MOD-38"], groups: [], byGroup: {}, isCeo: true, version: "v" },
        ready: true, resolved: true, prefs: EMPTY_SHELL_PREFS, setPrefs: () => {}, grantNotice: null, dismissGrantNotice: () => {},
      }}
    >
      {page}
    </ShellContext.Provider>,
    { routes },
  );

describe("counting a place", () => {
  it("lists everything that lies there, and submits all of it", async () => {
    h.count.mockReset().mockResolvedValue({});
    const asked: string[] = [];
    show(<CycleCountsPage />, {
      "/cycle-counts": [],
      "/locations": registerOf([{ location_id: "l-1", zone: "A", aisle: "3" }, { location_id: "l-2", zone: "B", aisle: "1" }]),
      "/inventory": registerOf(many(230, (n) => ({ inventory_item_id: `i-${n}`, description: `Pallet ${n}`, qty_on_hand: "4.0000" })), asked),
    });
    fireEvent.click(await screen.findByRole("button", { name: "New Count" }));
    const sheet = within(await screen.findByRole("dialog", { name: "New Count" }));
    expect(sheet.getByText("Pick a location to load its stock.")).toBeInTheDocument();
    await pickRow(sheet.getByRole("button", { name: "Location" }), "A · 3");
    // The last of 230, which come 200 at a time.
    expect((await sheet.findAllByText("Pallet 230")).length).toBeGreaterThan(0);
    expect(asked).toEqual(["/inventory?location_id=l-1&limit=200&offset=0", "/inventory?location_id=l-1&limit=200&offset=200"]);
    const counted = sheet.getAllByRole("spinbutton");
    fireEvent.change(counted[0], { target: { value: "3" } });
    expect(sheet.getByText("1 line off")).toBeInTheDocument();
    fireEvent.click(sheet.getByRole("button", { name: "Submit the Count" }));
    await waitFor(() => expect(h.count).toHaveBeenCalledTimes(1));
    const sent = h.count.mock.calls[0][0];
    expect(sent.location_id).toBe("l-1");
    expect(sent.discrepancy).toHaveLength(230);
    expect(sent.discrepancy[0]).toEqual({ inventory_item_id: "i-001", expected: 4, counted: 3 });
    expect(sent.discrepancy[229]).toEqual({ inventory_item_id: "i-230", expected: 4, counted: 4 });
  });
});

describe("the movements of a stock item", () => {
  const ITEM = { inventory_item_id: "i-1", description: "Malt pallets", sku: "CLI-001", qty_on_hand: "12.0000", state: "AVAILABLE" };
  const move = (n: string) => ({ stock_movement_id: `m-${n}`, movement_kind: "INBOUND", qty: Number(n), moved_at: "2026-12-01T09:00:00Z" });

  it("come fifty at a time, and one made meanwhile takes its place on top", async () => {
    let journal = many(70, move);
    h.move.mockReset().mockImplementation(async () => {
      journal = [move("901"), ...journal];
      return ITEM;
    });
    show(<Inventory360 id="i-1" />, { "/inventory/i-1": ITEM, "/inventory/i-1/movements": (path: string) => registerOf(journal)(path) });
    await screen.findByRole("heading", { level: 1, name: "CLI-001 · Malt pallets" });
    const box = document.body;
    // Read straight from the table: asked by role, seventy lines take half of the second `waitFor` gives.
    const quantities = () => [...box.querySelectorAll("tbody tr")].map((r) => r.querySelectorAll("td")[2].textContent);
    await waitFor(() => expect(quantities()).toHaveLength(50));
    fireEvent.click(within(box).getByRole("button", { name: "Load More" }));
    await waitFor(() => expect(quantities()).toHaveLength(70));
    expect(within(box).queryByRole("button", { name: "Load More" })).toBeNull();

    fireEvent.change(within(box).getByRole("spinbutton"), { target: { value: "5" } });
    fireEvent.click(within(box).getByRole("button", { name: "Record the Movement" }));
    await waitFor(() => expect(quantities()[0]).toBe("901"));
    fireEvent.click(await within(box).findByRole("button", { name: "Load More" }));
    await waitFor(() => expect(quantities()).toHaveLength(71));
    expect(new Set(quantities()).size).toBe(71);
  });
});
