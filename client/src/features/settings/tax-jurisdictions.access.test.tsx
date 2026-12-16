/**
 * Tax · a write control is drawn only for a role that holds
 * the grant its route checks (rule seven, FRONTEND_GUIDE 3.19).
 *
 * tax_jurisdiction.routes.js (MOD-07, the Finance Tax Center's switch):
 *   New Jurisdiction, Add Code                       `create`
 *   Amend Rate (supersede), Withdraw, Edit, Activate `edit`
 *
 * A role that can only read still sees every code, rate and version history; the
 * Actions column keeps History and loses Amend Rate, and disappears when a family
 * has no history to open.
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

import { TaxJurisdictionsPage } from "./tax-jurisdictions";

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

const CODES = [
  { tax_code_id: "t1", code: "TVA_STD", kind: "VAT", rate_percent: 17.5, effective_from: "2025-01-01", effective_to: "2025-12-31" },
  { tax_code_id: "t2", code: "TVA_STD", kind: "VAT", rate_percent: 19.25, effective_from: "2026-01-01", effective_to: null },
  { tax_code_id: "t3", code: "IS_STD", kind: "INCOME", rate_percent: 33, effective_from: "2026-01-01" },
];

const ROUTES = {
  "/tax-jurisdictions": [
    { jurisdiction_id: "tj1", country_code: "CM", name: "Cameroon", currency: "XAF", is_active: true },
  ],
  "/tax-jurisdictions/tj1": {
    jurisdiction_id: "tj1",
    country_code: "CM",
    name: "Cameroon",
    currency: "XAF",
    is_active: true,
    tax_codes: CODES,
  },
};

const READER = { "MOD-07": ["view"] };
const EDITOR = { "MOD-07": ["view", "create", "edit"] };

const button = (name: RegExp) => screen.queryByRole("button", { name });

beforeEach(() => {
  fixtures.current = {};
});

async function openFamily(actions: Record<string, string[]>, family: RegExp) {
  const user = userEvent.setup();
  renderScreen(shell(actions, <TaxJurisdictionsPage />), { routes: ROUTES });
  await screen.findByRole("heading", { name: /^Tax$/ });
  await user.click(await screen.findByRole("button", { name: family }));
}

describe("Tax jurisdictions · a role that can only read", () => {
  it("is offered no New Jurisdiction, Add Code, Edit or Activate/Deactivate", async () => {
    renderScreen(shell(READER, <TaxJurisdictionsPage />), { routes: ROUTES });
    await screen.findByRole("heading", { name: /^Tax$/ });
    await screen.findByRole("heading", { name: "Cameroon" });
    expect(button(/New Jurisdiction/i)).not.toBeInTheDocument();
    expect(button(/Add Code/i)).not.toBeInTheDocument();
    expect(button(/^Deactivate$/)).not.toBeInTheDocument();
    expect(button(/^Activate$/)).not.toBeInTheDocument();
    expect(button(/^Edit$/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Stays active while it has tax codes/)).not.toBeInTheDocument();
  });

  it("keeps History and loses Amend Rate in a family, and keeps the versions readable", async () => {
    await openFamily(READER, /VAT \(TVA\)/);
    expect(await screen.findByText("TVA_STD")).toBeInTheDocument();
    expect(button(/Amend Rate/i)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /History \(2\)/i })).toBeInTheDocument();
  });

  it("draws no Actions column in a family with nothing to open", async () => {
    await openFamily(READER, /Corporate Tax \(IS\)/);
    expect(await screen.findByText("IS_STD")).toBeInTheDocument();
    expect(screen.queryByRole("columnheader", { name: /Actions/i })).not.toBeInTheDocument();
    expect(button(/Amend Rate/i)).not.toBeInTheDocument();
  });
});

describe("Tax jurisdictions · a role that holds create and edit", () => {
  it("sees New Jurisdiction, Add Code and Edit, and why Deactivate is not offered (D5)", async () => {
    renderScreen(shell(EDITOR, <TaxJurisdictionsPage />), { routes: ROUTES });
    expect(await screen.findByRole("button", { name: /New Jurisdiction/i })).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: /Add Code/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Edit$/ })).toBeInTheDocument();
    // The jurisdiction has codes, so the server would refuse Deactivate: the
    // button is gone and a short line says why (decision D5).
    expect(button(/^Deactivate$/)).not.toBeInTheDocument();
    expect(screen.getByText("Stays active while it has tax codes.")).toBeInTheDocument();
  });

  it("keeps Amend Rate and the Actions column", async () => {
    await openFamily(EDITOR, /Corporate Tax \(IS\)/);
    expect(await screen.findByText("IS_STD")).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: /Actions/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Amend Rate/i })).toBeInTheDocument();
  });

  it("splits Add Code (create) from Edit (edit)", async () => {
    renderScreen(
      shell({ "MOD-07": ["view", "edit"] }, <TaxJurisdictionsPage />),
      { routes: ROUTES },
    );
    expect(await screen.findByRole("button", { name: /^Edit$/ })).toBeInTheDocument();
    expect(button(/Add Code/i)).not.toBeInTheDocument();
    expect(button(/New Jurisdiction/i)).not.toBeInTheDocument();
  });
});
