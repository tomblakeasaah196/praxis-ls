/**
 * A VEHICLE'S STATUS BUTTONS FOLLOW THE GRANT THE ROUTE CHECKS.
 *
 * Deactivate, Reactivate and Dispose move a vehicle by `PATCH /vehicles/:id`,
 * guarded by `requirePermission("MOD-39", "edit")` whatever the target. Until
 * 08/12/2026 the `<TransitionButtons>` on the vehicle's detail were drawn for
 * every role that could open the register, so a read-only role was offered a
 * Dispose it would be refused.
 *
 * Work orders, the other fleet status bar, read the shared transition map and
 * are pinned by the same predicate; `fuel.access.test.tsx` pins Log fill.
 */
import { describe, it, expect, vi } from "vitest";
import { screen } from "@testing-library/react";
import { apiClientMock, authContextMock, renderScreen } from "@/test/screen-harness";
import { ShellContext } from "@/app/layout/shell-context";
import { EMPTY_SHELL_PREFS } from "@/lib/preferences";
import type { NavAccess } from "@/lib/nav-access";

// Hoisted above every import below, which is why the screen is imported after.
vi.mock("@/lib/api-client", async () => apiClientMock());
vi.mock("@/app/auth/auth-context", async () => authContextMock());

import { VehiclesPage } from "./vehicle";

const VEHICLE = {
  vehicle_id: "v-1",
  registration: "LT-482-CM",
  category: "TRUCK",
  status: "ACTIVE",
  entity_name: "Douala branch",
};

function open(access: Partial<NavAccess>) {
  return renderScreen(
    <ShellContext.Provider
      value={{
        access: {
          modules: ["MOD-39"],
          groups: [],
          byGroup: {},
          isCeo: false,
          version: "v",
          ...access,
        },
        ready: true,
        resolved: true,
        prefs: EMPTY_SHELL_PREFS,
        setPrefs: () => {},
        grantNotice: null,
        dismissGrantNotice: () => {},
      }}
    >
      <VehiclesPage />
    </ShellContext.Provider>,
    { path: "/fleet/vehicles?focus=v-1", routes: { "/vehicles": [VEHICLE] } },
  );
}

// The detail heading carries the registration; the list row carries it too.
const detail = () => screen.findByRole("heading", { name: "LT-482-CM" });
const btn = (name: string) => screen.queryAllByRole("button", { name })[0] ?? null;

describe("Vehicles: the status buttons follow the edit grant", () => {
  it("draws no status move for a role that can only read the register", async () => {
    open({ actions: {} });
    await detail();
    expect(btn("Deactivate")).not.toBeInTheDocument();
    expect(btn("Dispose")).not.toBeInTheDocument();
  });

  it("draws them for a role that may edit a vehicle", async () => {
    open({ actions: { "MOD-39": ["edit"] } });
    await detail();
    expect(btn("Deactivate")).toBeInTheDocument();
    expect(btn("Dispose")).toBeInTheDocument();
  });

  it("is not satisfied by `create` alone, which adds a vehicle and moves none", async () => {
    open({ actions: { "MOD-39": ["create"] } });
    await detail();
    expect(btn("Deactivate")).not.toBeInTheDocument();
  });

  it("is not satisfied by `edit` on another fleet module", async () => {
    open({ actions: { "MOD-41": ["edit"] } });
    await detail();
    expect(btn("Dispose")).not.toBeInTheDocument();
  });

  it("draws them for the CEO, who holds everything", async () => {
    open({ isCeo: true, actions: {} });
    await detail();
    expect(btn("Dispose")).toBeInTheDocument();
  });
});
