/**
 * The Finance command center offers only what the reader can open (owner
 * decision 08/12/2026): a chip, its count, its table, a deeper link, the trial
 * balance, the ageing and the cash donut are each drawn only for a role that
 * can open the screen that owns them, and what is not drawn is not fetched.
 */
import * as React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen } from "@testing-library/react";

import { apiClientMock, authContextMock, fixtures, renderScreen } from "@/test/screen-harness";

vi.mock("@/lib/api-client", async () => apiClientMock());
vi.mock("@/app/auth/auth-context", async () => authContextMock());

import { ShellContext } from "@/app/layout/shell-context";
import { EMPTY_SHELL_PREFS } from "@/lib/preferences";
import * as client from "@/lib/api-client";
import { FinanceHub } from "./hub";

/** The shell, answering for one role (not the CEO, access resolved). */
function As({ modules, children }: { modules: string[]; children: React.ReactNode }) {
  return (
    <ShellContext.Provider
      value={{
        access: { modules, groups: [], byGroup: {}, isCeo: false, version: modules.join("|") },
        ready: true,
        resolved: true,
        prefs: EMPTY_SHELL_PREFS,
        setPrefs: () => {},
        grantNotice: null,
        dismissGrantNotice: () => {},
      }}
    >
      {children}
    </ShellContext.Provider>
  );
}

const ROUTES = {
  "/statements/trial-balance": { rows: [], totals: { debit: 0, credit: 0, balanced: true } },
  "/receivables/ageing": { current: 0 },
};

beforeEach(() => {
  fixtures.current = {};
  vi.restoreAllMocks();
});

describe("Finance command center, by access", () => {
  it("draws every chip and panel for a role that holds them all", async () => {
    renderScreen(
      <As modules={["MOD-50", "MOD-51", "MOD-52", "MOD-55", "MOD-59", "MOD-09", "MOD-06"]}>
        <FinanceHub />
      </As>,
      { routes: ROUTES },
    );
    for (const name of [/^Invoices/, /^Proforma/, /^Receipts/, /^Journals/]) {
      expect(screen.getByRole("button", { name })).toBeInTheDocument();
    }
    expect(screen.getByText(/Trial balance/)).toBeInTheDocument();
    expect(screen.getByText("Receivables Ageing")).toBeInTheDocument();
    expect(screen.getByText("Cash Position")).toBeInTheDocument();
  });

  it("an invoices-only role sees only the invoices chip, and no ledger figures", async () => {
    const tenant = vi.spyOn(client, "tenant");
    const paged = vi.spyOn(client, "tenantPaged");
    renderScreen(
      <As modules={["MOD-51"]}>
        <FinanceHub />
      </As>,
      { routes: ROUTES },
    );
    expect(screen.getByRole("button", { name: /^Invoices/ })).toBeInTheDocument();
    for (const name of [/^Proforma/, /^Receipts/, /^Journals/]) {
      expect(screen.queryByRole("button", { name })).not.toBeInTheDocument();
    }
    // Credit notes share MOD-51 with invoices; Tax (MOD-07) is not theirs.
    expect(screen.getByRole("button", { name: "Credit Notes" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Tax/ })).not.toBeInTheDocument();
    expect(screen.queryByText(/Trial balance/)).not.toBeInTheDocument();
    expect(screen.queryByText("Receivables Ageing")).not.toBeInTheDocument();
    expect(screen.queryByText("Cash Position")).not.toBeInTheDocument();

    // Nothing that is not drawn is asked for.
    const asked = [...tenant.mock.calls, ...paged.mock.calls].map((c) => String(c[0]));
    expect(asked.some((p) => p.startsWith("/final-invoices"))).toBe(true);
    for (const path of ["/statements/trial-balance", "/receivables/ageing", "/treasury-accounts", "/journal-entries", "/proformas/advances"]) {
      expect(asked.some((p) => p.startsWith(path))).toBe(false);
    }
  });

  it("a role with no list chip gets no chip strip, search or table", () => {
    renderScreen(
      <As modules={["MOD-59"]}>
        <FinanceHub />
      </As>,
      { routes: ROUTES },
    );
    expect(screen.getByText(/Trial balance/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Invoices/ })).not.toBeInTheDocument();
    expect(screen.queryByPlaceholderText(/Search invoice/)).not.toBeInTheDocument();
    // Cash needs the treasury accounts too.
    expect(screen.queryByText("Cash Position")).not.toBeInTheDocument();
  });
});
