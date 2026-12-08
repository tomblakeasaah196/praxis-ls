/**
 * The flat Clients and Suppliers tables: Edit on a row is `edit`
 * (PATCH /clients|suppliers/:id), so a View-only role is offered no Edit, and
 * the Suppliers table draws no empty Actions column.
 */
import * as React from "react";
import { describe, it, expect, vi } from "vitest";
import { screen } from "@testing-library/react";

import {
  apiClientMock,
  authContextMock,
  renderScreen,
} from "@/test/screen-harness";
import { ShellContext } from "@/app/layout/shell-context";
import { EMPTY_SHELL_PREFS } from "@/lib/preferences";

vi.mock("@/lib/api-client", async () => apiClientMock());
vi.mock("@/app/auth/auth-context", async () => authContextMock());

import { ClientsPage } from "./clients";
import { SuppliersPage } from "./suppliers";

const as = (grants: Record<string, string[]>, ui: React.ReactNode) => (
  <ShellContext.Provider
    value={{
      access: {
        modules: Object.keys(grants),
        groups: [],
        byGroup: {},
        isCeo: false,
        version: "v",
        actions: grants,
      },
      ready: true,
      resolved: true,
      prefs: EMPTY_SHELL_PREFS,
      setPrefs: () => {},
      grantNotice: null,
      dismissGrantNotice: () => {},
    }}
  >
    {ui}
  </ShellContext.Provider>
);

const routes = {
  "/clients": [{ client_id: "c1", name: "Kribi Freight", is_active: true }],
  "/suppliers": [{ supplier_id: "s1", name: "Total Energies", is_active: true }],
};

describe("Clients table", () => {
  it("View-only: Credit stays, Edit and New go", async () => {
    renderScreen(as({ "MOD-03": [] }, <ClientsPage />), { routes });
    await screen.findByText("Kribi Freight");
    expect(screen.getByRole("button", { name: "Credit" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
    expect(screen.queryByRole("button", { name: /New client/i })).toBeNull();
  });

  it("the holder sees Edit and New", async () => {
    renderScreen(as({ "MOD-03": ["create", "edit"] }, <ClientsPage />), {
      routes,
    });
    await screen.findByText("Kribi Freight");
    expect(screen.getByRole("button", { name: "Edit" })).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /New client/i }),
    ).toBeInTheDocument();
  });
});

describe("Suppliers table", () => {
  it("View-only: no Edit, no New, and no Actions column", async () => {
    renderScreen(as({ "MOD-04": [] }, <SuppliersPage />), { routes });
    await screen.findByText("Total Energies");
    expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
    expect(screen.queryByRole("button", { name: /New supplier/i })).toBeNull();
    expect(screen.queryByRole("columnheader", { name: "Actions" })).toBeNull();
  });

  it("the holder sees Edit, New and the Actions column", async () => {
    renderScreen(as({ "MOD-04": ["create", "edit"] }, <SuppliersPage />), {
      routes,
    });
    await screen.findByText("Total Energies");
    expect(screen.getByRole("button", { name: "Edit" })).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /New supplier/i }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("columnheader", { name: "Actions" }),
    ).toBeInTheDocument();
  });
});
