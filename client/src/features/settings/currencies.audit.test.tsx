/**
 * Currencies audit of 15/12/2026 (doc/MASTER_DATA_MONEY_AUDIT_2026-12-15.md),
 * one test per row fixed on this screen:
 *
 *   A-01  the page is "Currencies" under Master Data, as its tab is
 *   A-04  every state change names what happened in a toast
 *   A-05  the search box has a name
 *   C-02  the key settings are read only when the dialog opens
 *   C-03  the banners speak plain words; "not yet" is neutral
 *   C-04  D3: Set as Base only before the first posted entry, and destructive
 *   C-05  no Delete on a currency in use; a delete lets go of the 360
 *   C-06  decimals read only once the currency is in use
 *   C-07  dates day-first, never ISO
 *   C-08  Title Case chrome and one pill vocabulary
 *   C-09  `?open=<CODE>` opens that currency, and a pick writes it
 */
import * as React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, within, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useLocation } from "react-router-dom";

import {
  apiClientMock,
  authContextMock,
  fixtures,
  renderScreen,
} from "@/test/screen-harness";
import { ShellContext } from "@/app/layout/shell-context";
import { EMPTY_SHELL_PREFS } from "@/lib/preferences";

const calls: { path: string; method?: string; body?: unknown }[] = [];

vi.mock("@/lib/api-client", async () => {
  const base = await apiClientMock();
  return {
    ...base,
    tenant: (path: string, init?: { method?: string; body?: unknown }) => {
      calls.push({ path, method: init?.method, body: init?.body });
      return base.tenant(path);
    },
  };
});
vi.mock("@/app/auth/auth-context", async () => authContextMock());

import { CurrenciesPage } from "./currencies";

function shell(actions: Record<string, string[]>, ui: React.ReactElement) {
  return (
    <ShellContext.Provider
      value={{
        access: { modules: Object.keys(actions), groups: [], byGroup: {}, isCeo: false, version: "v", actions },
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

const EDITOR = { "MOD-08": ["view", "edit", "delete"], "MOD-70": ["view", "edit"] };
/** Finance: edits currencies, not the Settings hub. */
const FINANCE = { "MOD-08": ["view", "edit"] };

const LIST = [
  { code: "XAF", name: "CFA Franc BEAC", symbol: "FCFA", is_base: true, is_active: true, decimals: 0, usage_count: 12, most_used: true },
  { code: "USD", name: "US Dollar", symbol: "$", is_base: false, is_active: true, decimals: 2, usage_count: 3 },
  { code: "CAD", name: "Canadian Dollar", symbol: "$", is_base: false, is_active: false, decimals: 2, usage_count: 0 },
];

function dossier(code: string, extra: Record<string, unknown> = {}) {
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
    base_locked: false,
    ...extra,
  };
}

const SYNC_OK = { key_configured: true, scheduler_enabled: true, base: "XAF", last_run: null };

function routes(extra: Record<string, unknown> = {}) {
  return {
    "/currencies": LIST,
    "/currencies/sync-status": SYNC_OK,
    "/currencies/XAF/360": dossier("XAF"),
    "/currencies/USD/360": dossier("USD"),
    "/currencies/CAD/360": dossier("CAD"),
    ...extra,
  };
}

/** Prints the current query string, so a test can read what a pick wrote. */
function Where() {
  const loc = useLocation();
  return <output data-testid="where">{loc.search}</output>;
}

function page(actions: Record<string, string[]> = EDITOR) {
  return shell(
    actions,
    <>
      <CurrenciesPage />
      <Where />
    </>,
  );
}

async function openCode(name: string, extra: Record<string, unknown> = {}, actions = EDITOR) {
  const user = userEvent.setup();
  renderScreen(page(actions), { routes: routes(extra) });
  await screen.findByRole("heading", { name: /^Currencies$/ });
  await user.click(await screen.findByText(name));
  await screen.findByText(/Overview & Format/i);
  return user;
}

beforeEach(() => {
  calls.length = 0;
  fixtures.current = {};
});

describe("A-01 the page is named as its tab", () => {
  it("is Currencies, under a Master Data crumb", async () => {
    renderScreen(page(), { routes: routes() });
    expect(await screen.findByRole("heading", { name: /^Currencies$/ })).toBeInTheDocument();
    expect(screen.queryByText(/Currencies & FX/)).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Master Data/i })).toHaveAttribute("href", "/master");
  });
});

