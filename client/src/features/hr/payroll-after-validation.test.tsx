/**
 * What happens to a payroll once it is right, or turns out wrong (22 Dec 2026).
 *
 * The owner's rule: cancel and run the month again while nobody is paid; once
 * they are, put it right on the next payslip. Around it: a payroll that no
 * longer says what people are owed cannot be submitted, the page says how much
 * Finance was asked for, and the Pay List names who has no account on file.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { Route, Routes } from "react-router-dom";
import { apiClientMock, authContextMock, renderScreen } from "@/test/screen-harness";

const calls = vi.hoisted(() => ({
  cancelPayrollRun: vi.fn(),
  discardPayrollRun: vi.fn(),
  correctPayslip: vi.fn(),
  withdrawArrears: vi.fn(),
  updateAdvance: vi.fn(),
  cancelAdvance: vi.fn(),
  downloadPayList: vi.fn(),
}));
vi.mock("@/lib/api-client", async () => apiClientMock());
vi.mock("@/app/auth/auth-context", async () => authContextMock());
vi.mock("@/lib/hr-api", async (orig) => ({ ...(await orig<typeof import("@/lib/hr-api")>()), ...calls }));

import { PayrollRunPage } from "./payroll-run";
import { DeductionsTab } from "./payroll-deductions";

const RUN = "run-1";
const slip = {
  base: 450000, gross: 475000, net_pay: 390000, cash_lines: [], benefits_in_kind: [],
  employee: {}, employer: {}, total_employee_deductions: 85000, total_post_tax_deductions: 0, employer_cost: 500000,
  employment: { days: 30, period_days: 30 }, post_tax_deductions: [], warnings: [],
};
const item = {
  payroll_run_item_id: "i-1", employee_id: "e-1", employee_name: "Ada Mbarga", staff_no: "S-001",
  gross: "475000.00", net_pay: "390000.00", previous_net: null, breakdown: slip,
};
const totals = Object.fromEntries(
  ["headcount", "gross", "taxable_gross", "benefits_in_kind", "absence", "unpaid_leave", "cnps_employee", "irpp", "cac", "cfc_employee", "rav", "tdl",
    "cnps_employer_pension", "cnps_family", "cnps_injury", "cfc_employer", "fne", "other_deductions", "net", "employee_statutory", "employer_charges", "employer_cost"]
    .map((k) => [k, k === "headcount" ? 1 : 1000]),
);

function open(status: string, over: Record<string, unknown> = {}, extra: Record<string, unknown> = {}, path = `/hr/payroll/runs/${RUN}`) {
  return renderScreen(
    <Routes>
      <Route path="/hr/payroll/runs/:runId" element={<PayrollRunPage />} />
      <Route path="/hr/payroll" element={<p>Payroll list</p>} />
    </Routes>,
    {
      path,
      routes: {
        [`/payroll/${RUN}`]: {
          payroll_run_id: RUN, entity_id: "ent-1", entity_name: "Acme Logistics SA", period_code: "2027-01", status, items: [item],
          books_start: "2027-01-01", entry_id: "je-1",
          summary: { totals, remittance: { cnps: { lines: [], total: 0 }, tax: { lines: [], total: 0 }, net_pay: 0, retained: 0, cash_out: 0, balances: true }, change: null, checks: [], warnings: [] },
          ...over,
        },
        "/my-signature/apply-options": { seals: [], defaults: {} },
        ...extra,
      },
    },
  );
}
/** Radix opens a menu on the pointer, not on the click. */
const openMenu = (name: string) => fireEvent.keyDown(screen.getAllByRole("button", { name })[0], { key: "Enter" });

beforeEach(() => Object.values(calls).forEach((f) => f.mockReset().mockResolvedValue({})));

