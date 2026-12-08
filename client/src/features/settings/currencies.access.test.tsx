/**
 * Currencies & FX · a write control is drawn only for a role that holds the
 * grant its route checks (rule seven, FRONTEND_GUIDE 3.19).
 *
 * currency.routes.js (MOD-08): add, base, sync, edit, activate, deactivate and
 * the rates are `edit`; Delete is `delete`. The provider key behind ⚙ Settings is
 * a Settings hub value (PUT and Test are MOD-70 `edit`), which is why a role that
 * edits currencies and not settings is not shown that button.
 *
 * A role that can only read still sees every currency, its rate and its history.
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

import { CurrenciesPage } from "./currencies";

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

const LIST = [
  { code: "XAF", name: "CFA Franc BEAC", symbol: "FCFA", is_base: true, is_active: true, decimals: 0, usage_count: 12 },
  { code: "USD", name: "US Dollar", symbol: "$", is_base: false, is_active: true, decimals: 2, usage_count: 3 },
];

const dossier = (code: string) => {
  const c = LIST.find((x) => x.code === code)!;
  return {
    currency: c,
    base: "XAF",
    is_base: c.is_base,
    catalogue: { code, name: c.name, symbol: c.symbol, decimals: c.decimals, numeric: "000" },
    countries: [],
    rate_history: [],
    latest_rate: null,
    last_sync: null,
    overrides: [],
    usage: [],
    usage_total: 0,
    // A manual rate stands, so "Follow the feed again" is on the page.
    standing_override: code === "USD" ? { rate: 0.0016, as_of_date: "2026-01-01" } : null,
  };
};

const ROUTES = {
  "/currencies": LIST,
  "/currencies/rates": [],
  "/currencies/sync-status": { data: { key_configured: true, scheduler_enabled: true, last_run: null } },
  "/currencies/XAF/360": dossier("XAF"),
  "/currencies/USD/360": dossier("USD"),
};

const READER = { "MOD-08": ["view"] };
const EDITOR_ONLY = { "MOD-08": ["view", "edit"] };
const EDITOR = { "MOD-08": ["view", "edit", "delete"], "MOD-70": ["view", "edit"] };

const button = (name: RegExp) => screen.queryByRole("button", { name });

beforeEach(() => {
  fixtures.current = {};
});

async function openUsd(actions: Record<string, string[]>) {
  const user = userEvent.setup();
  renderScreen(shell(actions, <CurrenciesPage />), { routes: ROUTES });
  await screen.findByRole("heading", { name: /Currencies & FX/i });
  await user.click(await screen.findByText("US Dollar"));
  // The dossier has loaded once its overview card is on the page.
  await screen.findByText(/Overview & Format/i);
}

describe("Currencies & FX · a role that can only read", () => {
  it("is offered no Add, Sync now or Settings, and no dossier action", async () => {
    await openUsd(READER);
    expect(button(/Add currency/i)).not.toBeInTheDocument();
    expect(button(/Sync now/i)).not.toBeInTheDocument();
    expect(button(/Settings/i)).not.toBeInTheDocument();
    expect(button(/^Edit$/)).not.toBeInTheDocument();
    expect(button(/Set as base/i)).not.toBeInTheDocument();
    expect(button(/^Deactivate$/)).not.toBeInTheDocument();
    expect(button(/^Delete$/)).not.toBeInTheDocument();
    expect(button(/Set rate/i)).not.toBeInTheDocument();
    expect(button(/Follow the feed again/i)).not.toBeInTheDocument();
    // What they came for is still there.
    expect(screen.getAllByText(/A manual rate stands/i).length).toBeGreaterThan(0);
  });
});

describe("Currencies & FX · a role that holds the grants", () => {
  it("sees every control it saw before", async () => {
    await openUsd(EDITOR);
    expect(screen.getByRole("button", { name: /Add currency/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Sync now/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Settings/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Edit$/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Set as base/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Deactivate$/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Delete$/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Set rate/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Follow the feed again/i })).toBeInTheDocument();
  });

  it("asks delete for Delete and edit for the rest", async () => {
    await openUsd(EDITOR_ONLY);
    expect(screen.getByRole("button", { name: /^Edit$/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Sync now/i })).toBeInTheDocument();
    expect(button(/^Delete$/)).not.toBeInTheDocument();
    // Editing currencies is not editing Settings: the provider key stays out of reach.
    expect(button(/Settings/i)).not.toBeInTheDocument();
  });
});