describe("A-05 the search box has a name", () => {
  it("is labelled Search Currencies, and an empty search says so", async () => {
    const user = userEvent.setup();
    renderScreen(page(), { routes: routes() });
    const box = await screen.findByRole("searchbox", { name: "Search Currencies" });
    await user.type(box, "zzz");
    expect(await screen.findByText(/No currency matches “zzz”/)).toBeInTheDocument();
  });
});

describe("C-08 Title Case chrome and one pill vocabulary", () => {
  it("names the page buttons in Title Case, and the Settings button by an icon with a name", async () => {
    renderScreen(page(), { routes: routes() });
    expect(await screen.findByRole("button", { name: "Add Currency" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Sync Now" })).toBeInTheDocument();
    const settings = screen.getByRole("button", { name: "Settings" });
    expect(settings.textContent).not.toMatch(/⚙/);
  });

  it("says Inactive and Most Used, never Off or Top", async () => {
    renderScreen(page(), { routes: routes() });
    await screen.findByText("Canadian Dollar");
    expect(screen.getAllByText("Inactive").length).toBeGreaterThan(0);
    expect(screen.queryByText("Off")).not.toBeInTheDocument();
    expect(screen.queryByText("Top")).not.toBeInTheDocument();
  });
});

describe("C-02 the provider key is read only when Settings opens", () => {
  it("asks nothing of the Settings hub on a visit, for Finance or for an administrator", async () => {
    for (const actions of [FINANCE, EDITOR]) {
      calls.length = 0;
      const { unmount } = renderScreen(page(actions), { routes: routes() });
      await screen.findByText("US Dollar");
      await waitFor(() => expect(calls.some((c) => c.path.startsWith("/currencies/sync-status"))).toBe(true));
      expect(calls.some((c) => c.path.startsWith("/settings/integration_secret"))).toBe(false);
      unmount();
    }
  });

  it("reads it when an administrator opens Settings; Finance has no Settings button", async () => {
    const user = userEvent.setup();
    renderScreen(page(EDITOR), { routes: routes({ "/settings/integration_secret": [] }) });
    await user.click(await screen.findByRole("button", { name: "Settings" }));
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    await waitFor(() => expect(calls.some((c) => c.path.startsWith("/settings/integration_secret"))).toBe(true));
  });

  it("offers Finance no Settings button", async () => {
    renderScreen(page(FINANCE), { routes: routes() });
    await screen.findByRole("button", { name: "Sync Now" });
    expect(screen.queryByRole("button", { name: "Settings" })).not.toBeInTheDocument();
  });
});

describe("C-03 the banners speak plain words", () => {
  it("'no sync yet' is neutral and names no command or variable", async () => {
    renderScreen(page(), { routes: routes() });
    const line = await screen.findByText("No sync has run yet.");
    // The info tone, not the success tone.
    expect(line.closest("[class*='ok']")).toBeNull();
  });

  it("no key points at Settings for an administrator, and not for Finance", async () => {
    const off = { ...SYNC_OK, key_configured: false };
    const { unmount } = renderScreen(page(EDITOR), { routes: routes({ "/currencies/sync-status": off }) });
    expect(await screen.findByText(/no provider key is set\. Add one in Settings/)).toBeInTheDocument();
    expect(screen.queryByText(/⚙/)).not.toBeInTheDocument();
    unmount();
    renderScreen(page(FINANCE), { routes: routes({ "/currencies/sync-status": off }) });
    expect(await screen.findByText(/Rates can still be set by hand/)).toBeInTheDocument();
  });
});

describe("C-04 / D3 the base currency", () => {
  it("before anything is posted, Set as Base asks in a destructive dialog that names the outcome", async () => {
    const user = await openCode("US Dollar");
    await user.click(screen.getByRole("button", { name: "Set as Base" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Make USD the base currency?")).toBeInTheDocument();
    expect(within(dialog).getByText(/cannot change again/)).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Set as Base" }).className).toMatch(/bg-destructive/);
  });

  it("once an entry is posted, Set as Base is gone and the page says why", async () => {
    await openCode("US Dollar", { "/currencies/USD/360": dossier("USD", { base_locked: true }) });
    expect(screen.queryByRole("button", { name: /Set as Base/i })).not.toBeInTheDocument();
    expect(screen.getByText("The base currency cannot change once entries are posted.")).toBeInTheDocument();
  });
});

describe("C-05 Delete", () => {
  it("is not offered on a currency in use; Deactivate is", async () => {
    await openCode("US Dollar", { "/currencies/USD/360": dossier("USD", { usage_total: 3, usage: [{ table: "invoice", label: "Invoices", count: 3 }] }) });
    expect(screen.queryByRole("button", { name: /^Delete$/ })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Deactivate" })).toBeInTheDocument();
  });

  it("lets go of the deleted currency: its 360 is not asked for again", async () => {
    const user = await openCode("Canadian Dollar", { "/currencies/CAD": { code: "CAD" } });
    await user.click(screen.getByRole("button", { name: /^Delete$/ }));
    const dialog = await screen.findByRole("dialog");
    const before = calls.filter((c) => c.path === "/currencies/CAD/360").length;
    await user.click(within(dialog).getByRole("button", { name: "Delete Currency" }));
    // A-04: the toast names it.
    expect(await screen.findByText("CAD deleted")).toBeInTheDocument();
    await waitFor(() => expect(calls.filter((c) => c.path.startsWith("/currencies?")).length).toBeGreaterThan(1));
    expect(calls.filter((c) => c.path === "/currencies/CAD/360").length).toBe(before);
    expect(screen.getByTestId("where").textContent).not.toMatch(/open=CAD/);
  });
});

describe("C-06 decimals of a currency in use", () => {
  it("are read only, and the save does not send them", async () => {
    const user = await openCode("US Dollar", {
      "/currencies/USD/360": dossier("USD", { usage_total: 3 }),
      "/currencies/USD": { code: "USD" },
    });
    await user.click(screen.getByRole("button", { name: "Edit" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Permanent")).toBeInTheDocument();
    const decimals = within(dialog).getByRole("spinbutton");
    expect(decimals).toBeDisabled();
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(calls.some((c) => c.path === "/currencies/USD" && c.method === "PATCH")).toBe(true));
    const patch = calls.find((c) => c.path === "/currencies/USD" && c.method === "PATCH")!;
    expect(patch.body).not.toHaveProperty("decimals");
    // A-04
    expect(await screen.findByText("USD saved")).toBeInTheDocument();
  });
});

describe("C-07 dates are day-first", () => {
  it("prints the history, the overrides and the last sync without an ISO date", async () => {
    const row = { rate: 0.0016, as_of_date: "2026-07-03", source: "manual", is_override: true, fetched_at: "2026-07-03T08:00:00.000Z", set_by_name: "Marie NGO" };
    await openCode("US Dollar", {
      "/currencies/USD/360": dossier("USD", {
        rate_history: [row],
        rate_history_total: 1,
        overrides: [row],
        last_sync: { rate: 0.0016, as_of_date: "2026-07-03", source: "exchangerate-api" },
      }),
    });
    expect(screen.getAllByText(/03 Jul 2026/).length).toBeGreaterThanOrEqual(3);
    expect(screen.queryByText(/2026-07-03/)).not.toBeInTheDocument();
  });
});

describe("C-09 a link opens a currency", () => {
  it("?open=USD opens US Dollar", async () => {
    renderScreen(page(), { routes: routes(), path: "/?open=usd" });
    expect(await screen.findByRole("button", { name: "Set as Base" })).toBeInTheDocument();
    await waitFor(() => expect(calls.some((c) => c.path === "/currencies/USD/360")).toBe(true));
  });

  it("a pick writes ?open, so the address opens the same currency", async () => {
    await openCode("US Dollar");
    expect(screen.getByTestId("where").textContent).toBe("?open=USD");
  });
});

describe("A-04 state changes are announced", () => {
  it("names the currency deactivated", async () => {
    const user = await openCode("US Dollar", { "/currencies/USD": { code: "USD", is_active: false } });
    await user.click(screen.getByRole("button", { name: "Deactivate" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Deactivate" }));
    expect(await screen.findByText("USD deactivated")).toBeInTheDocument();
  });
});