describe("a payroll that is no longer right", () => {
  it("cannot be submitted, and names whose pay would be different", async () => {
    open("COMPUTED", { changed: [{ employee_id: "e-1", employee_name: "Ada Mbarga" }], blocked: null });
    expect(await screen.findByText("Something changed since this payroll was computed")).toBeInTheDocument();
    expect(screen.getByText("The pay of Ada Mbarga would be different now. Recompute, then submit.")).toBeInTheDocument();
    // Computing it again is the step now; the server would refuse the other.
    expect(screen.getByRole("button", { name: "Recompute" })).toBeEnabled();
    expect(screen.queryByRole("button", { name: "Submit for Approval" })).not.toBeInTheDocument();
  });

  it("says why it cannot be computed again, from the code and the people", async () => {
    open("COMPUTED", {
      changed: [],
      blocked: { code: "SALARY_CURRENCY", message: "x", fields: { employees: [{ employee_name: "Ada Mbarga", currency: "EUR" }] } },
    });
    expect(await screen.findByText("This payroll cannot be computed again")).toBeInTheDocument();
    expect(screen.getByText(/another currency: Ada Mbarga \(EUR\)/)).toBeInTheDocument();
  });

  it("is discarded before it is submitted, after a question", async () => {
    open("COMPUTED");
    await screen.findByRole("button", { name: "Submit for Approval" });
    openMenu("Payroll actions");
    fireEvent.click(await screen.findByRole("menuitem", { name: "Discard Payroll" }));
    const ask = await screen.findByRole("dialog", { name: "Discard the January 2027 payroll?" });
    expect(calls.discardPayrollRun).not.toHaveBeenCalled();
    fireEvent.click(within(ask).getByRole("button", { name: "Discard Payroll" }));
    await waitFor(() => expect(calls.discardPayrollRun).toHaveBeenCalledWith(RUN));
  });
});

describe("validating a payroll", () => {
  const validated = async (payment: unknown) => {
    // Nobody on it, so nothing asks for the validator's fingerprint.
    open("APPROVED", { items: [] }, { [`/payroll/${RUN}/status`]: { payroll_run_id: RUN, status: "VALIDATED", sealing: { sealed: 1, failed: 0 }, payment } });
    fireEvent.click(await screen.findByRole("button", { name: "Validate and Post" }));
    const ask = await screen.findByRole("dialog");
    expect(within(ask).getByText("Its payment request is prepared, and waits for approval.")).toBeInTheDocument();
    fireEvent.click(within(ask).getByRole("button", { name: "Validate and Post" }));
  };

  it("says the payment request it raised is sent for approval (BIL-09)", async () => {
    await validated({ cash_request_id: "cr-1", doc_number: null, status: "SUBMITTED", error: null });
    expect(await screen.findByText("The payment request is sent for approval.")).toBeInTheDocument();
  });

  it("says why when it could not be raised", async () => {
    await validated({ cash_request_id: null, doc_number: null, status: null, error: "Payment requests have no numbering yet" });
    expect(await screen.findByText("Validated, but its payment is not requested yet: Payment requests have no numbering yet")).toBeInTheDocument();
  });
});

