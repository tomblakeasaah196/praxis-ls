/**
 * COSTING OFFERS EACH STEP ONLY TO THE ROLE THAT HOLDS ITS GRANT.
 *
 * Budget Reconciliation (MOD-76) is prepared by Operations and settled by
 * Finance, and the routes say so: `submit` is `edit`, `settle` and `reject`
 * (Send back) are `validate`, the statement and sending it are `export`. The
 * sheet drew Settle and Send back for anybody who could open it (access
 * sweep, 08/12/2026).
 *
 * A cash request's "Import Costing" is `POST /cash-requests/:id/import-costing`,
 * MOD-49 `edit`, and the row drew it for a role that could only read.
 */
import type * as React from "react";
import { describe, it, expect, vi } from "vitest";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { apiClientMock, authContextMock, renderScreen } from "@/test/screen-harness";
import { ShellContext } from "@/app/layout/shell-context";
import { EMPTY_SHELL_PREFS } from "@/lib/preferences";

// Hoisted above every import below, which is why the screens are imported after.
vi.mock("@/lib/api-client", async () => apiClientMock());
vi.mock("@/app/auth/auth-context", async () => authContextMock());
// Recharts is jsdom's enemy; reconciliation.test.tsx explains the seam.
vi.mock("@/components/ui/chart", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/components/ui/chart")>();
  return {
    ...actual,
    SeriesBars: () => <div data-testid="bars-chart" />,
    Waterfall: () => <div data-testid="waterfall-chart" />,
    Trend: () => <div data-testid="trend-chart" />,
  };
});

import { ReconciliationPage } from "./reconciliation";
import { CashRequestsPage } from "./pages";

type Who = string[] | "ceo" | "unknown";

