/**
 * Payroll · the Rates window (PAY-06, owner 10/12/2026).
 *
 * Everyone who opens Payroll sees the rates in use and their history, dated
 * day-first. Only a role that may edit the Tax screen (MOD-07 edit, the grant
 * the supersede route checks) is offered Update, and Update opens the Tax
 * screen's own form, pre-filled, so the change lands where the Tax screen keeps
 * it ("the same column as the tax screen").
 */
import * as React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, within } from "@testing-library/react";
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

import { PayrollRatesModal } from "./payroll-rates";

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

const RAV = {
  amount_bands: [
    { upto: 50000, amount: 0 },
    { upto: 100000, amount: 750 },
    { above: 100000, amount: 1950 },
  ],
  amount_period: "month",
};

const ROUTES = {
  "/payroll/rates": {
    jurisdiction: { jurisdiction_id: "tj1", name: "Cameroun" },
    codes: [
      { tax_code_id: "c1", code: "CNPS_PENSION_EE", kind: "PAYROLL", rate_percent: "4.2000", brackets: { cap_xaf: 750000 }, effective_from: "2026-01-01", effective_to: null, legal_reference: "Décret CNPS", posts_debit_account: "422", posts_credit_account: "4313" },
      { tax_code_id: "r2", code: "RAV", kind: "PAYROLL", rate_percent: null, brackets: RAV, effective_from: "2026-07-01", effective_to: null, legal_reference: "Ordonnance 89/004", posts_debit_account: "422", posts_credit_account: "4471" },
      { tax_code_id: "r1", code: "RAV", kind: "PAYROLL", rate_percent: null, brackets: RAV, effective_from: "2026-01-01", effective_to: "2026-06-30", legal_reference: "Ordonnance 89/004", posts_debit_account: "422", posts_credit_account: "4471" },
    ],
  },
  "/accounts": [],
};

const PAYROLL_ONLY = { "MOD-17": ["view"] };
const TAX_EDITOR = { "MOD-17": ["view"], "MOD-07": ["view", "edit"] };

beforeEach(() => {
  fixtures.current = {};
});

const open = (actions: Record<string, string[]>) =>
  renderScreen(shell(actions, <PayrollRatesModal open onClose={() => {}} />), { routes: ROUTES });

describe("Payroll rates · a payroll role without the Tax screen", () => {
  it("sees each rate in force, its date day-first, and no Update", async () => {
    open(PAYROLL_ONLY);
    expect(await screen.findByText("CNPS Pension, Employee")).toBeInTheDocument();
    expect(screen.getByText("RAV", { selector: ".font-medium" })).toBeInTheDocument();
    expect(screen.getByText("From 01/07/2026")).toBeInTheDocument();
    expect(screen.getByText("amounts by band, per month")).toBeInTheDocument();
    expect(screen.getByText("Read only")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Update" })).not.toBeInTheDocument();
  });

  it("opens the history of a rate that changed", async () => {
    const user = userEvent.setup();
    open(PAYROLL_ONLY);
    await user.click(await screen.findByRole("button", { name: "History" }));
    expect(screen.getByText("01/01/2026 to 30/06/2026")).toBeInTheDocument();
  });
});

describe("Payroll rates · a role that may edit the Tax screen", () => {
  it("is offered Update, which opens the Tax screen's form with the bands filled in", async () => {
    const user = userEvent.setup();
    open(TAX_EDITOR);
    await screen.findByText("CNPS Pension, Employee");
    expect(screen.queryByText("Read only")).not.toBeInTheDocument();
    const updates = screen.getAllByRole("button", { name: "Update" });
    expect(updates).toHaveLength(2);
    await user.click(updates[1]);
    const form = await screen.findByRole("dialog", { name: /Amend Rate: RAV/ });
    expect(within(form).getByLabelText("Band 2 amount")).toHaveValue(750);
    expect(within(form).getByLabelText("Top band amount")).toHaveValue(1950);
  });
});

describe("Payroll rates · people with a rate of their own (PAY-28)", () => {
  it("says on the work injury line how many people it does not reach, and at what rate", async () => {
    renderScreen(shell(PAYROLL_ONLY, <PayrollRatesModal open onClose={() => {}} />), {
      routes: {
        ...ROUTES,
        "/payroll/rates": {
          ...ROUTES["/payroll/rates"],
          codes: [
            { tax_code_id: "i1", code: "CNPS_INJURY_ER", kind: "PAYROLL", rate_percent: "1.7500", brackets: null, effective_from: "2026-01-01", effective_to: null, legal_reference: null },
          ],
          own_injury_rates: [{ rate: 0.0175, people: 12 }, { rate: 0.025, people: 1 }],
        },
      },
    });
    expect(await screen.findByText("Set on the staff file instead: 1.75% for 12 people, 2.5% for 1 person.")).toBeInTheDocument();
  });
});