describe("a validated payroll nobody was paid for", () => {
  const payment = { total: 390000, asked: 200000, paid: 0, left: 190000, requests: [{ cash_request_id: "cr-1", doc_number: "CR-0007", status: "SUBMITTED", amount: 200000 }] };

  it("says how much Finance was asked for, under which number, and what is left", async () => {
    open("VALIDATED", { payment });
    expect(await screen.findByText("CR-0007")).toBeInTheDocument();
    expect(screen.getByText("Not Asked Yet").nextSibling).toHaveTextContent("190,000");
    expect(screen.getByText("Asked of Finance").nextSibling).toHaveTextContent("200,000");
  });

  it("is cancelled with a reason, and not without one", async () => {
    open("VALIDATED", { payment });
    await screen.findByText("CR-0007");
    openMenu("Payroll actions");
    fireEvent.click(await screen.findByRole("menuitem", { name: "Cancel This Payroll" }));
    const ask = await screen.findByRole("dialog", { name: "Cancel the January 2027 payroll?" });
    expect(within(ask).getByText(/Its entry is reversed/)).toBeInTheDocument();
    const go = within(ask).getByRole("button", { name: "Cancel This Payroll" });
    fireEvent.click(go);
    expect(calls.cancelPayrollRun).not.toHaveBeenCalled();
    fireEvent.change(within(ask).getByRole("textbox"), { target: { value: "Wrong bonus" } });
    fireEvent.click(go);
    await waitFor(() => expect(calls.cancelPayrollRun).toHaveBeenCalledWith(RUN, "Wrong bonus"));
  });

  it("lists who to pay, and names who has no account on file", async () => {
    open("VALIDATED", { payment }, {
      [`/payroll/${RUN}/pay-list`]: {
        period_code: "2027-01", currency: "XAF", total: 390000, others: [{ label: "Court Attachment", amount: 20000 }],
        rows: [{ employee_id: "e-1", employee_name: "Ada Mbarga", payment_method: "BANK_TRANSFER", account: null, missing: true, net_pay: 390000 }],
      },
    });
    await screen.findByText("Asked of Finance");
    openMenu("Payroll actions");
    fireEvent.click(await screen.findByRole("menuitem", { name: "Pay List" }));
    const list = await screen.findByRole("dialog", { name: "Pay List, January 2027" });
    expect(await within(list).findByText("1 person has no account on file")).toBeInTheDocument();
    expect(within(list).getByText("Add it on the employee page: Ada Mbarga.")).toBeInTheDocument();
    expect(within(list).getByText("Court Attachment")).toBeInTheDocument();
    fireEvent.click(within(list).getByRole("button", { name: "Download Excel" }));
    await waitFor(() => expect(calls.downloadPayList).toHaveBeenCalledWith(RUN, "xlsx", "en", "Pay List January 2027.xlsx"));
  });
});

describe("a payroll that is paid", () => {
  const at = `/hr/payroll/runs/${RUN}?employee=e-1`;

  it("offers no cancelling, and corrects a payslip on the next one", async () => {
    calls.correctPayslip.mockResolvedValue({ kind: "ARREARS", pay_month: "2027-02" });
    open("DISBURSED", { corrections: [] }, {}, at);
    fireEvent.click(await screen.findByRole("button", { name: "Correct This Pay" }));
    const form = await screen.findByRole("dialog", { name: "Correct Ada Mbarga's January 2027 Pay" });
    fireEvent.change(within(form).getByLabelText(/^Gross Amount Owed/), { target: { value: "15000" } });
    fireEvent.change(within(form).getByLabelText(/^Reason/), { target: { value: "Transport left out" } });
    fireEvent.click(within(form).getByRole("button", { name: "Correct on the Next Payslip" }));
    await waitFor(() => expect(calls.correctPayslip).toHaveBeenCalledWith("i-1", { kind: "ARREARS", amount: 15000, reason: "Transport left out" }));
    expect(await screen.findByText(/15,000 XAF will be paid to Ada Mbarga with the February 2027 payroll/)).toBeInTheDocument();
    expect(screen.queryByText("Cancel This Payroll")).not.toBeInTheDocument();
  });

  it("shows arrears still waiting, and takes them back after a question", async () => {
    open("DISBURSED", { corrections: [{ payroll_run_item_id: "i-1", employee_id: "e-1", amount: 15000, pay_month: "2027-02", status: "PENDING" }] }, {}, at);
    expect(await screen.findByText("15,000 XAF will be paid with the February 2027 payroll.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Take Back" }));
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Take back these arrears?" })).getByRole("button", { name: "Take Back Arrears" }));
    await waitFor(() => expect(calls.withdrawArrears).toHaveBeenCalledWith("i-1"));
  });
});

