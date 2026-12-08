/**
 * Tax Rates & Jurisdictions · a write control is drawn only for a role that holds
 * the grant its route checks (rule seven, FRONTEND_GUIDE 3.19).
 *
 * tax_jurisdiction.routes.js (MOD-07, the Finance Tax Center's switch):
 *   New jurisdiction, Add code        `create`
 *   Amend rate (supersede), Activate  `edit`
 *
 * A role that can only read still sees every code, rate and version history; the
 * Actions column keeps History and loses Amend rate, and disappears when a family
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
  await screen.findByRole("heading", { name: /Tax Rates & Jurisdictions/i });
  await user.click(await screen.findByRole("button", { name: family }));
}

describe("Tax jurisdictions · a role that can only read", () => {
  it("is offered no New jurisdiction, Add code or Activate/Deactivate", async () => {
    renderScreen(shell(READER, <TaxJurisdictionsPage />), { routes: ROUTES });
    await screen.findByRole("heading", { name: /Tax Rates & Jurisdictions/i });
    await screen.findByRole("heading", { name: "Cameroon" });
    expect(button(/New jurisdiction/i)).not.toBeInTheDocument();
    expect(button(/Add code/i)).not.toBeInTheDocument();
    expect(button(/^Deactivate$/)).not.toBeInTheDocument();
    expect(button(/^Activate$/)).not.toBeInTheDocument();
  });

  it("keeps History and loses Amend rate in a family, and keeps the versions readable", async () => {
    await openFamily(READER, /TVA \(VAT\)/);
    expect(await screen.findByText("TVA_STD")).toBeInTheDocument();
    expect(button(/Amend rate/i)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /History \(2\)/i })).toBeInTheDocument();
  });

  it("draws no Actions column in a family with nothing to open", async () => {
    await openFamily(READER, /Impôt sociétés/);
    expect(await screen.findByText("IS_STD")).toBeInTheDocument();
    expect(screen.queryByRole("columnheader", { name: /Actions/i })).not.toBeInTheDocument();
    expect(button(/Amend rate/i)).not.toBeInTheDocument();
  });
});

describe("Tax jurisdictions · a role that holds create and edit", () => {
  it("sees every control it saw before", async () => {
    renderScreen(shell(EDITOR, <TaxJurisdictionsPage />), { routes: ROUTES });
    expect(await screen.findByRole("button", { name: /New jurisdiction/i })).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: /Add code/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Deactivate$/ })).toBeInTheDocument();
  });

  it("keeps Amend rate and the Actions column", async () => {
    await openFamily(EDITOR, /Impôt sociétés/);
    expect(await screen.findByText("IS_STD")).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: /Actions/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Amend rate/i })).toBeInTheDocument();
  });

  it("splits Add code (create) from Deactivate (edit)", async () => {
    renderScreen(
      shell({ "MOD-07": ["view", "edit"] }, <TaxJurisdictionsPage />),
      { routes: ROUTES },
    );
    expect(await screen.findByRole("button", { name: /^Deactivate$/ })).toBeInTheDocument();
    expect(button(/Add code/i)).not.toBeInTheDocument();
    expect(button(/New jurisdiction/i)).not.toBeInTheDocument();
  });
});
