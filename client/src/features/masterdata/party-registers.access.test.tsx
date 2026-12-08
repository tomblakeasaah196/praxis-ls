/**
 * Clients and Suppliers registers: the Edit form, its inline "+" for a supplier
 * category, and a row that opens the form, follow the grant their routes ask
 * (FRONTEND_GUIDE 3.19).
 *
 *   Edit a client or a supplier        PATCH /clients|suppliers/:id  `edit`
 *   "+" beside Category on the form    POST  /supplier-types         `create` on MOD-04
 *   New client / New supplier          POST                          `create`
 */
import * as React from "react";
import { describe, it, expect, vi } from "vitest";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import {
  apiClientMock,
  authContextMock,
  renderScreen,
} from "@/test/screen-harness";
import { ShellContext } from "@/app/layout/shell-context";
import { EMPTY_SHELL_PREFS } from "@/lib/preferences";

vi.mock("@/lib/api-client", async () => apiClientMock());
vi.mock("@/app/auth/auth-context", async () => authContextMock());

import { SuppliersPage } from "./suppliers";
import { ClientsPage as ClientsRegister } from "./clients";
import { ClientsPage as ClientsHub } from "./client-360";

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

const BASE_360 = {
  kpis: {
    payables: 0,
    overdue_payables: 0,
    outstanding: 0,
    overdue: 0,
    ytd_spend: 0,
    ytd_revenue: 0,
    open_purchase_orders: 0,
    dossiers_in_progress: 0,
    aging: { current: 0, d1_30: 0, d31_60: 0, d61_90: 0, d90_plus: 0 },
  },
  compliance: { compliance_state: "OK", can_verify: false, flags: [] },
  gl_parity: { flagged: false, mismatch: 0, docTotal: 0, gl: 0 },
  contacts: [],
  addresses: [],
  banks: [],
  documents: [],
  registrations: [],
  beneficial_owners: [],
  dossiers: [],
  invoices: [],
  receipts: [],
  advances: [],
  purchase_orders: [],
  supplier_invoices: [],
  aliases: [],
  duplicate_candidates: [],
  pending_changes: [],
};

const supplierRoutes = {
  "/suppliers": [
    { supplier_id: "s1", name: "Total Energies", is_active: true },
  ],
  "/suppliers/s1/360": {
    ...BASE_360,
    party: {
      supplier_id: "s1",
      name: "Total Energies",
      legal_name: "Total Energies SA",
      is_active: true,
      compliance_state: "OK",
      registration_status: "ACTIVE",
      verification_status: "VERIFIED",
    },
  },
  "/supplier-types": [
    { supplier_type_id: "t1", code: "FUEL", name: "Fuel", is_active: true },
  ],
  "/party-document-types": [],
};

async function openSupplierEdit(grants: Record<string, string[]>) {
  const user = userEvent.setup();
  renderScreen(as(grants, <SuppliersPage />), { routes: supplierRoutes });
  await screen.findByRole("heading", { name: "Total Energies SA" });
  await user.click(await screen.findByRole("button", { name: /^Edit$/ }));
  return screen.findByRole("dialog", { name: /Edit Supplier/ });
}

describe("Supplier form: the inline category button", () => {
  it("is drawn for a role that may create supplier categories", async () => {
    const dialog = await openSupplierEdit({ "MOD-04": ["edit", "create"] });
    expect(
      within(dialog).getByRole("button", { name: "+" }),
    ).toBeInTheDocument();
  });

  it("is not drawn for a role that may edit a supplier but not create", async () => {
    const dialog = await openSupplierEdit({ "MOD-04": ["edit"] });
    expect(
      within(dialog).getByRole("combobox", { name: "Category" }),
    ).toBeInTheDocument();
    expect(
      within(dialog).queryByRole("button", { name: "+" }),
    ).toBeNull();
  });
});

describe("Supplier register", () => {
  it("a View-only role has no New Supplier and no Edit", async () => {
    renderScreen(as({ "MOD-04": [] }, <SuppliersPage />), {
      routes: supplierRoutes,
    });
    await screen.findByRole("heading", { name: "Total Energies SA" });
    expect(screen.queryByRole("button", { name: /New supplier/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Edit$/ })).toBeNull();
  });
});

const clientRoutes = {
  "/clients": [
    {
      client_id: "c1",
      name: "Kribi Freight",
      niu: "P0123",
      is_active: true,
      registration_status: "ACTIVE",
    },
  ],
  "/clients/c1/360": {
    ...BASE_360,
    party: {
      client_id: "c1",
      name: "Kribi Freight",
      legal_name: "Kribi Freight SARL",
      is_active: true,
      compliance_state: "OK",
      registration_status: "ACTIVE",
      verification_status: "VERIFIED",
    },
  },
  "/party-document-types": [],
};

describe("Client register (flat list)", () => {
  it("a row opens the Edit form only for a role that may edit", async () => {
    const user = userEvent.setup();
    const first = renderScreen(as({ "MOD-03": [] }, <ClientsRegister />), {
      routes: clientRoutes,
    });
    await user.click((await screen.findAllByText("Kribi Freight"))[0]);
    expect(screen.queryByRole("dialog")).toBeNull();
    first.unmount();

    renderScreen(as({ "MOD-03": ["edit"] }, <ClientsRegister />), {
      routes: clientRoutes,
    });
    await user.click((await screen.findAllByText("Kribi Freight"))[0]);
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
  });
});

describe("Client hub", () => {
  it("a View-only role has no New Client and no Edit on the 360", async () => {
    renderScreen(as({ "MOD-03": [] }, <ClientsHub />), {
      routes: clientRoutes,
    });
    await screen.findByRole("heading", { name: "Kribi Freight SARL" });
    expect(screen.queryByRole("button", { name: /New client/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Edit$/ })).toBeNull();
  });

  it("the holder still sees New Client and Edit", async () => {
    renderScreen(as({ "MOD-03": ["create", "edit"] }, <ClientsHub />), {
      routes: clientRoutes,
    });
    await screen.findByRole("heading", { name: "Kribi Freight SARL" });
    expect(
      screen.getByRole("button", { name: /New client/i }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Edit$/ })).toBeInTheDocument();
  });
});