function open(ui: React.ReactElement, moduleKey: string, actions: Who, path: string, routes: Record<string, unknown>) {
  return renderScreen(
    <ShellContext.Provider
      value={{
        access: {
          modules: [moduleKey],
          groups: [],
          byGroup: {},
          isCeo: actions === "ceo",
          version: "v",
          ...(Array.isArray(actions) ? { actions: { [moduleKey]: actions } } : {}),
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
    </ShellContext.Provider>,
    { path, routes },
  );
}

/* ── Budget Reconciliation ─────────────────────────────────────────────── */

const DOSSIER = "d-1";
const LINE = {
  costing_line_id: "cl-1", line_id: null, line_no: 1, label: "Port Charges",
  item_code: "PORT_CHARGES", is_disbursement: true, qty: 1, unit_cost: 100000,
  net: 100000, vat: 19250, budget_ttc: 119250, committed: 119250, pending: 0,
  disbursed: 119250, actual_ttc: 119250, actual_source: "DERIVED", variance: 0,
  returned_amount: 0, outstanding: 0, justification_required: false,
  document_count: 0, funded: true, over_budget: false, reason_required: false,
  reason_missing: false, proof_missing: false, documents: [],
};
const sheet = (status: string) => ({
  dossier_id: DOSSIER,
  reconciliation_id: "r-1",
  status,
  revision: 1,
  can_reconcile: true,
  blocked_reason: null,
  lines: [LINE],
  documents: [],
  allowance: { amount: 1000 },
  blockers: [],
  totals: {
    budget_ttc: 119250, committed: 119250, disbursed: 119250, actual_ttc: 119250,
    returned: 0, outstanding: 0, variance: 0, lines: 1, lines_over_budget: 0,
    reasons_missing: 0, proofs_missing: 0, actual_ht: 100000, margin_ht: null,
  },
  grades: {
    execution: { key: "PENDING", label: "Awaiting inputs", percent: null },
    accountability: { key: "ACCOUNTED", label: "Fully accounted for", amount: 0 },
    margin: { key: "NO_QUOTE", label: "No accepted quotation", percent: null },
  },
});

async function reconButtons(status: string, actions: Who) {
  const { unmount } = open(<ReconciliationPage />, "MOD-76", actions, `/costing/reconciliation?dossier=${DOSSIER}`, {
    "/operations": [{ dossier_id: DOSSIER, ref: "SLAS-OPS-2026-0117" }],
    [`/costing/reconciliations/${DOSSIER}`]: sheet(status),
  });
  await screen.findAllByText("Port Charges");
  const names = screen.queryAllByRole("button").map((b) => b.textContent?.trim() || "");
  // And what waits behind the three dots.
  await userEvent.click(screen.getByRole("button", { name: "Reconciliation actions" }));
  names.push(...(await screen.findAllByRole("menuitem")).map((i) => i.textContent?.trim() || ""));
  unmount();
  return names;
}

describe("Budget Reconciliation: each step asks for its own MOD-76 grant", () => {
  it("Finance (`validate`) settles and sends back", async () => {
    const names = await reconButtons("SUBMITTED", ["validate"]);
    expect(names).toEqual(expect.arrayContaining(["Settle", "Send Back"]));
  });

  it("A ROLE THAT CAN ONLY READ IS OFFERED NO STEP AND NO STATEMENT", async () => {
    const submitted = await reconButtons("SUBMITTED", []);
    expect(submitted).not.toEqual(expect.arrayContaining(["Settle"]));
    expect(submitted).not.toEqual(expect.arrayContaining(["Send Back"]));
    expect(submitted).not.toEqual(expect.arrayContaining(["Statement…"]));
    expect(submitted).not.toEqual(expect.arrayContaining(["Send…"]));
    expect(submitted).toEqual(expect.arrayContaining(["Full View"]));
    const open = await reconButtons("OPEN", []);
    expect(open).not.toEqual(expect.arrayContaining(["Submit to Finance"]));
  });

  it("Operations (`edit`) submits, and does not settle", async () => {
    expect(await reconButtons("OPEN", ["edit"])).toEqual(expect.arrayContaining(["Submit to Finance"]));
    expect(await reconButtons("SUBMITTED", ["edit"])).not.toEqual(expect.arrayContaining(["Settle"]));
  });

  it("`export` draws the statement and its sending, and nothing else", async () => {
    const names = await reconButtons("SUBMITTED", ["export"]);
    expect(names).toEqual(expect.arrayContaining(["Statement…", "Send…"]));
    expect(names).not.toEqual(expect.arrayContaining(["Settle"]));
  });

  it("the CEO, and an answer with no `actions`, are offered every step", async () => {
    for (const who of ["ceo", "unknown"] as const) {
      expect(await reconButtons("SUBMITTED", who)).toEqual(
        expect.arrayContaining(["Settle", "Send Back", "Statement…", "Send…"]),
      );
    }
  });
});

/* ── Cash requests: Import costing ─────────────────────────────────────── */

const REQUESTS = [{ cash_request_id: "cr-00000001", doc_number: "CR-1", status: "DRAFT", total_budget: 1000 }];

async function rowButtons(actions: Who) {
  const { unmount } = open(<CashRequestsPage />, "MOD-49", actions, "/payments/requests", {
    "/cash-requests": REQUESTS,
  });
  const cell = (await screen.findAllByText("CR-1"))[0];
  const row = (cell.closest("tr") ?? cell.closest("li") ?? cell.closest("[role=row]")) as HTMLElement;
  const names = within(row).queryAllByRole("button").map((b) => b.textContent?.trim() || "");
  unmount();
  return names;
}

describe("Cash requests: Import costing follows MOD-49 edit", () => {
  it("draws it for a role that may edit", async () => {
    expect(await rowButtons(["edit"])).toEqual(expect.arrayContaining(["Import Costing"]));
  });

  it("DOES NOT DRAW IT for a role that can only read", async () => {
    const names = await rowButtons([]);
    expect(names).not.toEqual(expect.arrayContaining(["Import Costing"]));
    expect(names).toEqual(expect.arrayContaining(["View"]));
  });

  it("is not satisfied by `create`", async () => {
    expect(await rowButtons(["create"])).not.toEqual(expect.arrayContaining(["Import Costing"]));
  });
});
