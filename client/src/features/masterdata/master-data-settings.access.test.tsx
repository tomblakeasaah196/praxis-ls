/**
 * Master Data settings and the Milestone owners registry · a write control is
 * drawn only for a role that holds the grant its route checks (rule seven,
 * FRONTEND_GUIDE 3.19).
 *
 * Master Data settings is opened from the Clients and the Suppliers screens, so
 * its grants follow the side being configured, as the server's do:
 *   master-config PUT, client categories, KYC document types   MOD-03 (clients)
 *   master-config PUT, supplier categories                     MOD-04 (suppliers)
 *   add `create`, everything else `edit`
 * The owners registry (milestone_owner.routes.js, MOD-31) is opened from two
 * screens and asks for itself: add `create`, rename, Ours and Turn on/off `edit`,
 * Delete `delete`.
 */
import * as React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import {
  apiClientMock,
  authContextMock,
  fixtures,
  renderScreen,
} from "@/test/screen-harness";
import { ShellContext } from "@/app/layout/shell-context";
import { EMPTY_SHELL_PREFS } from "@/lib/preferences";

vi.mock("@/lib/api-client", async () => apiClientMock());
vi.mock("@/app/auth/auth-context", async () => authContextMock());

import { MasterDataSettings } from "./master-data-settings";
import { MilestoneOwnersDialog } from "./milestone-owners-dialog";

function shell(actions: Record<string, string[]>, ui: React.ReactElement) {
  return (
    <ShellContext.Provider
      value={{
        access: {
          modules: Object.keys(actions),
          groups: [],
          byGroup: {},
          isCeo: false,
          version: "v",
          actions,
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
}

const ROUTES = {
  "/master-config/CLIENT": {
    applies_to: "CLIENT",
    groups: ["IDENTITY"],
    fields: [
      {
        applies_to: "CLIENT",
        field_key: "tax_id",
        field_group: "IDENTITY",
        is_required: false,
        required_for_activation: false,
        is_visible: true,
        sort_order: 1,
      },
    ],
  },
  "/client-types": [
    { client_type_id: "ct1", code: "SHIPPER", name: "Shipper", is_system: false, is_active: true },
  ],
  "/party-document-types": [
    {
      document_type_id: "dt1",
      code: "RCCM",
      name: "Trade register",
      applies_to: "BOTH",
      is_system: false,
      is_active: true,
      required_for_activation: false,
    },
  ],
  "/milestone-owners": [
    { owner_id: "o1", code: "CUSTOMS", name: "Customs", name_fr: "Douane", is_system: false, is_active: true, is_internal: false },
    { owner_id: "o2", code: "OPS", name: "Operations", name_fr: null, is_system: true, is_active: true, is_internal: true },
  ],
};

const button = (name: RegExp) => screen.queryByRole("button", { name });

beforeEach(() => {
  fixtures.current = {};
});

describe("Master Data settings · Required fields", () => {
  it("shows the settings and no Save for a role that cannot edit the client master", async () => {
    renderScreen(
      shell({ "MOD-03": ["view"] }, <MasterDataSettings open onClose={() => {}} />),
      { routes: ROUTES },
    );
    await screen.findAllByRole("checkbox");
    expect(button(/Save configuration/i)).not.toBeInTheDocument();
    for (const box of screen.getAllByRole("checkbox")) expect(box).toBeDisabled();
  });

  it("keeps Save for a role that can", async () => {
    renderScreen(
      shell({ "MOD-03": ["view", "edit"] }, <MasterDataSettings open onClose={() => {}} />),
      { routes: ROUTES },
    );
    expect(await screen.findByRole("button", { name: /Save configuration/i })).toBeInTheDocument();
  });

  it("asks the supplier master, not the client master, on the Suppliers side", async () => {
    const user = userEvent.setup();
    renderScreen(
      shell(
        { "MOD-03": ["view", "edit"], "MOD-04": ["view"] },
        <MasterDataSettings open onClose={() => {}} initialSide="SUPPLIER" />,
      ),
      { routes: { ...ROUTES, "/master-config/SUPPLIER": { applies_to: "SUPPLIER", groups: [], fields: [] } } },
    );
    expect(await screen.findByRole("button", { name: /^Suppliers$/, pressed: true })).toBeInTheDocument();
    expect(button(/Save configuration/i)).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /^Clients$/ }));
    expect(await screen.findByRole("button", { name: /Save configuration/i })).toBeInTheDocument();
  });
});

// ST-01 (14/12/2026): each side is offered by its own grant.
describe("Master Data settings · one side per grant", () => {
  it("a Clients-only role is never offered the Suppliers side", async () => {
    renderScreen(
      shell({ "MOD-03": ["view", "edit"] }, <MasterDataSettings open onClose={() => {}} initialSide="SUPPLIER" />),
      { routes: ROUTES },
    );
    expect(await screen.findByRole("button", { name: /Save configuration/i })).toBeInTheDocument();
    expect(button(/^Suppliers$/)).not.toBeInTheDocument();
  });
});

describe("Master Data settings · Categories and KYC document types", () => {
  it("draws no Add, Deactivate or Required to activate tick for a reader", async () => {
    const user = userEvent.setup();
    renderScreen(
      shell({ "MOD-03": ["view"] }, <MasterDataSettings open onClose={() => {}} />),
      { routes: ROUTES },
    );
    await user.click(await screen.findByRole("button", { name: /^Categories$/ }));
    expect(await screen.findByText("SHIPPER")).toBeInTheDocument();
    expect(button(/Add new/i)).not.toBeInTheDocument();
    expect(button(/^Deactivate$/)).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /^Document Types$/ }));
    expect(await screen.findByText("RCCM")).toBeInTheDocument();
    expect(button(/Add new/i)).not.toBeInTheDocument();
    expect(button(/^Deactivate$/)).not.toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: /Required to activate/i })).toBeDisabled();
  });

  it("keeps all of them for a role that holds create and edit", async () => {
    const user = userEvent.setup();
    renderScreen(
      shell({ "MOD-03": ["view", "create", "edit"] }, <MasterDataSettings open onClose={() => {}} />),
      { routes: ROUTES },
    );
    await user.click(await screen.findByRole("button", { name: /^Categories$/ }));
    expect(await screen.findByText("SHIPPER")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Add new/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Deactivate$/ })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /^Document Types$/ }));
    expect(await screen.findByText("RCCM")).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: /Required to activate/i })).toBeEnabled();
  });

  it("splits Add (create) from Deactivate (edit)", async () => {
    const user = userEvent.setup();
    renderScreen(
      shell({ "MOD-03": ["view", "edit"] }, <MasterDataSettings open onClose={() => {}} />),
      { routes: ROUTES },
    );
    await user.click(await screen.findByRole("button", { name: /^Categories$/ }));
    expect(await screen.findByRole("button", { name: /^Deactivate$/ })).toBeInTheDocument();
    expect(button(/Add new/i)).not.toBeInTheDocument();
  });
});

