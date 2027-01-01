/**
 * What our quotations earn, on the two screens that say it (owner, 23/12/2026).
 *
 * 1. Margins shows totals only: no quotation number anywhere on it.
 * 2. One currency at a time, on both screens: francs and euros never add up.
 * 3. A margin that reads too high, because a charge has no cost, says so.
 * 4. The Quotations list shows Cost, Margin and their totals only when the
 *    server sent them; a role that may not see margins sees the list as before.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useLocation } from "react-router-dom";
import { authContextMock, renderScreen } from "@/test/screen-harness";
import { money } from "@/lib/format";

const net = vi.hoisted(() => ({ calls: [] as string[], report: null as unknown, page: { data: [] as unknown[], total: 0, meta: null as unknown } }));

vi.mock("@/lib/api-client", async () => {
  const actual = await vi.importActual<typeof import("@/lib/api-client")>("@/lib/api-client");
  const tenant = async (path: string) => {
    net.calls.push(path);
    if (path.startsWith("/quotations/refusals")) return { months: 12, since: "2026-02-01", refused: 0, money_visible: true, reasons: [] };
    return path.startsWith("/quotations/margins") ? net.report : [];
  };
  return {
    ...actual,
    tenant,
    api: tenant,
    tenantPaged: async (path: string) => {
      net.calls.push(path);
      return { ...net.page, limit: 50, offset: 0, hasMore: false };
    },
  };
});
vi.mock("@/app/auth/auth-context", async () => authContextMock());
vi.mock("@/components/ui/chart", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/components/ui/chart")>()),
  SeriesBars: ({ data }: { data: { label: string }[] }) => <div data-testid="bars">{data.map((d) => d.label).join("|")}</div>,
}));

import type { QuotationMarginReport } from "@/lib/quotation-api";
import { MarginsPage } from "./margins";
import { QuotationsPage } from "./quotations";

const sums = (over = {}) => ({ quotations: 4, price: 1_000_000, cost: 900_000, margin: 100_000, percent: 10, uncosted: 0, ...over });
const none = sums({ quotations: 0, price: 0, cost: 0, margin: 0, percent: null });
const report = (over: Partial<QuotationMarginReport> = {}): QuotationMarginReport => ({
  currency: "XAF",
  currencies: [{ currency: "XAF", quotations: 4 }],
  months: 12,
  status: null,
  totals: sums(),
  by_status: [{ status: "SENT", ...sums() }],
  by_month: [{ month: "2026-10", ...none }, { month: "2026-11", ...sums() }, { month: "2026-12", ...none }],
  by_service: [
    { key: "s1", name_en: "Sea import", name_fr: "Import maritime", ...sums({ margin: -50_000, percent: -5 }) },
    { key: null, name_en: null, name_fr: null, ...sums() },
  ],
  by_client: [{ key: "c1", name_en: "Acme", name_fr: "Acme", ...sums() }],
  ...over,
});

beforeEach(() => {
  net.calls.length = 0;
  net.report = report();
  net.page = { data: [], total: 0, meta: null };
});

describe("Sales & CRM, Margins", () => {
  const open = () => renderScreen(<MarginsPage />, { path: "/sales/margins" });

  it("adds up by status, month, service and client", async () => {
    open();
    const service = await screen.findByRole("table", { name: "By Service" });
    const row = within(service).getByRole("rowheader", { name: "Sea import" }).closest("tr")!;
    expect(within(row).getByText("-5%")).toBeInTheDocument();
    expect(within(service).getByRole("rowheader", { name: "No service recorded" })).toBeInTheDocument();
    for (const name of ["By Status", "By Month", "By Client"]) expect(screen.getByRole("table", { name })).toBeInTheDocument();
    expect(screen.getByText("Every charge has its cost.")).toBeInTheDocument();
  });

  it("starts at the first month with a quotation, and keeps an empty one after it", async () => {
    open();
    const month = await screen.findByRole("table", { name: "By Month" });
    expect(within(month).getAllByRole("rowheader")).toHaveLength(2);
    expect(within(month).getByText("No quotation")).toBeInTheDocument();
    expect(screen.getByTestId("bars").textContent?.split("|")).toHaveLength(2);
  });

  it("says when a margin reads too high", async () => {
    net.report = report({ totals: sums({ uncosted: 3 }) });
    open();
    expect(await screen.findByText("Quotations with a charge that has no cost, so their margin reads too high: 3.")).toBeInTheDocument();
  });

  it("asks the server for the period, the status and the currency picked", async () => {
    net.report = report({ currencies: [{ currency: "XAF", quotations: 4 }, { currency: "EUR", quotations: 1 }] });
    open();
    await screen.findByRole("table", { name: "By Service" });
    await userEvent.click(screen.getByRole("radio", { name: "6 Months" }));
    await userEvent.click(await screen.findByRole("radio", { name: "Accepted" }));
    await userEvent.click(await screen.findByRole("radio", { name: "EUR" }));
    const last = new URLSearchParams(net.calls.filter((c) => c.startsWith("/quotations/margins")).at(-1)!.split("?")[1]);
    expect(Object.fromEntries(last)).toEqual({ months: "6", status: "ACCEPTED", currency: "EUR" });
    // One status picked: the table that lists the statuses has nothing to say.
    expect(screen.queryByRole("table", { name: "By Status" })).toBeNull();
  });

  it("nothing quoted offers the way to the quotations", async () => {
    net.report = report({ totals: none });
    open();
    expect(await screen.findByText("No Quotation to Add Up")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open Quotations" })).toHaveAttribute("href", "/sales/quotations");
  });
});

describe("the Quotations list", () => {
  const row = (over = {}) => ({ quotation_id: "q1", doc_number: "QT-1", version: 1, status: "SENT", currency: "XAF", client_name: "Acme", total_ttc: 1_192_500, ...over });
  const open = () => renderScreen(<QuotationsPage />, { path: "/sales/quotations" });

  it("shows cost, margin and their totals to a role that may see them", async () => {
    net.page = {
      data: [row({ figures: { price: 1_000_000, cost: 1_200_000, margin: -200_000, percent: -20, uncosted: 1 } })],
      total: 1,
      meta: { money_visible: true, margin_visible: true, totals: [{ currency: "XAF", ...sums() }, { currency: "EUR", ...sums({ price: 77, margin: 7 }) }] },
    };
    open();
    const table = await screen.findByRole("table");
    for (const name of ["Cost", "Margin", "Margin %"]) expect(within(table).getByRole("columnheader", { name })).toBeInTheDocument();
    expect(within(table).getByText(money(1_200_000, "XAF"))).toBeInTheDocument();
    expect(within(table).getByText("-20%")).toBeInTheDocument();
    expect(within(table).getByText("Costs missing")).toBeInTheDocument();
    expect(screen.getByText(money(900_000, "XAF"))).toBeInTheDocument();
    expect(screen.queryByText(money(77, "EUR"))).toBeNull();
    await userEvent.click(screen.getByRole("radio", { name: "EUR" }));
    expect(screen.getByText(money(77, "EUR"))).toBeInTheDocument();
  });

  // A row opens a page, so the list behind it is gone: what it was narrowed to is
  // in the address, where the link of the quotation and the Back arrow find it.
  it("keeps its search, its status and its page in the address", async () => {
    net.page = { data: [row()], total: 120, meta: { money_visible: true } };
    const at = () => screen.getByTestId("at").textContent;
    const Where = () => {
      const { pathname, search } = useLocation();
      return <output data-testid="at">{pathname + search}</output>;
    };
    renderScreen(<><QuotationsPage /><Where /></>, { path: "/sales/quotations?q=acme&status=SENT&list_page=2" });
    const asked = () => Object.fromEntries(new URLSearchParams(net.calls.filter((c) => c.startsWith("/quotations?")).at(-1)!.split("?")[1]));
    await screen.findByRole("table");
    expect(asked()).toMatchObject({ q: "acme", status: "SENT", offset: "50" });
    expect(screen.getByRole("searchbox", { name: "Search quotations" })).toHaveValue("acme");
    await userEvent.click(screen.getByRole("button", { name: /next/i }));
    await waitFor(() => expect(at()).toBe("/sales/quotations?q=acme&status=SENT&list_page=3"));
    // Another question starts on its first page.
    await userEvent.click(screen.getByRole("radio", { name: "Declined" }));
    await waitFor(() => expect(asked()).toMatchObject({ status: "REJECTED", offset: "0" }));
    expect(at()).toBe("/sales/quotations?q=acme&status=REJECTED");
  });

  it("is the list it always was for one that may not", async () => {
    net.page = { data: [row({ figures: null })], total: 1, meta: { money_visible: true, margin_visible: false, totals: null } };
    open();
    const table = await screen.findByRole("table");
    expect(within(table).getByText(money(1_192_500, "XAF"))).toBeInTheDocument();
    for (const name of ["Cost", "Margin", "Margin %"]) expect(within(table).queryByRole("columnheader", { name })).toBeNull();
    expect(screen.queryByText("Before VAT")).toBeNull();
  });
});
