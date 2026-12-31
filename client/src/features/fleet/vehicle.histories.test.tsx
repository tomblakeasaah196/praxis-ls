/**
 * A vehicle's histories can be read to their end (30/12/2026). Each stopped at
 * its latest fifty rows, and its tab said "50" for a vehicle with two hundred
 * fuel entries.
 */
import { describe, expect, it, vi } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { apiClientMock, authContextMock, many, registerOf, renderScreen } from "@/test/screen-harness";

vi.mock("@/lib/api-client", async () => apiClientMock());
vi.mock("@/app/auth/auth-context", async () => authContextMock());

import { VehiclesPage } from "./vehicle";

const VEHICLE = { vehicle_id: "v-1", registration: "LT-482-CM", category: "TRUCK", status: "ACTIVE", entity_name: "Douala branch" };
const open = (routes: Record<string, unknown>) =>
  renderScreen(<VehiclesPage />, { path: "/fleet/vehicles?focus=v-1", routes: { "/vehicles": [VEHICLE], ...routes } });
const more = () => screen.queryByRole("button", { name: "Load More" });

describe("a vehicle's histories", () => {
  it("reads the fuel log to its first entry, and counts honestly on the way", async () => {
    const user = userEvent.setup();
    const asked: string[] = [];
    open({ "/fuel": registerOf(many(120, (n) => ({ fuel_log_id: `f-${n}`, vehicle_id: "v-1", odometer: Number(n), litres: 40, cost: 30000 })), asked) });
    await user.click(await screen.findByRole("button", { name: /^Fuel\s*50\+$/ }));
    expect(screen.getAllByRole("row")).toHaveLength(51);
    await user.click(more()!);
    await user.click(await screen.findByRole("button", { name: /^Fuel\s*100\+$/ }));
    await user.click(more()!);
    expect(await screen.findByRole("button", { name: /^Fuel\s*120$/ })).toBeInTheDocument();
    expect(screen.getAllByRole("row")).toHaveLength(121);
    expect(more()).toBeNull();
    expect(asked).toEqual([
      "/fuel?vehicle_id=v-1&limit=51",
      "/fuel?vehicle_id=v-1&limit=51&offset=50",
      "/fuel?vehicle_id=v-1&limit=51&offset=100",
    ]);
  });

  it.each([
    ["Work orders", "/work-orders", "work_order_id"],
    ["Dispatch", "/dispatch", "fleet_dispatch_id"],
    ["Compliance", "/vehicle-compliance", "compliance_id"],
    ["Incidents", "/incidents", "fleet_incident_id"],
  ])("brings the rest of its %s", async (tab, path, id) => {
    const user = userEvent.setup();
    open({ [path]: registerOf(many(53, (n) => ({ [id]: `x-${n}`, vehicle_id: "v-1", status: "OPEN", kind: "REPAIR" }))) });
    await user.click(await screen.findByRole("button", { name: new RegExp(`^${tab}\\s*50\\+$`, "i") }));
    await user.click(more()!);
    expect(await screen.findByRole("button", { name: new RegExp(`^${tab}\\s*53$`, "i") })).toBeInTheDocument();
    expect(more()).toBeNull();
  });

  it("offers no more where there is no more", async () => {
    open({ "/work-orders": [{ work_order_id: "w-1", vehicle_id: "v-1", status: "DONE", kind: "REPAIR", description: "New brakes" }] });
    expect(await screen.findByText("New brakes")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("button", { name: /^Work orders\s*1$/i })).toBeInTheDocument());
    expect(more()).toBeNull();
  });
});
