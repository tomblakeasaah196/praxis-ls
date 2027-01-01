/**
 * Why clients decline, on the Quotations page (QUO-12).
 *
 * 1. The summary is there under Declined, and under nothing else.
 * 2. Each reason is counted with its amounts, one per currency.
 * 3. Pressing a reason lists its quotations, over the same months, each with
 *    its client and what they wrote. Pressing it again shows them all.
 * 4. Another status takes the reason off.
 * 5. A role that may not see money reads the counts.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { axe } from "jest-axe";
import { useLocation } from "react-router-dom";
import { authContextMock, renderScreen } from "@/test/screen-harness";
import { money } from "@/lib/format";

const net = vi.hoisted(() => ({ calls: [] as string[], report: null as unknown, rows: [] as unknown[] }));
vi.mock("@/lib/api-client", async () => {
  const actual = await vi.importActual<typeof import("@/lib/api-client")>("@/lib/api-client");
  const tenant = async (path: string) => {
    net.calls.push(path);
    return path.startsWith("/quotations/refusals") ? net.report : [];
  };
  return {
    ...actual,
    tenant,
    api: tenant,
    tenantPaged: async (path: string) => {
      net.calls.push(path);
      return { data: net.rows, total: net.rows.length, limit: 50, offset: 0, hasMore: false, meta: { money_visible: true } };
    },
  };
});
vi.mock("@/app/auth/auth-context", async () => authContextMock());

import { QuotationsPage } from "./quotations";

const reason = (reason_code: string | null, label_en: string | null, quotations: number, amounts: unknown = []) => ({ reason_code, label_en, label_fr: label_en && `${label_en} (fr)`, quotations, amounts });
const REPORT = {
  months: 12, since: "2026-02-01", refused: 4, money_visible: true,
  reasons: [
    reason("QUOTATION_PRICE", "The price is too high", 3, [{ currency: "XAF", total: 1_500_000 }, { currency: "EUR", total: 900 }]),
    reason("QUOTATION_DATES", "The dates do not suit us", 0),
    reason(null, null, 1, [{ currency: "XAF", total: 20_000 }]),
  ],
};
const ROW = {
  quotation_id: "q1", doc_number: "QT-1", version: 1, status: "REJECTED", currency: "XAF", client_name: "Probe SARL", total_ttc: 500_000, figures: null,
  answered_at: "2026-12-18T09:00:00Z", decline: { label_en: "The price is too high", label_fr: "Le prix est trop élevé", note: "10 % more than last year" },
};

const Where = () => {
  const { pathname, search } = useLocation();
  return <output data-testid="at">{pathname + search}</output>;
};
const open = (path: string) => renderScreen(<><QuotationsPage /><Where /></>, { path });
const at = () => screen.getByTestId("at").textContent;
const asked = () => Object.fromEntries(new URLSearchParams(net.calls.filter((c) => c.startsWith("/quotations?")).at(-1)!.split("?")[1]));
const line = (name: RegExp) => screen.findByRole("button", { name });

beforeEach(() => {
  net.calls.length = 0;
  net.report = REPORT;
  net.rows = [ROW];
});

describe("why clients decline", () => {
  it("stands above the declined quotations, and above no others", async () => {
    open("/sales/quotations?status=SENT");
    await screen.findByRole("table");
    expect(screen.queryByText("Why Clients Decline")).toBeNull();
    expect(net.calls.some((c) => c.includes("refusals"))).toBe(false);
    await userEvent.click(screen.getByRole("radio", { name: "Declined" }));
    expect(await screen.findByRole("heading", { name: "Why Clients Decline" })).toBeInTheDocument();
    expect(net.calls).toContain("/quotations/refusals?months=12");
  });

  it("counts each reason with what it lost, one amount per currency, and a refusal that gave none", async () => {
    open("/sales/quotations?status=REJECTED");
    const price = await line(/The price is too high/);
    expect(price).toHaveTextContent("3");
    expect(price).toHaveTextContent(`${money(1_500_000, "XAF")} · ${money(900, "EUR")}`);
    expect(await line(/No reason recorded/)).toHaveTextContent(money(20_000, "XAF"));
    expect(await line(/The dates do not suit us/)).toBeDisabled();
  });

  it("each declined quotation says its client, the day, the reason and what was written", async () => {
    open("/sales/quotations?status=REJECTED");
    const table = await screen.findByRole("table");
    for (const name of ["Declined On", "Reason Given"]) expect(within(table).getByRole("columnheader", { name: new RegExp(name) })).toBeInTheDocument();
    for (const said of ["Probe SARL", "The price is too high", "10 % more than last year"]) expect(within(table).getByText(said)).toBeInTheDocument();
  });

  it("a reason pressed lists its quotations over the same months, and pressed again shows them all", async () => {
    open("/sales/quotations?status=REJECTED");
    expect(await line(/The price is too high/)).toHaveAttribute("aria-pressed", "false");
    expect(asked()).not.toHaveProperty("reason");
    await userEvent.click(await line(/The price is too high/));
    await waitFor(() => expect(asked()).toMatchObject({ status: "REJECTED", reason: "QUOTATION_PRICE", months: "12" }));
    expect(await line(/The price is too high/)).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText("The list shows the quotations declined for “The price is too high” in the last 12 months.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("radio", { name: "3 Months" }));
    await waitFor(() => expect(asked()).toMatchObject({ reason: "QUOTATION_PRICE", months: "3" }));
    expect(net.calls).toContain("/quotations/refusals?months=3");
    await userEvent.click(screen.getByRole("button", { name: "Show All Declined" }));
    await waitFor(() => expect(asked()).not.toHaveProperty("reason"));
    expect(at()).toBe("/sales/quotations?status=REJECTED&months=3");
  });

  it("a period there is not, left in a link, is a year everywhere", async () => {
    open("/sales/quotations?status=REJECTED&reason=NONE&months=7");
    expect(await screen.findByText("The list shows the quotations declined with no reason recorded, in the last 12 months.")).toBeInTheDocument();
    expect(net.calls).toContain("/quotations/refusals?months=12");
    expect(asked()).toMatchObject({ reason: "NONE", months: "12" });
  });

  it("another status takes the reason off, and one left in a link is not asked", async () => {
    open("/sales/quotations?status=REJECTED&reason=NONE&months=6");
    await line(/No reason recorded/);
    await waitFor(() => expect(asked()).toMatchObject({ reason: "NONE", months: "6" }));
    await userEvent.click(screen.getByRole("radio", { name: "Sent" }));
    await waitFor(() => expect(asked()).toMatchObject({ status: "SENT" }));
    expect(asked()).not.toHaveProperty("reason");
    expect(at()).toBe("/sales/quotations?status=SENT");
  });

  it("counts without an amount for a role that may not see money", async () => {
    net.report = { ...REPORT, money_visible: false, reasons: REPORT.reasons.map((r) => ({ ...r, amounts: null })) };
    open("/sales/quotations?status=REJECTED");
    const price = await line(/The price is too high/);
    expect(price).toHaveTextContent(/^The price is too high3$/);
  });

  it("says so when nothing was declined in the period", async () => {
    net.report = { ...REPORT, refused: 0, reasons: [] };
    open("/sales/quotations?status=REJECTED");
    expect(await screen.findByText("No quotation was declined in this period.")).toBeInTheDocument();
  });

  it("reads without a fault to a screen reader", async () => {
    const { container } = open("/sales/quotations?status=REJECTED&reason=QUOTATION_PRICE");
    await line(/The price is too high/);
    await screen.findByRole("table");
    expect(await axe(container)).toHaveNoViolations();
  });
});
