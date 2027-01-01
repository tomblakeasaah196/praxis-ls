/**
 * EACH RECORD SAYS ITS AMOUNT IN ITS OWN CURRENCY.
 *
 * Until 25/12/2026 the lists of payment requests, purchase orders, supplier
 * bills and loans printed XAF behind every figure: a request for 3,200 euros
 * read "3,200 XAF", beside an approval that said 2,099,062 XAF.
 */
import type * as React from "react";
import { describe, expect, it, vi } from "vitest";
import { screen, within } from "@testing-library/react";
import { apiClientMock, authContextMock, pageOf, renderScreen } from "@/test/screen-harness";

vi.mock("@/lib/api-client", async () => apiClientMock());
vi.mock("@/app/auth/auth-context", async () => authContextMock());

import { CashRequest360 } from "@/features/costing/cash-request-360";
import { CashRequestsPage } from "@/features/costing/pages";
import { PurchaseOrdersPage } from "@/features/procurement/purchase-orders";
import { SupplierInvoicesPage } from "@/features/procurement/supplier-invoices";
import { LoansPage } from "./financing/loans";
import { MyRequestsPage } from "@/features/workspace/my-requests";

const shown = async (ui: React.ReactElement, path: string, routes: Record<string, unknown>, says: string[]) => {
  renderScreen(ui, { path, routes });
  for (const text of says) expect((await screen.findAllByText(text)).length).toBeGreaterThan(0);
  expect(document.body.textContent).not.toMatch(/3,200(\.00)? XAF/);
};

describe("a record in euros", () => {
  it("is in euros on the list of payment requests", () =>
    shown(<CashRequestsPage />, "/payments/requests", {
      "/cash-requests": [{ cash_request_id: "cr-1", doc_number: "REG-1", status: "APPROVED", currency: "EUR", amount: 3200, total_budget: 3200 }],
    }, ["3,200.00 EUR"]));

  it("shows its payments with their cents, in the order they were made within a day", async () => {
    const payment = (id: string, at: string, amount: number, more = {}) => ({ cash_request_payment_id: id, amount, paid_on: "2026-12-25", created_at: `2026-12-25T${at}:00Z`, ...more });
    renderScreen(<CashRequest360 id="cr-1" />, {
      path: "/payments/requests/cr-1",
      routes: {
        "/cash-requests/cr-1": {
          cash_request_id: "cr-1", doc_number: "REG-1", status: "PARTIALLY_DISBURSED", category: "OVH", currency: "EUR", amount: 586.2, disbursed_amount: 500, lines: [],
          payments: [
            payment("a-second", "15:00", 200, { account_label: "Bank in francs", account_currency: "XAF", account_amount: 132000 }),
            payment("b-first", "09:00", 300, { account_label: "Bank in euros", account_currency: "EUR", account_amount: 300 }),
          ],
        },
      },
    });
    const list = (await screen.findByText("Left after it: 286.20 EUR")).closest("ul") as HTMLElement;
    const rows = within(list).getAllByRole("listitem").map((row) => row.textContent);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatch(/300\.00 EUR.*Left after it: 286\.20 EUR/);
    expect(rows[0]).not.toContain("XAF");
    expect(rows[1]).toMatch(/200\.00 EUR132,000 XAF.*Left after it: 86\.20 EUR/);
  });

  it("is in euros on the list of purchase orders, with what is requested, paid and left of it", () =>
    shown(<PurchaseOrdersPage />, "/procurement/purchase-orders", {
      "/purchase-orders": pageOf([
        { po_id: "po-1", ref: "PO-1", status: "ISSUED_LOCKED", currency: "EUR", total_ttc: 3200, total_ttc_xaf: 2099062, net_payable: 3100, money: { requested: 1000, paid: 50, left: 3050, to_request: 2100 } },
        { po_id: "po-2", ref: "PO-2", status: "ISSUED_LOCKED", currency: "XAF", total_ttc: 900000, total_ttc_xaf: 900000, net_payable: 900000 },
      ], { spend: 2999062 }),
    }, ["3,200.00 EUR", "3,100.00 EUR", "1,000.00 EUR", "50.00 EUR", "3,050.00 EUR", "2,999,062 XAF"]));

  it("names the orders its total leaves out, when their currency has no rate", () =>
    shown(<PurchaseOrdersPage />, "/procurement/purchase-orders", {
      "/purchase-orders": pageOf(
        [{ po_id: "po-3", ref: "PO-3", status: "ISSUED_LOCKED", currency: "NGN", total_ttc: 3200, total_ttc_xaf: null }],
        { spend: 0, unpriced: 1, unpriced_in: ["NGN"] },
      ),
    }, ["3,200.00 NGN", "0 XAF", "1 document(s) in NGN have no exchange rate to XAF for their date."]));

  it("is in euros on the list of supplier bills, with what is still to pay", () =>
    shown(<SupplierInvoicesPage />, "/payments/payables", {
      "/supplier-invoices": pageOf(
        [{ supplier_invoice_id: "si-1", ref: "SIN-1", status: "POSTED_LOCKED", currency: "EUR", amount_ttc: 3200, amount_paid: 200, owed: 3000, owed_xaf: 1967871 }],
        { posted: 1, owed: 1967871 },
      ),
    }, ["3,200.00 EUR", "200.00 EUR", "3,000.00 EUR", "1,967,871 XAF"]));

  it("is in euros on the list of loans", () =>
    shown(<LoansPage />, "/treasury/financing", {
      "/financing/summary": { we_owe: 2030187, owed_to_us: 0, guaranteed: 0, active_count: 1, lent_count: 0, awaiting_approval: { count: 0, amount: 0 }, next_payment: null, next_receipt: null, unconverted: [] },
      "/financing": [{
        debt_engagement_id: "d-1", party_name: "Example Bank", direction: "BORROWED", facility: "TERM_LOAN", interest_method: "NONE", status: "ACTIVE", currency: "EUR",
        principal: 3200, owed: { principal: 3095, interest: 0, total: 3095 }, next: { no: 3, due_on: "2026-01-15", payment: 105, status: "LATE" },
      }],
    }, ["3,200.00 EUR", "3,095.00 EUR", "105.00 EUR", "2,030,187 XAF"]));

  it("is in francs, at the rate it was paid out at, when a person holds cash in two currencies", () =>
    shown(<MyRequestsPage />, "/workspace/my-requests?view=advances", {
      "/regie/mine": [
        { regie_advance_id: "a-1", doc_number: "ADV-1", currency: "EUR", exchange_rate_to_xaf: 655.957, open_balance: 100 },
        { regie_advance_id: "a-2", doc_number: "ADV-2", currency: "XAF", exchange_rate_to_xaf: 1, open_balance: 40000 },
      ],
    }, ["100.00 EUR", "40,000 XAF", "105,596 XAF"]));
});
