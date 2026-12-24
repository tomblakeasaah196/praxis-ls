/**
 * The Disburse form names the paying account, and only it decides the credit
 * (TRX-01, TRX-32, 15530).
 *
 * Disbursing used to post to whatever ('finance','accounts') said, so a
 * payment out of the cash box left the bank in the books. The paying account
 * is now required; its balance is shown, an amount above it is refused before
 * the server is asked, and a cash box's float is a warning.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { choose, untilOffered } from "@/test/choose";
import { apiClientMock, authContextMock, renderScreen } from "@/test/screen-harness";

vi.mock("@/lib/api-client", async () => apiClientMock());
vi.mock("@/app/auth/auth-context", async () => authContextMock());

import * as apiClient from "@/lib/api-client";
import { DisburseForm } from "./cash-request-actions";
import type { CashRequest } from "@/lib/costing-api";

const REQUEST: CashRequest = {
  cash_request_id: "cr-1",
  doc_number: "PR-2026-0042",
  status: "APPROVED",
  amount: 300000,
  disbursed_amount: 0,
  is_cash_advance: false,
};

const routes = {
  "/entities": [{ entity_id: "e-1", code: "CI", legal_name: "Entity" }],
  "/cash-requests/paying-accounts": [
    { treasury_account_id: "bank-1", label: "Main bank", kind: "BANK", coa_code: "521001", balance: 5000000 },
    { treasury_account_id: "box-1", label: "Petty cash", kind: "PETTY_CASH", coa_code: "571101", balance: 120000, float_limit: 100000 },
  ],
};

function open() {
  renderScreen(<DisburseForm request={REQUEST} onClose={() => {}} onSaved={() => {}} />, { routes });
}

describe("Disburse: the paying account", () => {
  beforeEach(() => vi.clearAllMocks());

  it("is required before the request can be paid", async () => {
    open();
    await untilOffered(screen.getByLabelText(/^pay from/i), /Main bank/);
    expect(screen.getByRole("button", { name: "Disburse" })).toBeDisabled();
  });

  it("refuses an amount above the account's balance", async () => {
    open();
    await untilOffered(screen.getByLabelText(/^pay from/i), /Petty cash/);
    choose(screen.getByLabelText(/^pay from/i), "box-1");
    expect(await screen.findByText(/Choose another account or pay a smaller instalment/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Disburse" })).toBeDisabled();
  });

  it("sends the chosen account, and nothing that names a ledger code", async () => {
    const user = userEvent.setup();
    const spy = vi.spyOn(apiClient, "tenant");
    open();
    await untilOffered(screen.getByLabelText(/^pay from/i), /Main bank/);
    choose(screen.getByLabelText(/^pay from/i), "bank-1");
    await user.click(screen.getByRole("button", { name: "Disburse" }));
    await waitFor(() => {
      const call = spy.mock.calls.find(([p, o]) => String(p).includes("/cash-requests/cr-1/disburse") && (o as { method?: string })?.method === "POST");
      expect(call?.[1]).toMatchObject({ body: { treasury_account_id: "bank-1" } });
      const body = (call?.[1] as { body: Record<string, unknown> }).body;
      expect(body.treasury_coa).toBeUndefined();
      expect(body.source_doc_ref).toBeUndefined();
    });
    spy.mockRestore();
  });

  it("says when a payment dated before the books start has no ledger entry", async () => {
    const user = userEvent.setup();
    renderScreen(<DisburseForm request={REQUEST} onClose={() => {}} onSaved={() => {}} />, {
      routes: { ...routes, "/cash-requests/cr-1/disburse": { cash_request: REQUEST, not_posted: { books_start: "2027-01-01" } } },
    });
    await untilOffered(screen.getByLabelText(/^pay from/i), /Main bank/);
    choose(screen.getByLabelText(/^pay from/i), "bank-1");
    await user.click(screen.getByRole("button", { name: "Disburse" }));
    expect(await screen.findByText("The payment is recorded without a ledger entry: your books start on 01/01/2027.")).toBeInTheDocument();
  });

  it("warns when a cash box would pay more than its float", async () => {
    const user = userEvent.setup();
    open();
    await untilOffered(screen.getByLabelText(/^pay from/i), /Petty cash/);
    choose(screen.getByLabelText(/^pay from/i), "box-1");
    await user.type(screen.getByLabelText(/^amount/i), "110000");
    expect(await screen.findByText(/more than the cash box float/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Disburse" })).toBeEnabled();
  });
});
