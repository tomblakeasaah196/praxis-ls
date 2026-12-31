/**
 * Cost Tracking lists every file, fifty at a time (30/12/2026). The sheet and
 * the master ledger stopped at the fifty newest, and so did the ledger's export.
 */
import { describe, expect, it, vi } from "vitest";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { apiClientMock, authContextMock, many, registerOf, renderScreen } from "@/test/screen-harness";

vi.mock("@/lib/api-client", async () => apiClientMock());
vi.mock("@/app/auth/auth-context", async () => authContextMock());

const saved = vi.hoisted(() => ({ rows: [] as unknown[] }));
vi.mock("@/lib/export-csv", () => ({ exportCsv: (o: { rows: unknown[] }) => (saved.rows = o.rows) }));

import { CostTrackingPage } from "./pages";

const file = (n: string) => ({ dossier_id: `d-${n}`, ref: `SLAS-OPS-${n}`, client_name: "Kribi Imports", budget: 1000, actual: 400, variance: 600 });

describe("the cost sheet of all files", () => {
  it("reaches the oldest file", async () => {
    const user = userEvent.setup();
    renderScreen(<CostTrackingPage />, { path: "/costing/tracking", routes: { "/cost-tracking/portfolio": registerOf(many(61, file)) } });
    expect((await screen.findAllByText("SLAS-OPS-050")).length).toBeGreaterThan(0);
    expect(screen.queryByText("SLAS-OPS-051")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Load More" }));
    expect((await screen.findAllByText("SLAS-OPS-061")).length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: "Load More" })).toBeNull();
  });

  it("draws the master ledger fifty files at a time, and exports them all", async () => {
    const user = userEvent.setup();
    const rows = many(61, (n) => ({ ...file(n), cells: { OTHER: 400 }, total_spend: 400, advance_received: 0, total_balance: 400 }));
    renderScreen(<CostTrackingPage />, {
      path: "/costing/tracking",
      routes: { "/cost-tracking/portfolio": [], "/cost-tracking/matrix": { items: [{ dictionary_item_id: null, code: "OTHER", label: "Uncategorised" }], rows } },
    });
    const ledger = (await screen.findByText("SLAS-OPS-050")).closest("table")!;
    expect(within(ledger).queryByText("SLAS-OPS-051")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Export" }));
    expect(saved.rows).toHaveLength(61);
    await user.click(screen.getByRole("button", { name: "Load More" }));
    expect(within(ledger).getByText("SLAS-OPS-061")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Load More" })).toBeNull();
  });

  it("says nothing is tracked yet, with no button, on an empty sheet", async () => {
    renderScreen(<CostTrackingPage />, { path: "/costing/tracking", routes: { "/cost-tracking/portfolio": [] } });
    expect((await screen.findAllByText("Nothing tracked yet")).length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: "Load More" })).toBeNull();
  });
});
