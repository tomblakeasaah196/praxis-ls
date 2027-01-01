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

const money = { budget: 1000, paid_out: 700, spent: 400, left: 300, over_budget: false };
const file = (n: string) => ({ dossier_id: `d-${n}`, ref: `SLAS-OPS-${n}`, client_name: "Kribi Imports", budget: 1000, actual: 400, variance: 600, advance_received: 250, money });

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

describe("the money of one file (CST-26)", () => {
  const line = (n: number, over = {}) => ({
    costing_line_id: `l-${n}`, line_no: n, label: `Charge ${n}`, item_label_en: `Charge ${n}`, item_label_fr: null, container_type_code: null, container_type_en: null,
    container_type_fr: null, is_disbursement: false, budget: 1000, paid_out: 700, spent: 400, left: 300, document_count: 0, ...over,
  });
  const one = {
    dossier_id: "d-001", ref: "SLAS-OPS-001", client_name: "Kribi Imports", currency: "XAF", totals: { budget: 1500, paid_out: 1900, spent: 800, left: -400, over_budget: false },
    outside: { paid_out: 0, spent: 75 }, received: 400, applied: 100, lines: [line(1), line(2, { budget: 500, paid_out: 1200, spent: 400, left: -700 })],
  };
  const routes = {
    "/cost-tracking/portfolio": registerOf([file("001")]),
    "/cost-tracking/matrix": { items: [], rows: [{ ...file("001"), cells: {}, total_spend: 400, total_balance: 150 }] },
    "/cost-tracking/kpis": { files_tracked: 1, over_budget: 0, total_advance_received: 250, money: { ...money, over_budget: 0 } },
    "/cost-tracking/dossier/d-001/money": one,
    "/cost-tracking/dossier/d-001": [],
    "/operations": [{ dossier_id: "d-001", ref: "SLAS-OPS-001", client_name: "Kribi Imports" }],
  };
  const headings = () => screen.getAllByRole("columnheader").map((h) => h.textContent);

  it("shows budget, paid out, spent and left of every file, and a click on a row opens it", async () => {
    const user = userEvent.setup();
    renderScreen(<CostTrackingPage />, { path: "/costing/cost-tracking", routes });
    await screen.findAllByText("SLAS-OPS-001");
    expect(headings().slice(0, 7)).toEqual(["File", "Client", "Budget", "Paid Out", "Spent", "Left", "Received from the Client"]);
    // The picker is there before any file is chosen, and the word "advance" is not.
    expect(screen.getByLabelText("Operations File")).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/advance/i);

    await user.click(screen.getAllByRole("button", { name: /SLAS-OPS-001/ })[0]);
    const row = (await screen.findAllByText("Charge 2")).map((e) => e.closest("tr")).find(Boolean)!;
    expect(within(row).getAllByRole("cell").map((c) => c.textContent!.replace(/\s/g, " "))).toEqual(["Charge 2", "500 XAF", "1,200 XAF", "400 XAF", "-700 XAF"]);
    expect(headings()).toEqual(["Charge", "Budget", "Paid Out", "Spent", "Left"]);
  });

  it("says what the client gave on a line of its own, and what is on no budget line", async () => {
    renderScreen(<CostTrackingPage />, { path: "/costing/cost-tracking?dossier=d-001", routes });
    await screen.findAllByText("Charge 1");
    const words = document.body.textContent!.replace(/\s/g, " ");
    expect(words).toContain("Received from the Client400 XAF100 XAF already deducted on invoices · covers 50% of what was spent");
    expect(words).toContain("75 XAF was spent on no line of the budget.");
    expect(screen.getByRole("link", { name: "Open Budget Reconciliation" })).toHaveAttribute("href", "/costing/reconciliation?dossier=d-001");
  });

  it("keeps the file's figures above its recorded costs, and goes back to all files", async () => {
    const user = userEvent.setup();
    renderScreen(<CostTrackingPage />, { path: "/costing/cost-tracking?dossier=d-001", routes });
    await screen.findAllByText("Charge 1");
    await user.click(screen.getByRole("radio", { name: "Costs Recorded" }));
    expect(await screen.findByText("No cost entries")).toBeInTheDocument();
    expect(screen.getAllByText("Paid Out").length).toBeGreaterThan(0);
    await user.click(screen.getByRole("button", { name: /Change|Clear/ }));
    expect((await screen.findAllByText("SLAS-OPS-001")).length).toBeGreaterThan(0);
    expect(screen.queryByText("No cost entries")).toBeNull();
  });

  it("says a file has no approved costing, instead of a budget of nothing", async () => {
    renderScreen(<CostTrackingPage />, {
      path: "/costing/cost-tracking?dossier=d-001",
      routes: { ...routes, "/cost-tracking/dossier/d-001/money": { ...one, lines: [], outside: { paid_out: 300, spent: 0 }, totals: { budget: null, paid_out: 300, spent: 0, left: null, over_budget: false } } },
    });
    expect((await screen.findAllByText("No approved costing yet")).length).toBe(3);
  });
});