describe("Milestone owners registry", () => {
  const open = (actions: Record<string, string[]>) =>
    renderScreen(shell(actions, <MilestoneOwnersDialog open onClose={() => {}} />), {
      routes: ROUTES,
    });

  it("is a read-only list for a role that can only view the module", async () => {
    open({ "MOD-31": ["view"] });
    expect(await screen.findByText("CUSTOMS")).toBeInTheDocument();
    expect(screen.getByText("Douane")).toBeInTheDocument();
    expect(screen.queryByLabelText(/CUSTOMS English name/i)).not.toBeInTheDocument();
    expect(button(/Turn off/i)).not.toBeInTheDocument();
    expect(button(/^Delete$/)).not.toBeInTheDocument();
    expect(button(/Add owner/i)).not.toBeInTheDocument();
    expect(screen.queryByRole("columnheader", { name: /Actions/i })).not.toBeInTheDocument();
    for (const box of screen.getAllByRole("checkbox")) expect(box).toBeDisabled();
  });

  it("keeps rename, Turn off, Delete and Add for a role holding all three grants", async () => {
    open({ "MOD-31": ["view", "create", "edit", "delete"] });
    expect(await screen.findByLabelText(/CUSTOMS English name/i)).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: /Turn off/i }).length).toBe(2);
    // The shipped row has no Delete, as before.
    expect(screen.getAllByRole("button", { name: /^Delete$/ }).length).toBe(1);
    expect(screen.getByRole("button", { name: /Add owner/i })).toBeInTheDocument();
  });

  it("splits Delete (delete) from Turn off (edit) and Add (create)", async () => {
    open({ "MOD-31": ["view", "delete"] });
    expect(await screen.findByText("CUSTOMS")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Delete$/ })).toBeInTheDocument();
    expect(button(/Turn off/i)).not.toBeInTheDocument();
    expect(button(/Add owner/i)).not.toBeInTheDocument();
  });
});
