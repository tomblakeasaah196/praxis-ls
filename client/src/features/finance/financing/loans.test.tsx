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
import userEvent from "@testing-library/user-event";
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
  status, paid_on: null, cash_request_id: null, request_number: null, paid: 0, left: 103000, to_pay: 103000, late: status === "LATE",
});
const request = (over: Record<string, unknown> = {}) => ({
  cash_request_id: ID(6), doc_number: "DEC-2026-0004", status: "SUBMITTED", currency: "XAF", amount: 103000, disbursed_amount: 0, source_kind: "LOAN_REPAYMENT",
  line_no: 1, fee_kind: null, fee_label: null, ...over,
});
const received = (over: Record<string, unknown> = {}) => ({
  debt_repayment_id: ID(4), amount: "50000", principal_part: "0", interest_part: "0", fee_part: "0", paid_on: "2026-02-15", status: "PENDING", note: null,
  treasury_account_label: "Main Account", counterpart_account: null, created_by: ID(7), created_by_name: "Clerk", ...over,
});
const change = (over: Record<string, unknown> = {}) => ({
  debt_change_id: ID(3), kind: "PENALTY", on_day: "2026-02-20", amount: "1700.00", rate: null, note: "Bank letter", status: "PENDING", decision_note: null, created_by: ID(7), created_by_name: "Clerk", ...over,
});
const loan = (over: Record<string, unknown> = {}) => ({
  debt_engagement_id: ID(9), doc_number: "EMP-2026-0001", status: "ACTIVE", direction: "BORROWED", facility: "TERM_LOAN", origin: "NEW", entity_id: ID(1),
  entity_name: "Our Company", party_id: ID(2), party_name: "Example Bank", party_kind: "BANK", coa_code: "1621", line_id: null, line_number: null, line_limit: null,
  treasury_account_id: ID(5), treasury_account_label: "Main Account", treasury_account_currency: "XAF", counterpart_account: null, principal: "300000.00", currency: "XAF",
  interest_method: "SIMPLE", interest_rate: "12.0000", rate_period: "YEAR", day_basis: "MONTH", penalty_rate: null, early_fee_percent: null, started_on: "2026-01-15",
  due_on: "2026-04-15", plan: "PRINCIPAL", payment_every: "MONTH", first_payment_on: null, grace_months: 0, down_payment: 0, residual_amount: 0, instalment_fee: 0,
  bank_debits: false, purpose: null, bank_reference: null, guarantee_kind: null, beneficiary: null, securities: null, notes: null, schedule_source: "OURS",
  received_on: "2026-01-15", closed_on: null, decision_note: null, owed: { principal: 300000, interest: 3000, total: 303000 },
  next: { no: 1, due_on: "2026-02-15", payment: 103000, status: "DUE", late: false }, created_by: ID(7), created_by_name: "Clerk", decided_by_name: null, decided_at: null, submitted_at: null,
  drawdown_entry_id: ID(8), decimals: 0, fees: [], schedule: [line(1, "2026-02-15", "DUE"), line(2, "2026-03-15", "DUE"), line(3, "2026-04-15", "DUE")],
  figures: { received: 300000, fees_kept: 0, fees_apart: 0, interest_upfront: 0, to_repay: 309000, interest: 9000, instalment_fees: 0, cost: 9000, yearly_cost: 12.68 },
  files: [], people: [{ user_id: ID(3), name: "Finance Officer", active: true }], reminders: [{ debt_reminder_id: "r1", timing: "BEFORE", days_before: 7, remind_on: null, note: null, user_ids: null }],
  charges: [], repayments: [], approval: null, interest_on: "TABLE", rates: [], rate_now: 12, interest_missing: null, cover: null, next_reminder: null, reminders_sent: [], requests: [], fees_due: [], penalty: null, changes: [], parts: [], agreed_principal: null, ...over,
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

function show(ui: React.ReactElement, { actions = [] as string[], settings = false, routes = {} as Record<string, unknown>, path = "/treasury/financing", pattern = "" } = {}) {
  calls.length = 0;
  return renderScreen(
    <ShellContext.Provider
      value={{
        access: { modules: ["MOD-53", ...(settings ? ["MOD-70"] : [])], actions: { "MOD-53": actions, ...(settings ? { "MOD-70": ["read", "edit"] } : {}) }, groups: [], byGroup: {}, isCeo: false, version: "v" }, ready: true, resolved: true,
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

describe("what is due soon", () => {
  const row = (over: Record<string, unknown> = {}) => ({
    kind: "PAYMENT", no: 3, due_on: "2026-02-15", amount: 103000, late: true, status: "ASKED", cash_request_id: ID(6), request_number: "DEC-2026-0004",
    debt_engagement_id: ID(9), doc_number: "EMP-2026-0001", party_name: "Example Bank", direction: "BORROWED", facility: "TERM_LOAN", currency: "XAF", in_francs: 103000, treasury_account_label: "Main Account", ...over,
  });
  const agenda = {
    days: 30, to_pay: 128000, late: 103000, to_receive: 0, late_to_us: 0, unconverted: [], short: [{ account: "Main Account", short: 28000, needed: 128000, currency: "XAF" }],
    rows: [row(), row({ kind: "FEE", no: null, fee_kind: "INSURANCE", fee_label: null, due_on: "2099-01-31", amount: 25000, late: false, status: "DUE", cash_request_id: null, request_number: null, in_francs: 25000 })],
  };

  it("lists every payment and fee, the late one with its request, and the account that is short", async () => {
    const { container } = show(<LoansPage />, { actions: ["read"], path: "/treasury/financing?tab=due", routes: { "/financing/due": agenda } });
    expect((await screen.findAllByText("Payment 3")).length).toBeGreaterThan(0);
    expect(screen.getAllByText("Insurance").length).toBeGreaterThan(0);
    expect(screen.getAllByText("DEC-2026-0004").length).toBeGreaterThan(0);
    expect((await saysIt("Main Account needs 28,000")).length).toBe(1);
    expect(await axe(container)).toHaveNoViolations();
  });
});

describe("the accounts loans are booked on", () => {
  const account = (role: string, sort: string, code: string, problem: string | null = null) => ({ role, sort, code, label_fr: code, label_en: code, problem });

  it("are offered to whoever may change Settings, what is wrong with one said beside it, and only what changed is sent", async () => {
    const user = userEvent.setup();
    show(<LoansPage />, {
      actions: ["read"], settings: true,
      routes: {
        "/financing/accounts": [account("loan", "HEADING", "162"), account("loan_interest", "COST", "671", "This account is closed.")],
        "/chart-of-accounts": [{ code: "168", name: "Other loans", name_fr: "Autres emprunts" }],
      },
    });
    await user.click(await screen.findByRole("button", { name: "Loan Accounts" }));
    const box = await screen.findByRole("dialog");
    expect(await within(box).findByText("Bank Loans")).toBeTruthy();
    expect(within(box).getByText("This account is closed.")).toBeTruthy();
    expect((within(box).getByRole("button", { name: "Save Accounts" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("are not offered to anyone else", async () => {
    show(<LoansPage />, { actions: ["read", "create", "edit", "approve"] });
    await saysIt("303,000");
    expect(screen.queryByRole("button", { name: "Loan Accounts" })).toBeNull();
  });
});

describe("an overdraft", () => {
  it("shows what the account holds, how long it was below zero, and what that costs", async () => {
    page({
      facility: "OVERDRAFT", plan: "FREE", schedule: [], next: null, figures: null, principal: "1000000",
      overdraft: { balance: -1500000, over: 500000, months: [{ from: "2026-03-01", to: "2026-03-05", days: 5, deepest: 1500000, interest: 2500 }] },
    });
    expect((await saysIt("500,000")).length).toBeGreaterThan(0);
    expect((await saysIt("Below Zero, Month by Month")).length).toBeGreaterThan(0);
    expect((await saysIt("2,500")).length).toBeGreaterThan(0);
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

describe("a loan that runs", () => {
  const byDays = { interest_on: "BALANCE", schedule: [] };

  it("warns when the account that pays holds too little", async () => {
    const { container } = page({ cover: { short: 40000, needed: 103000, currency: "XAF", account: "Main Account" } });
    expect((await saysIt("Main Account needs 40,000")).length).toBe(1);
    expect(await axe(container)).toHaveNoViolations();
  });

  it("records the interest that could not enter the books by itself", async () => {
    page({ interest_missing: { months: 1, amount: 3000, since: "2026-02-15" } });
    fireEvent.click(await screen.findByRole("button", { name: "Record the Interest" }));
    await waitFor(() => expect(calls).toEqual([[`POST /financing/${ID(9)}/interest`, undefined]]));
  });

  it("offers a new rate only on a loan that follows no table", async () => {
    page();
    await screen.findByRole("heading", { name: /Example Bank/ });
    await userEvent.click(screen.getByRole("button", { name: "Loan Actions" }));
    expect(screen.queryByRole("menuitem", { name: "Change the Rate" })).toBeNull();
  });

  it("sends the new rate and its first day", async () => {
    page(byDays);
    await userEvent.click(await screen.findByRole("button", { name: "Loan Actions" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Change the Rate" }));
    const box = await screen.findByRole("dialog");
    await userEvent.type(within(box).getByLabelText(/New Rate/), "13.5");
    await userEvent.click(within(box).getByRole("button", { name: "Send for Approval" }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]).toEqual([`POST /financing/${ID(9)}/rate`, expect.objectContaining({ rate: 13.5, from_on: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) })]);
  });

  it("says the rate it bears today, and each change", async () => {
    page({ ...byDays, rate_now: 13.5, rates: [{ debt_rate_change_id: "c1", from_on: "2026-03-01", rate: "13.5000", note: "Bank letter" }] });
    expect((await saysIt("13.5% per year, simple")).length).toBeGreaterThan(0);
    expect((await saysIt("13.5%, Bank letter")).length).toBe(1);
  });

  it("shows who was reminded, and what each file has carried", async () => {
    const files = [{ dossier_id: ID(6), dossier_ref: "DOS-1", client_name: "Client", amount_used: 150000, cost: 1500 }];
    const { unmount } = page({ files }, undefined, `/treasury/financing/${ID(9)}?tab=files`);
    expect((await saysIt("1,500")).length).toBe(1);
    unmount();
    const sent = { next_reminder: { on: "2026-03-08", kind: "BEFORE", due_on: "2026-03-15" }, reminders_sent: [{ reminder_key: "BEFORE:2026-02-15:7", sent_to: 2, sent_at: "2026-02-08T06:15:00Z" }] };
    page(sent, undefined, `/treasury/financing/${ID(9)}?tab=reminders`);
    expect((await saysIt("7 days before 15 Feb 2026")).length).toBe(1);
    expect((await saysIt("Next one on 08 Mar 2026")).length).toBe(1);
  });
});

describe("paying it back", () => {
  const PAYMENTS = `/treasury/financing/${ID(9)}?tab=payments`;
  const lines = (over: Record<string, unknown> = {}) => [{ ...line(1, "2026-02-15", "LATE"), ...over }, line(2, "2026-03-15", "DUE"), line(3, "2026-04-15", "DUE")];
  const sent = () => calls.filter(([where]) => !where.startsWith("GET"));
  const proposal = { principal: 100000, interest: 3000, penalty: 0, penalty_late: 0, late: false, fees: 0, amount: 103000, total: 103000, closes: false, on: "2026-02-15", currency: "XAF" };
  const pageWith = (over: Record<string, unknown>, routes: Record<string, unknown> = {}, actions = ["read", "create", "edit", "approve"]) =>
    show(<Loan360Page />, { actions, path: PAYMENTS, pattern: "/treasury/financing/:loanId", routes: { [`/financing/${ID(9)}`]: loan(over), [`/financing/${ID(9)}/proposal`]: proposal, ...routes } });

  it("asks for a late payment, with its interest and principal shown first", async () => {
    pageWith({ schedule: lines() });
    // The late one and the next one can be asked for, not the one after.
    const ask = await screen.findAllByRole("button", { name: "Ask for Payment" });
    expect(ask).toHaveLength(2);
    await userEvent.click(ask[0]);
    const box = await screen.findByRole("dialog");
    expect((await within(box).findByText("To Pay")).parentElement?.textContent).toContain("103,000");
    expect(await axe(box)).toHaveNoViolations();
    await userEvent.click(within(box).getByRole("button", { name: "Ask for the Payment" }));
    await waitFor(() => expect(sent()).toEqual([[`POST /financing/${ID(9)}/ask`, { line_id: "l-1" }]]));
  });

  it("shows what paying late costs, and sends the lender's own figure once it is typed", async () => {
    const late = { ...proposal, late: true, penalty: 1030, penalty_late: 1030, amount: 104030, total: 104030 };
    pageWith({ schedule: lines() }, { [`/financing/${ID(9)}/proposal`]: late });
    await userEvent.click((await screen.findAllByRole("button", { name: "Ask for Payment" }))[0]);
    const box = await screen.findByRole("dialog");
    expect((await within(box).findByText("To Pay")).parentElement?.textContent).toContain("104,030");
    expect(within(box).getByText("Penalty").parentElement?.textContent).toContain("1,030");
    expect(await axe(box)).toHaveNoViolations();
    const own = within(box).getByRole("textbox", { name: /Penalty for Paying Late/ });
    await userEvent.clear(own);
    await userEvent.type(own, "2000");
    const ask = within(box).getByRole("button", { name: "Ask for the Payment" });
    await waitFor(() => expect(ask).toBeEnabled());
    await userEvent.click(ask);
    await waitFor(() => expect(sent()).toEqual([[`POST /financing/${ID(9)}/ask`, { line_id: "l-1", penalty: 2000 }]]));
  });

  it("shows the request that waits, and lets nobody say the bank took it before it is approved", async () => {
    pageWith({ schedule: lines({ status: "ASKED", cash_request_id: ID(6), request_number: "DEC-2026-0004" }), requests: [request()], bank_debits: true });
    expect((await saysIt("DEC-2026-0004")).length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: "The Bank Took It" })).toBeNull();
  });

  it("gives the borrower's money an answer from somebody else than who recorded it", async () => {
    pageWith({ direction: "LENT", party_kind: "RELATED", facility: "PRIVATE_LOAN", interest_on: "BALANCE", repayments: [received()] });
    await userEvent.click(await screen.findByRole("button", { name: "Approve" }));
    expect(sent()).toEqual([]);
    await userEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Approve" }));
    await waitFor(() => expect(sent()).toEqual([[`POST /financing/${ID(9)}/repayments/${ID(4)}/approve`, undefined]]));
  });

  it("gives no answer to a reader who may not approve", async () => {
    pageWith({ direction: "LENT", party_kind: "RELATED", facility: "PRIVATE_LOAN", interest_on: "BALANCE", repayments: [received()] }, {}, ["read"]);
    expect((await saysIt("Waiting for approval.")).length).toBe(1);
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
  });

  it("shows a penalty that waits, and sends the answer of somebody else than who recorded it", async () => {
    pageWith({ changes: [change()] });
    expect((await saysIt("1,700")).length).toBe(1);
    await userEvent.click(await screen.findByRole("button", { name: "Approve" }));
    expect(sent()).toEqual([]);
    await userEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Approve" }));
    await waitFor(() => expect(sent()).toEqual([[`POST /financing/${ID(9)}/changes/${ID(3)}/approve`, undefined]]));
  });

  it("shows a new rate that waits, with no answer for a reader who may not approve", async () => {
    pageWith({ interest_on: "BALANCE", schedule: [], changes: [change({ kind: "RATE", amount: null, rate: "13.5000" })] }, {}, ["read"]);
    expect((await saysIt("New rate from 20 Feb 2026")).length).toBe(1);
    expect((await saysIt("13.5% per year, simple")).length).toBe(1);
    expect((await saysIt("Waiting for approval.")).length).toBe(1);
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
  });

  it("offers a penalty to whoever may record one, and no second rate while one waits", async () => {
    pageWith({ interest_on: "BALANCE", schedule: [], changes: [change({ kind: "RATE", amount: null, rate: "13.5000" })] }, {}, ["read", "edit"]);
    await userEvent.click(await screen.findByRole("button", { name: "Loan Actions" }));
    expect(await screen.findByRole("menuitem", { name: "Add a Penalty" })).toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: "Change the Rate" })).toBeNull();
  });

  it("shows each part of a loan we grant, and what was approved", async () => {
    const lent = { direction: "LENT", party_kind: "RELATED", facility: "PRIVATE_LOAN", interest_on: "BALANCE", schedule: [], principal: "1500000.00", agreed_principal: "2000000.00", parts: [{ on: "2026-01-15", principal: 500000 }, { on: "2026-02-20", principal: 1000000 }] };
    const { unmount } = page(lent);
    expect((await saysIt("of 2,000,000")).length).toBe(1);
    unmount();
    page(lent, undefined, `/treasury/financing/${ID(9)}?tab=money`);
    expect((await screen.findAllByText("Money Handed Over"))).toHaveLength(2);
    expect((await saysIt("1,000,000")).length).toBe(1);
  });

  it("asks for a fee paid on its own", async () => {
    pageWith({ fees_due: [{ debt_fee_id: ID(4), kind: "INSURANCE", label: null, due_on: "2026-02-20", amount: 180000, status: "DUE", debt_charge_id: null, cash_request_id: null, request_number: null, request_status: null }], schedule: [] });
    await userEvent.click(await screen.findByRole("button", { name: "Ask for Payment" }));
    const box = await screen.findByRole("dialog");
    await userEvent.click(within(box).getByRole("button", { name: "Ask for the Payment" }));
    await waitFor(() => expect(sent()).toEqual([[`POST /financing/${ID(9)}/ask-fee`, { debt_fee_id: ID(4), due_on: "2026-02-20", amount: 180000 }]]));
  });

  it("asks for the bank's new table once more than was due was paid", async () => {
    pageWith({ schedule: lines({ our_principal: null, our_interest: null }) });
    expect((await saysIt("The payments to come were worked out again.")).length).toBe(1);
  });

  it("settles a debt without money only with an account and a reason", async () => {
    page({ interest_on: "BALANCE", schedule: [] });
    await userEvent.click(await screen.findByRole("button", { name: "Loan Actions" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Settle Without Money" }));
    const box = await screen.findByRole("dialog");
    await userEvent.click(within(box).getByRole("button", { name: "Send for Approval" }));
    expect(await within(box).findByText("Choose the account.")).toBeInTheDocument();
    expect(within(box).getByText("Say why.")).toBeInTheDocument();
    expect(sent()).toEqual([]);
  });

  it("records a penalty at the rate agreed", async () => {
    page({ penalty: { amount: 1700, days: 12, lines: 1 } });
    await userEvent.click(await screen.findByRole("button", { name: "Loan Actions" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Add a Penalty" }));
    const box = await screen.findByRole("dialog");
    expect(within(box).getByText("By the rate agreed, 12 days late.")).toBeInTheDocument();
    await userEvent.click(within(box).getByRole("button", { name: "Send for Approval" }));
    await waitFor(() => expect(sent()).toHaveLength(1));
    expect(sent()[0]).toEqual([`POST /financing/${ID(9)}/penalty`, expect.objectContaining({ kind: "PENALTY", amount: 1700 })]);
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

  it("goes to the first box to complete", async () => {
    show(<LoanForm loan={null} startFrom={{ ...start, principal: "", people: [ID(3)] }} onClose={() => {}} onSaved={() => {}} />, { actions: ["create"] });
    fireEvent.click(await screen.findByRole("button", { name: "Send for Approval" }));
    await waitFor(() => expect(screen.getByLabelText(/Amount Borrowed/)).toHaveFocus());
    expect(calls).toEqual([]);
  });

  it("records somebody not listed yet, with no phone and no email", async () => {
    const saved = vi.fn();
    const person = { kind: "DIRECTOR" as const, name: "Example Director", contact_name: "", phone: "", email: "" };
    show(<LoanForm loan={null} startFrom={{ ...start, facility: "PRIVATE_LOAN", party_id: "new", party: person, people: [ID(3)] }} onClose={() => {}} onSaved={saved} />, { actions: ["create"], routes: { "/financing": loan({ status: "PENDING" }) } });
    fireEvent.click(await screen.findByRole("button", { name: "Send for Approval" }));
    await waitFor(() => expect(saved).toHaveBeenCalledTimes(1));
    expect(calls).toEqual([["POST /financing", expect.objectContaining({ party_id: null, party: expect.objectContaining({ kind: "DIRECTOR", name: "Example Director", phone: null, email: null }) })]]);
  });

  it("sends what was typed, once, when nothing is missing", async () => {
    const saved = vi.fn();
    show(<LoanForm loan={null} startFrom={{ ...start, people: [ID(3)] }} onClose={() => {}} onSaved={saved} />, { actions: ["create"], routes: { "/financing": loan({ status: "PENDING" }) } });
    fireEvent.click(await screen.findByRole("button", { name: "Send for Approval" }));
    await waitFor(() => expect(saved).toHaveBeenCalledTimes(1));
    expect(calls).toEqual([["POST /financing", expect.objectContaining({ party_id: ID(2), principal: 300000, interest_rate: 12, remind: expect.objectContaining({ user_ids: [ID(3)] }) })]]);
  });
});
