/**
 * A FINANCE ROW OFFERS ONLY WHAT THE ROLE MAY DO TO IT.
 *
 * One real screen, end to end: Outflows (was Office Expenses). The report is
 * read-only; its one write is Finance moving a line to another family, which
 * the server guards as `POST /outflows/lines/:lineKey/reclassify` on MOD-77
 * `edit`. A role that can only read the report opens a line and sees its
 * facts, without the form. Nothing here creates or posts a payment (one exit
 * for money): Disburse is a link to the requests waiting to be paid.
 *
 * The rest of the finance sweep (assets, credit notes, debt, invoices,
 * journals, proformas, receivables, the Tax Center, the chart of accounts)
 * uses the same `useCan` predicate; this pins that a screen is wired to it.
 */
import { describe, it, expect, vi } from "vitest";
import { screen, fireEvent } from "@testing-library/react";
import { apiClientMock, authContextMock, renderScreen } from "@/test/screen-harness";
import { ShellContext } from "@/app/layout/shell-context";
import { EMPTY_SHELL_PREFS } from "@/lib/preferences";
import type { NavAccess } from "@/lib/nav-access";

// Hoisted above every import below, which is why the screen is imported after.
vi.mock("@/lib/api-client", async () => apiClientMock());
vi.mock("@/app/auth/auth-context", async () => authContextMock());

import { OutflowsPage } from "./outflows";

const ROW = {
  row_id: "pay:p-1:l-1",
  line_key: "line:00000000-0000-4000-8000-000000000001",
  kind: "PAYMENT",
  date: "2026-12-01",
  amount: 250000,
  entry_id: "je-1",
  account_code: "622100",
  source_kind: "MANUAL_ADMIN",
  origin: null,
  dossier_id: null,
  dossier_ref: null,
  cash_request_id: "cr-1",
  doc_number: "DD-2026-0001",
  payee: "Landlord",
  description: "Office rent December",
  treasury_account_label: "Main bank",
  is_recoverable: false,
  passed_through_vat: 0,
  family: "ADMINISTRATIVE",
  sub_family: "RENT_UTILITIES",
  derived_family: "ADMINISTRATIVE",
  derived_sub_family: "RENT_UTILITIES",
  basis: "Office running cost",
  override: null,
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
      <OutflowsPage />
    </ShellContext.Provider>,
    {
      path: "/payments/outflows",
      routes: {
        "/outflows/summary": {
          period: { from: "2026-01-01", to: "2026-12-17" },
          kpis: {},
          total: 0,
          by_family: [],
          by_month: [],
          top_payees: [],
        },
        "/outflows/reconciliation": { period: {}, sections: [] },
        "/outflows": { period: {}, count: 1, total: 250000, rows: [ROW] },
      },
    },
  );
}

// A list renders a row twice (the table, and the cards a phone reads), so
// every query here counts rather than expecting one.
const openLine = async () => {
  const hits = await screen.findAllByText("Office rent December");
  fireEvent.click(hits[0]);
  await screen.findByRole("dialog");
};
const btn = (name: string) => screen.queryAllByRole("button", { name })[0] ?? null;

describe("Outflows: a line's reclassification follows its grant", () => {
  it("does not offer Disburse to a role that cannot open Payment Requests", async () => {
    open({ actions: { "MOD-77": ["view"] } });
    await screen.findAllByText("Office rent December");
    expect(screen.queryAllByRole("link", { name: "Disburse" })).toHaveLength(0);
  });

  it("shows a reader the line without the form", async () => {
    open({ actions: { "MOD-77": ["view"] } });
    await openLine();
    expect(btn("Reclassify")).not.toBeInTheDocument();
  });

  it("offers Finance with the edit grant the form", async () => {
    open({ actions: { "MOD-77": ["view", "edit"] } });
    await openLine();
    expect(btn("Reclassify")).toBeInTheDocument();
  });

  it("is not satisfied by the same action on another module", async () => {
    open({ actions: { "MOD-51": ["create", "edit", "approve", "delete"] } });
    await openLine();
    expect(btn("Reclassify")).not.toBeInTheDocument();
  });

  it("offers it to the CEO", async () => {
    open({ isCeo: true, actions: {} });
    await openLine();
    expect(btn("Reclassify")).toBeInTheDocument();
  });

  it("never offers a way to create or post a payment", async () => {
    // Disburse opens Payment Requests (MOD-49), so it is offered to a role
    // that can open them.
    open({
      modules: ["MOD-77", "MOD-49"],
      actions: { "MOD-77": ["create", "edit", "approve", "delete"] },
    });
    await screen.findAllByText("Office rent December");
    expect(btn("New expense")).not.toBeInTheDocument();
    expect(btn("Post")).not.toBeInTheDocument();
    expect(screen.queryAllByRole("link", { name: "Disburse" })[0]).toHaveAttribute(
      "href",
      "/payments/requests?stage=to-disburse",
    );
  });
});
