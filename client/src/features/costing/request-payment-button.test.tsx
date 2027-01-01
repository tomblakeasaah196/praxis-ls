/**
 * A payment request that prepared itself, as the screens show it (BIL-09).
 *
 * An approved bill asks for its own payment, so its row on Payables says the
 * payment is requested and opens the request. The button stays where something
 * is left to ask. Whoever decides a request reads the day it is due.
 */
import { describe, expect, it, vi } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { apiError, renderScreen, type RouteFixture } from "@/test/screen-harness";
import { setLang } from "@/lib/i18n";
import { recordLine } from "@/lib/record-label";

vi.mock("@/lib/api-client", async () => (await import("@/test/screen-harness")).apiClientMock());
vi.mock("@/app/auth/auth-context", async () => (await import("@/test/screen-harness")).authContextMock());

import { RequestPaymentButton } from "./request-payment-button";
import { CashRequestsPage } from "./pages";
import { CashRequest360 } from "./cash-request-360";

const ASKED = "/cash-requests/asked-bills";
const waiting = (over = {}) => ({ source_id: "si-1", cash_request_id: "cr-9", doc_number: "REG-9", status: "SUBMITTED", left: 0, ...over });
const bill = (routes: Record<string, RouteFixture>) =>
  renderScreen(<RequestPaymentButton sourceKind="SUPPLIER_INVOICE" sourceId="si-1" />, { path: "/payments/payables", routes });

describe("a supplier invoice whose payment is asked for", () => {
  it("says so and opens the request, with nothing more to press", async () => {
    bill({ [ASKED]: [waiting()] });
    expect(await screen.findByRole("link", { name: "Payment Requested" })).toHaveAttribute("href", "/payments/requests/cr-9");
    expect(screen.queryByRole("button", { name: "Request Payment" })).not.toBeInTheDocument();
  });

  it("keeps the button while a part of it is still to ask, or nobody asked", async () => {
    const part = bill({ [ASKED]: [waiting({ left: 50000 })] });
    expect(await screen.findByRole("button", { name: "Request Payment" })).toBeInTheDocument();
    part.unmount();
    bill({ [ASKED]: [waiting({ source_id: "another" })] });
    expect(await screen.findByRole("button", { name: "Request Payment" })).toBeInTheDocument();
  });

  it("reads again when the bill asked by itself since the list was drawn", async () => {
    let asked = false;
    bill({
      [ASKED]: () => (asked ? [waiting()] : []),
      "/cash-requests/from-source": () => {
        asked = true;
        return apiError(409, "A payment request already asks for all of it", "NOTHING_LEFT_TO_REQUEST");
      },
    });
    await userEvent.click(await screen.findByRole("button", { name: "Request Payment" }));
    expect(await screen.findByRole("link", { name: "Payment Requested" })).toBeInTheDocument();
  });

  it("asks nothing about bills for any other source", async () => {
    const seen = vi.fn(() => []);
    renderScreen(<RequestPaymentButton sourceKind="PAYROLL" sourceId="run-1" />, { path: "/hr/payroll/runs/run-1", routes: { [ASKED]: seen } });
    expect(await screen.findByRole("button", { name: "Request Payment" })).toBeInTheDocument();
    expect(seen).not.toHaveBeenCalled();
  });
});

describe("the day a payment request is due", () => {
  const request = { cash_request_id: "cr-9", doc_number: "REG-9", status: "SUBMITTED", category: "OVH", currency: "XAF", amount: 119250, total_budget: 119250, beneficiary: "Example Stationer", due_on: "2027-03-14" };

  it("is on the list and on its page", async () => {
    const list = renderScreen(<CashRequestsPage />, { path: "/payments/requests", routes: { "/cash-requests": [request] } });
    await waitFor(() => expect(screen.getAllByText("14 Mar 2027").length).toBeGreaterThan(0));
    list.unmount();
    renderScreen(<CashRequest360 id="cr-9" />, { path: "/payments/requests/cr-9", routes: { "/cash-requests/cr-9": { ...request, lines: [], payments: [] } } });
    expect(await screen.findByText("Due Date")).toBeInTheDocument();
    expect(screen.getByText("14 Mar 2027")).toBeInTheDocument();
  });

  it("is on the approvals list, after whom it pays", () => {
    const facts = { number: "REG-9", who: "Example Stationer", amount: "119250", currency: "XAF", due: "2027-03-14" };
    expect(recordLine("cash_request:9", facts, 119250)).toEqual({ title: "Payment request REG-9 · Example Stationer", amount: "", day: "Due 14 Mar 2027" });
  });
});

describe("a request closed because what it paid was taken back", () => {
  it("says why in the reader's language", async () => {
    setLang("fr");
    try {
      const closed = { cash_request_id: "cr-9", doc_number: "REG-9", status: "REJECTED", category: "OVH", currency: "XAF", amount: 119250, total_budget: 119250, lines: [], payments: [],
        rejection_reason: "Supplier invoice SIN-0002 was reversed: Entered twice" };
      renderScreen(<CashRequest360 id="cr-9" />, { path: "/payments/requests/cr-9", routes: { "/cash-requests/cr-9": closed } });
      expect(await screen.findByText(/Facture fournisseur SIN-0002 extournée\s: Entered twice/)).toBeInTheDocument();
    } finally {
      setLang("en");
    }
  });
});