describe("the Deductions tab", () => {
  /** The row opens the deduction; what can be done to it is in its window (APP-51). */
  const openDeduction = async () => {
    fireEvent.click((await screen.findAllByText("Ada Mbarga"))[0]);
    await screen.findByRole("dialog", { name: "Salary Advance" });
  };
  const advance = {
    salary_advance_id: "adv-1", employee_id: "e-1", employee_name: "Ada Mbarga", kind: "ADVANCE", amount: 60000, outstanding: 60000, recovered: 0,
    monthly: 20000, start_period: "2027-01", status: "ACTIVE", legal_basis: "NONE", payment_state: "NOT_PAID", paid_out: 0, repayments: [],
  };
  const tab = (over: Record<string, unknown> = {}, summary: Record<string, unknown> = {}) =>
    renderScreen(<DeductionsTab creating={null} onCreatingChange={() => {}} />, {
      path: "/hr/payroll?tab=deductions",
      routes: {
        "/payroll/advances": [{ ...advance, ...over }],
        "/payroll/advances/summary": { active: 1, outstanding: 60000, monthly: 0, next_period: "2027-01", monthly_error: null, not_paid_out: 1, unbacked: 0, ...summary },
        "/payroll/advance-requests": [],
      },
    });

  it("says an advance was not paid out, and marks it handed over on a day", async () => {
    tab();
    // The figure above the table, and the row itself.
    await waitFor(() => expect(screen.getAllByText("Not Paid Out").length).toBeGreaterThan(1));
    await openDeduction();
    openMenu("Deduction actions");
    fireEvent.click(await screen.findByRole("menuitem", { name: "Mark as Paid Out" }));
    const ask = await screen.findByRole("dialog", { name: "Ada Mbarga already has the money?" });
    fireEvent.click(within(ask).getByRole("button", { name: "Mark as Paid Out" }));
    await waitFor(() => expect(calls.updateAdvance).toHaveBeenCalledWith("adv-1", { paid_outside: true, paid_outside_on: expect.stringMatching(/^\d{4}-\d\d-\d\d$/) }));
  });

  it("cancels one with a reason, and says what happens to money already out", async () => {
    tab({ payment_state: "PAID", paid_out: 60000 });
    await screen.findAllByText("Paid Out");
    await openDeduction();
    openMenu("Deduction actions");
    expect(screen.queryByRole("menuitem", { name: "Mark as Paid Out" })).not.toBeInTheDocument();
    fireEvent.click(await screen.findByRole("menuitem", { name: "Cancel Deduction" }));
    const ask = await screen.findByRole("dialog", { name: "Cancel this deduction for Ada Mbarga?" });
    expect(within(ask).getByText(/so Ada Mbarga keeps the/)).toBeInTheDocument();
    fireEvent.change(within(ask).getByRole("textbox"), { target: { value: "Recorded twice" } });
    fireEvent.click(within(ask).getByRole("button", { name: "Cancel Deduction" }));
    await waitFor(() => expect(calls.cancelAdvance).toHaveBeenCalledWith("adv-1", "Recorded twice"));
  });

  it("says when what the next payroll takes could not be worked out", async () => {
    tab({}, { monthly_error: { code: "PAYROLL_COUNTRY", message: "x", fields: { country: "DE" } } });
    expect(await screen.findByText("What the next payroll takes is not complete")).toBeInTheDocument();
    expect(screen.getByText(/This one is in Germany/)).toBeInTheDocument();
  });
});

describe("a role that does not see what people are paid", () => {
  const hidden = { pay_hidden: true, items: [{ ...item, gross: null, net_pay: null, breakdown: { employment: { days: 30, period_days: 30 }, warnings: [] } }] };

  it("reads the totals and who is on the payroll, and opens nobody's payslip", async () => {
    open("VALIDATED", hidden, {}, `/hr/payroll/runs/${RUN}?employee=e-1`);
    expect(await screen.findByText("Your role does not see what each person is paid. The totals are above.")).toBeInTheDocument();
    expect(screen.queryAllByRole("columnheader", { name: "Net Pay" })).toHaveLength(0);
    screen.getAllByText("Ada Mbarga").forEach((n) => fireEvent.click(n));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("is not told so when it does see them", async () => {
    open("VALIDATED");
    expect((await screen.findAllByRole("columnheader", { name: "Net Pay" })).length).toBeGreaterThan(0);
    expect(screen.queryByText(/does not see what each person is paid/)).toBeNull();
  });
});
