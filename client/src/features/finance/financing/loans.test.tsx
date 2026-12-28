/**
 * Financing, on screen: the list and its figures, one loan's page, the form
 * that shows the cost before it is saved, and the money that came in.
 *
 * Every screen runs its own hooks and its own arithmetic; only the network is
 * a stand-in.
 */
import * as React from "react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { axe } from "jest-axe";
import { apiClientMock, authContextMock, renderScreen } from "@/test/screen-harness";
import { ShellContext } from "@/app/layout/shell-context";
import { EMPTY_SHELL_PREFS } from "@/lib/preferences";

const calls: [string, unknown][] = [];
vi.mock("@/lib/api-client", async () => {
  const mock = await apiClientMock();
  return {
    ...mock,
    tenant: async (p: string, init?: { method?: string; body?: unknown }) => {
      if (init?.method) calls.push([`${init.method} ${p}`, init.body]);
      return mock.tenant(p);
    },
  };
});
vi.mock("@/app/auth/auth-context", async () => authContextMock());

import { Loan360Page } from "./loan-360";
import { LoanForm } from "./loan-form";
import { LoansPage } from "./loans";
import type * as api from "@/lib/financing-api";

const ID = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
const saysIt = (text: string) => screen.findAllByText((_, el) => el?.childElementCount === 0 && (el.textContent || "").includes(text));

const line = (no: number, due_on: string, status: api.LineStatus) => ({
  debt_schedule_line_id: `l-${no}`, no, due_on, principal: 100000, interest: 3000, fees: 0, payment: 103000, our_principal: 100000, our_interest: 3000,
  status, paid_on: null, cash_request_id: null, request_number: null,
});
const loan = (over: Record<string, unknown> = {}) => ({
  debt_engagement_id: ID(9), doc_number: "EMP-2026-0001", status: "ACTIVE", direction: "BORROWED", facility: "TERM_LOAN", origin: "NEW", entity_id: ID(1),
  entity_name: "Our Company", party_id: ID(2), party_name: "Example Bank", party_kind: "BANK", coa_code: "1621", line_id: null, line_number: null, line_limit: null,
  treasury_account_id: ID(5), treasury_account_label: "Main Account", treasury_account_currency: "XAF", counterpart_account: null, principal: "300000.00", currency: "XAF",
  interest_method: "SIMPLE", interest_rate: "12.0000", rate_period: "YEAR", day_basis: "MONTH", penalty_rate: null, early_fee_percent: null, started_on: "2026-01-15",
  due_on: "2026-04-15", plan: "PRINCIPAL", payment_every: "MONTH", first_payment_on: null, grace_months: 0, down_payment: 0, residual_amount: 0, instalment_fee: 0,
  bank_debits: false, purpose: null, bank_reference: null, guarantee_kind: null, beneficiary: null, securities: null, notes: null, schedule_source: "OURS",
  received_on: "2026-01-15", closed_on: null, decision_note: null, owed: { principal: 300000, interest: 3000, total: 303000 },
  next: { no: 1, due_on: "2026-02-15", payment: 103000, status: "DUE" }, created_by: ID(7), created_by_name: "Clerk", decided_by_name: null, decided_at: null, submitted_at: null,
  drawdown_entry_id: ID(8), decimals: 0, fees: [], schedule: [line(1, "2026-02-15", "DUE"), line(2, "2026-03-15", "DUE"), line(3, "2026-04-15", "DUE")],
  figures: { received: 300000, fees_kept: 0, fees_apart: 0, interest_upfront: 0, to_repay: 309000, interest: 9000, instalment_fees: 0, cost: 9000, yearly_cost: 12.68 },
  files: [], people: [{ user_id: ID(3), name: "Finance Officer", active: true }], reminders: [{ debt_reminder_id: "r1", timing: "BEFORE", days_before: 7, remind_on: null, note: null, user_ids: null }],
  charges: [], repayments: [], approval: null, ...over,
});
const summary = {
  we_owe: 303000, owed_to_us: 0, guaranteed: 0, awaiting_approval: { count: 1, amount: 500000 }, next_receipt: null, active_count: 1, lent_count: 0, unconverted: [],
  next_payment: { debt_engagement_id: ID(9), doc_number: "EMP-2026-0001", party_name: "Example Bank", due_on: "2026-02-15", payment: 103000, currency: "XAF", late: true },
};
const choices = {
  accounts: [{ treasury_account_id: ID(5), entity_id: ID(1), label: "Main Account", kind: "BANK", currency: "XAF", is_primary: true, entity_name: "Our Company" }],
  lines: [], parties: [{ debt_party_id: ID(2), kind: "BANK", name: "Example Bank", open_loans: 1 }], people: [{ user_id: ID(3), name: "Finance Officer" }], reminders: [],
};
const base = {
  "/financing": [loan()], "/financing/summary": summary, "/financing/choices": choices, [`/financing/${ID(9)}`]: loan(), [`/financing/${ID(9)}/history`]: [],
  "/entities": [{ entity_id: ID(1), name: "Our Company" }], "/currencies": [{ code: "XAF", name: "CFA franc", decimals: 0, is_base: true, is_active: true }],
};

function show(ui: React.ReactElement, { actions = [] as string[], routes = {} as Record<string, unknown>, path = "/treasury/financing", pattern = "" } = {}) {
  calls.length = 0;
  return renderScreen(
    <ShellContext.Provider
      value={{
        access: { modules: ["MOD-53"], actions: { "MOD-53": actions }, groups: [], byGroup: {}, isCeo: false, version: "v" }, ready: true, resolved: true,
        prefs: EMPTY_SHELL_PREFS, setPrefs: () => {}, grantNotice: null, dismissGrantNotice: () => {},
      }}
    >
      {ui}
    </ShellContext.Provider>,
    { path, ...(pattern ? { pattern } : {}), routes: { ...base, ...routes } },
  );
}
const page = (over = {}, actions = ["read", "create", "edit", "approve"], path = `/treasury/financing/${ID(9)}`) =>
  show(<Loan360Page />, { actions, path, pattern: "/treasury/financing/:loanId", routes: { [`/financing/${ID(9)}`]: loan(over) } });

