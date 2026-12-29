/**
 * The petty-cash count sheet.
 *
 * What is worth guarding here is the control, not the layout: the total must be
 * derived from the denominations rather than typed, because a count sheet whose
 * arithmetic is done by the person being counted is not a control at all — and
 * a variance must be visible as a variance rather than rounded into the noise.
 */
import { describe, it, expect, vi } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { apiClientMock, authContextMock, renderScreen } from "@/test/screen-harness";

vi.mock("@/lib/api-client", async () => apiClientMock());
vi.mock("@/app/auth/auth-context", async () => authContextMock());

// The confirmation has its own tests; here it either answers or is backed out of.
const confirmSign = vi.hoisted(() => vi.fn());
vi.mock("@/components/signing/use-signing-proof", () => ({ useSigningProof: () => [confirmSign, null] }));

import * as apiClient from "@/lib/api-client";
import { CashCountSheet } from "./cash-count-sheet";

const COUNTS = [
  {
    cash_count_id: "c1",
    counted_on: "2026-05-02",
    currency: "XAF",
    denominations: [{ note: 10000, qty: 14 }],
    counted_total: "150000.00",
    ledger_balance: "155000.00",
    difference: "-5000.00",
    over_float_limit: false,
    variance_reason: null,
    status: "DRAFT",
    attested_at: null,
  },
];

const render = (counts: unknown = COUNTS, floatLimit: number | null = null) =>
  renderScreen(
    <CashCountSheet accountId="t1" currency="XAF" floatLimit={floatLimit} />,
    { routes: { "/reconciliation/cash-counts": counts } },
  );

describe("Treasury · petty-cash count sheet", () => {
  it("derives the total from the denominations instead of accepting a typed figure", async () => {
    const user = userEvent.setup();
    render([]);

    await user.type(await screen.findByLabelText(/quantity of 10,000 /i), "14");
    await user.type(screen.getByLabelText(/quantity of 5,000 /i), "3");

    // 14 × 10 000 + 3 × 5 000 = 155 000.
    await waitFor(() => expect(screen.getByText(/155[  ,]?000/)).toBeInTheDocument());

    // There is no control that lets someone state a total directly.
    expect(screen.queryByLabelText(/counted total/i)).not.toBeInTheDocument();
  });

  it("will not record an empty count", async () => {
    render([]);
    expect(await screen.findByRole("button", { name: /record this count/i })).toBeDisabled();
  });

  it("shows a shortfall as a shortfall", async () => {
    render();
    // -5 000 against the books, rendered in the variance column.
    await waitFor(() => expect(screen.getByText(/-5[  ,]?000/)).toBeInTheDocument());
  });

  it("offers Attest while a count is a draft, and the sheet only once it is not", async () => {
    render();
    expect(await screen.findByRole("button", { name: /attest/i })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /issue sheet/i })).not.toBeInTheDocument();
  });

  it("offers the count sheet and approve button once the custodian has attested", async () => {
    render([{ ...COUNTS[0], status: "ATTESTED", attested_at: "2026-05-02" }]);
    expect(await screen.findByRole("button", { name: /issue sheet/i })).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: /approve/i })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^attest$/i })).not.toBeInTheDocument();
  });

  it("asks who is approving, then approves and signs the count with their answer (SIG-08)", async () => {
    const user = userEvent.setup();
    const url = "/reconciliation/cash-counts/c1/approve";
    const real = apiClient.tenant;
    const asked = vi.spyOn(apiClient, "tenant").mockImplementation(((path: string, opts?: { body?: { proof?: unknown } }) =>
      path === url && !opts?.body?.proof
        ? Promise.reject(new apiClient.ApiError("SIGNING_PROOF_REQUIRED", "Confirm.", 428, { doc_type: "CASH_COUNT_SHEET", entity_ref: "cash_count_sheet:c1" }))
        : real(path, opts as never)) as typeof apiClient.tenant);
    const sent = () => asked.mock.calls.filter(([path]) => path === url).map(([, opts]) => (opts as { body: unknown }).body);
    render([{ ...COUNTS[0], status: "ATTESTED", attested_at: "2026-05-02" }]);

    // Backed out: nothing was approved, and nothing says it was.
    confirmSign.mockResolvedValueOnce(null);
    await user.click(await screen.findByRole("button", { name: /approve/i }));
    await waitFor(() => expect(confirmSign).toHaveBeenCalledWith({ docType: "CASH_COUNT_SHEET", entityRef: "cash_count_sheet:c1" }, { fresh: false }));
    expect(sent()).toEqual([{ propose_adjustment: true }]);
    expect(screen.queryByText("Cash count approved and locked.")).toBeNull();

    confirmSign.mockResolvedValueOnce({ password: "x" });
    await user.click(await screen.findByRole("button", { name: /approve/i }));
    expect(await screen.findByText("Cash count approved and locked.")).toBeInTheDocument();
    expect(sent().at(-1)).toEqual({ propose_adjustment: true, proof: { password: "x" } });
    asked.mockRestore();
  });

  it("renders currency-specific denominations for EUR and asks for the witness by name (TF-02)", async () => {
    renderScreen(
      <CashCountSheet accountId="t2" currency="EUR" floatLimit={null} />,
      { routes: { "/reconciliation/cash-counts": [] } },
    );
    expect(await screen.findByLabelText(/quantity of 500\b/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/quantity of 200\b/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/quantity of 20\b/i)).toBeInTheDocument();
    // A person picker, never a database id typed by hand.
    expect(screen.queryByPlaceholderText(/uuid/i)).toBeNull();
    expect(screen.queryByText(/user id/i)).toBeNull();
    expect(screen.getByRole("button", { name: /^witness$/i })).toHaveTextContent(/search people/i);
  });

  it("never offers the custodian as the witness of their own count (TF-02)", async () => {
    const user = userEvent.setup();
    renderScreen(
      <CashCountSheet accountId="t1" currency="XAF" floatLimit={null} custodianUserId="u-cust" />,
      {
        routes: {
          "/reconciliation/cash-counts": [],
          "/users": [
            { user_id: "u-cust", full_name: "Paul Custodian" },
            { user_id: "u-wit", full_name: "Awa Witness" },
          ],
        },
      },
    );
    await user.click(await screen.findByRole("button", { name: /^witness$/i }));
    await user.type(await screen.findByRole("combobox", { name: /^witness$/i }), "a");
    expect(await screen.findByText("Awa Witness")).toBeInTheDocument();
    expect(screen.queryByText("Paul Custodian")).toBeNull();
  });

  it("carries no dash in what it prints (A-06)", async () => {
    const user = userEvent.setup();
    const { container } = render([], 100000);
    await user.type(await screen.findByLabelText(/quantity of 10,000 /i), "14");
    await screen.findByText(/over the float limit/i);
    expect(container.textContent || "").not.toMatch(/[\u2013\u2014]/);
  });

  it("offers cancel action for draft count to allow same-day recount", async () => {
    render();
    expect(await screen.findByRole("button", { name: /cancel/i })).toBeInTheDocument();
  });

  it("warns when the float has drifted above its limit", async () => {
    const user = userEvent.setup();
    render([], 100000);
    await user.type(await screen.findByLabelText(/quantity of 10,000 /i), "14");
    expect(await screen.findByText(/over the float limit/i)).toBeInTheDocument();
  });

  it("explains what the screen is for when nothing has been counted yet", async () => {
    render([]);
    expect(await screen.findByText(/no counts recorded yet/i)).toBeInTheDocument();
  });
});
