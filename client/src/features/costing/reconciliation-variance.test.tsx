/**
 * Variance Over Time: what the view must say, and to whom.
 *
 * 1. Every figure carries its file count, and too few files is said out loud:
 *    two files are not a trend.
 * 2. A lost margin names its cause, because the price and the spending are
 *    fixed by different people.
 * 3. Settled files that could not be compared are counted, never silently gone.
 * 4. A role that does not see margins is not offered the view, and a link to it
 *    opens the file sheet instead of a refusal.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { apiClientMock, renderScreen } from "@/test/screen-harness";

const auth = vi.hoisted(() => ({ hidden: [] as string[] }));
vi.mock("@/lib/api-client", async () => apiClientMock());
vi.mock("@/app/auth/auth-context", async (importOriginal) => {
  const { authContextMock } = await import("@/test/screen-harness");
  const mock = await authContextMock();
  const actual = await importOriginal<typeof import("@/app/auth/auth-context")>();
  return {
    ...actual,
    ...mock,
    useAuth: () => ({ ...mock.useAuth(), user: { ...mock.useAuth().user, hidden_fields: auth.hidden } }),
  };
});
vi.mock("@/components/ui/chart", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/components/ui/chart")>()),
  SeriesBars: () => <div data-testid="bars-chart" />,
}));

import { ReconciliationPage } from "./reconciliation";
import type { VarianceReport, VarianceTotals } from "@/lib/costing-api";

const sums = (over: Partial<VarianceTotals> = {}): VarianceTotals => ({
  files: 6, quoted: 1000000, budget: 800000, actual: 900000,
  planned_margin: 200000, planned_margin_percent: 20,
  actual_margin: 100000, actual_margin_percent: 10, overspend: 100000, ...over,
});
const none = sums({
  files: 0, quoted: 0, budget: 0, actual: 0, planned_margin: 0, planned_margin_percent: null,
  actual_margin: 0, actual_margin_percent: null, overspend: 0,
});
const report = (over: Partial<VarianceReport> = {}): VarianceReport => ({
  currency: "XAF", months: 12, settled: 8,
  left_out: { no_quotation: 2, no_rate: 0, no_costing: 0 },
  totals: sums(),
  by_month: [{ month: "2026-09", ...none }, { month: "2026-10", ...sums() }, { month: "2026-11", ...none }, { month: "2026-12", ...sums() }],
  by_service: [{ key: "s1", name_en: "Sea import", name_fr: "Import maritime", ...sums() }],
  by_client: [{ key: null, name_en: null, name_fr: null, ...sums() }],
  losses_total: 1,
  losses: [{
    dossier_id: "d1", ref: "IM-0001", title: null, client_name: "Acme", service_en: "Sea import", service_fr: null,
    settled_at: "2026-12-04T10:00:00Z", quoted: 500000, budget: 600000, actual: 590000,
    planned_margin: -100000, actual_margin: -90000, actual_margin_percent: -18, overspend: -10000, cause: "PRICE",
  }],
  ...over,
});

const open = (data: VarianceReport, path = "/costing/reconciliation?view=variance") =>
  renderScreen(<ReconciliationPage />, { routes: { "/costing/reconciliations/variance": data }, path });

describe("Variance Over Time", () => {
  beforeEach(() => { auth.hidden = []; });

  it("shows both margins with the number of files behind them", async () => {
    open(report());
    const table = await screen.findByRole("table", { name: "By Service" });
    const row = within(table).getByRole("rowheader", { name: "Sea import" }).closest("tr")!;
    expect(within(row).getByText("6")).toBeInTheDocument();
    expect(within(row).getByText("20%")).toBeInTheDocument();
    expect(within(row).getByText("10%")).toBeInTheDocument();
    expect(screen.queryByText(/too few to call a trend/i)).not.toBeInTheDocument();
  });

  it("says when there are too few files to call a trend", async () => {
    open(report({ totals: sums({ files: 2 }) }));
    expect(await screen.findByText(/too few to call a trend/i)).toBeInTheDocument();
  });

  it("counts the settled files it could not compare", async () => {
    open(report());
    expect(await screen.findByText("Settled files left out: 2 (no accepted quotation: 2).")).toBeInTheDocument();
  });

  it("names why a file lost money and opens its sheet", async () => {
    open(report());
    const table = await screen.findByRole("table", { name: "Files That Lost the Most" });
    expect(within(table).getByText("Priced Below Budget")).toBeInTheDocument();
    expect(within(table).getByRole("link", { name: "IM-0001" })).toHaveAttribute("href", "/costing/reconciliation?dossier=d1");
  });

  it("a gap month says so instead of showing 0%, and the empty months before the first file are left out", async () => {
    open(report());
    const table = await screen.findByRole("table", { name: "Margin by Month" });
    expect(within(table).getAllByText("No file settled")).toHaveLength(1);
    expect(within(table).getAllByRole("rowheader").map((r) => r.textContent)).toEqual(["Dec 26", "Nov 26", "Oct 26"]);
  });

  it("with nothing to compare, says what a file needs to count", async () => {
    open(report({ totals: none, losses: [], losses_total: 0 }));
    expect(await screen.findByText("No File to Compare Yet")).toBeInTheDocument();
    expect(screen.getByText(/has an accepted quotation/)).toBeInTheDocument();
  });

  it("is reached from the file sheet, and is one press away from it", async () => {
    const user = userEvent.setup();
    open(report(), "/costing/reconciliation");
    expect(await screen.findByText("Pick an operations file")).toBeInTheDocument();
    await user.click(screen.getByRole("radio", { name: "Variance Over Time" }));
    expect(await screen.findByRole("table", { name: "By Client" })).toBeInTheDocument();
    expect(screen.queryByText("Pick an operations file")).not.toBeInTheDocument();
  });

  it("is not offered to a role that does not see margins, link or not", async () => {
    auth.hidden = ["dossier.margin"];
    open(report());
    expect(await screen.findByText("Pick an operations file")).toBeInTheDocument();
    expect(screen.queryByRole("radio", { name: "Variance Over Time" })).not.toBeInTheDocument();
  });
});