beforeAll(() => {
  Element.prototype.scrollIntoView = () => {};
});
afterEach(() => vi.useRealTimers());

describe("the list of loans", () => {
  it("says what is owed, to whom, and which payment is late", async () => {
    const { container } = show(<LoansPage />, { actions: ["read"] });
    expect((await saysIt("303,000")).length).toBeGreaterThan(0);
    expect(screen.getAllByText("Example Bank").length).toBeGreaterThan(0);
    expect((await saysIt("Late Payment")).length).toBeGreaterThan(0);
    expect(await axe(container)).toHaveNoViolations();
  });

  it("offers a new loan only to someone who may record one", async () => {
    show(<LoansPage />, { actions: ["read"] });
    await saysIt("303,000");
    expect(screen.queryByRole("button", { name: "New Loan" })).toBeNull();
  });
});

describe("one loan", () => {
  it("shows the total to repay and what it really costs a year", async () => {
    const { container } = page();
    expect((await saysIt("309,000")).length).toBeGreaterThan(0);
    expect((await saysIt("12.68")).length).toBeGreaterThan(0);
    expect(await axe(container)).toHaveNoViolations();
  });

  it("lists each payment, and marks the late one", async () => {
    page({ schedule: [line(1, "2026-02-15", "LATE"), line(2, "2026-03-15", "DUE")] }, undefined, `/treasury/financing/${ID(9)}?tab=payments`);
    expect((await saysIt("A payment is late.")).length).toBe(1);
    expect((await saysIt("15 Mar 2026")).length).toBeGreaterThan(0);
  });

  it("asks for an answer only from the person it waits for", async () => {
    const waiting = { status: "PENDING", received_on: null, drawdown_entry_id: null, next: null };
    page({ ...waiting, approval: { approval_task_id: "t", waits_for: "CEO", may_decide: false, can_override: false } });
    await screen.findByRole("heading", { name: /Example Bank/ });
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
  });

  it("offers the answer to them", async () => {
    page({ status: "PENDING", received_on: null, drawdown_entry_id: null, next: null, approval: { approval_task_id: "t", waits_for: "CEO", may_decide: true, can_override: false } });
    expect(await screen.findByRole("button", { name: "Approve" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Reject" })).toBeEnabled();
  });
});

describe("the money came in", () => {
  it("takes the fee the bank kept off what reaches the account", async () => {
    page({
      status: "APPROVED", received_on: null, drawdown_entry_id: null, next: null, started_on: "2026-01-15",
      fees: [{ debt_fee_id: ID(4), kind: "ARRANGEMENT", label: null, basis: "LOAN", percent: "2", minimum: "0", amount: "0", taken: "WITHHELD", every: "ONCE", first_due_on: null }],
    });
    fireEvent.click(await screen.findByRole("button", { name: "Record the Money Received" }));
    const box = await screen.findByRole("dialog");
    const net = await within(box).findByText("What Reaches the Account");
    expect(net.parentElement?.textContent).toContain("294,000");
    const save = within(box).getByRole("button", { name: "Record the Money Received" });
    fireEvent.click(save);
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]).toEqual([`POST /financing/${ID(9)}/receive`, expect.objectContaining({ received_on: "2026-01-15", treasury_account_id: ID(5), fees: [{ debt_fee_id: ID(4), amount: 6000 }] })]);
  });
});

describe("a new loan", () => {
  const start = { entity_id: ID(1), party_id: ID(2), principal: "300000", interest_rate: "12", started_on: "2026-01-15", due_on: "2026-04-15", plan: "PRINCIPAL" as const };

  it("shows the total to repay before it is saved", async () => {
    const { container } = show(<LoanForm loan={null} startFrom={{ ...start, people: [ID(3)] }} onClose={() => {}} onSaved={() => {}} />, { actions: ["create"] });
    // 100,000 a month, with 3,000 then 2,000 then 1,000 of interest.
    const total = await screen.findByText("Total to Repay");
    expect(total.parentElement?.textContent).toContain("306,000");
    expect(await axe(container)).toHaveNoViolations();
  });

  it("is not sent while nobody is reminded, and says so", async () => {
    show(<LoanForm loan={null} startFrom={start} onClose={() => {}} onSaved={() => {}} />, { actions: ["create"] });
    fireEvent.click(await screen.findByRole("button", { name: "Send for Approval" }));
    expect(await screen.findByText(/at least one person/i)).toBeInTheDocument();
    expect(calls).toEqual([]);
  });

  it("sends what was typed, once, when nothing is missing", async () => {
    const saved = vi.fn();
    show(<LoanForm loan={null} startFrom={{ ...start, people: [ID(3)] }} onClose={() => {}} onSaved={saved} />, { actions: ["create"], routes: { "/financing": loan({ status: "PENDING" }) } });
    fireEvent.click(await screen.findByRole("button", { name: "Send for Approval" }));
    await waitFor(() => expect(saved).toHaveBeenCalledTimes(1));
    expect(calls).toEqual([["POST /financing", expect.objectContaining({ party_id: ID(2), principal: 300000, interest_rate: 12, remind: expect.objectContaining({ user_ids: [ID(3)] }) })]]);
  });
});
