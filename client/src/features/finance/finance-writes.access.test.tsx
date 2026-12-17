/**
 * A FINANCE ROW OFFERS ONLY WHAT THE ROLE MAY DO TO IT.
 *
 * One real screen, end to end: Office Expenses. A draft row carries two
 * writes, each guarded on the server by its own action on MOD-77: Edit is
 * `PATCH /office-expenses/:id` (`edit`) and Delete is `DELETE /:id`
 * (`delete`). Post and New expense are gone (15530): office spend leaves
 * through a payment request, and the screen never offers either. Until 08/12/2026 all three were drawn for
 * a role that could only read the register, and the person found out on Save.
 *
 * The rest of the finance sweep (assets, credit notes, debt, invoices,
 * journals, proformas, receivables, the Tax Center, the chart of accounts)
 * uses the same `useCan` predicate; this pins that a screen is wired to it.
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

import { OfficeExpensesPage } from "./office-expenses";

const DRAFT = {
  office_expense_id: "oe-1",
  entity_id: "e-1",
  category: "RENT",
  label: "Office rent December",
  expense_date: "2026-12-01",
  amount: 250000,
  currency: "XAF",
  expense_coa: "622000",
  status: "DRAFT",
};

function open(access: Partial<NavAccess>) {
  return renderScreen(
    <ShellContext.Provider
      value={{
        access: {
          modules: ["MOD-77"],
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
      <OfficeExpensesPage />
    </ShellContext.Provider>,
    {
      path: "/payments/office-expenses",
      routes: { "/office-expenses": [DRAFT], "/office-expenses/totals": {} },
    },
  );
}

// A list renders a row twice (the table, and the cards a phone reads), so
// every query here counts rather than expecting one.
const row = () => screen.findAllByText("Office rent December");
const btn = (name: string) => screen.queryAllByRole("button", { name })[0] ?? null;

describe("Office Expenses: a draft's writes follow their grants", () => {
  it("draws none of them for a role that can only read the register", async () => {
    open({ actions: {} });
    await row();
    expect(btn("Edit")).not.toBeInTheDocument();
    expect(btn("Post")).not.toBeInTheDocument();
    expect(btn("Delete")).not.toBeInTheDocument();
    expect(btn("New expense")).not.toBeInTheDocument();
  });

  it("draws all of them for a role that holds every action", async () => {
    open({ actions: { "MOD-77": ["create", "edit", "approve", "delete"] } });
    await row();
    expect(btn("Edit")).toBeInTheDocument();
    expect(btn("Delete")).toBeInTheDocument();
    // One exit for money: nothing here posts or creates a payment.
    expect(btn("Post")).not.toBeInTheDocument();
    expect(btn("New expense")).not.toBeInTheDocument();
  });

  it("draws each one for its own action and no other", async () => {
    // A clerk who may correct a draft is not the person who posts it to the ledger.
    open({ actions: { "MOD-77": ["edit"] } });
    await row();
    expect(btn("Edit")).toBeInTheDocument();
    expect(btn("Post")).not.toBeInTheDocument();
    expect(btn("Delete")).not.toBeInTheDocument();
  });

  it("is not satisfied by the same actions on another module", async () => {
    open({ actions: { "MOD-51": ["create", "edit", "approve", "delete"] } });
    await row();
    expect(btn("Edit")).not.toBeInTheDocument();
    expect(btn("Post")).not.toBeInTheDocument();
  });

  it("draws them for the CEO", async () => {
    open({ isCeo: true, actions: {} });
    await row();
    expect(btn("Edit")).toBeInTheDocument();
    expect(btn("Post")).not.toBeInTheDocument();
  });

  it("draws them when the server did not say: an API that predates `actions`", async () => {
    open({});
    await row();
    expect(btn("Delete")).toBeInTheDocument();
  });
});
