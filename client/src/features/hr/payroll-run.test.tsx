/**
 * The payroll run page (14790): what a payroll officer reads before submitting,
 * and the side-panel payslip a line opens. Rendered from the run detail the API
 * returns, through the real hooks, so the pre-flight filter, the deep link and
 * the confirm before posting are tested as a person meets them.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { screen, within, fireEvent, waitFor } from "@testing-library/react";
import { Route, Routes, useLocation } from "react-router-dom";
import { apiClientMock, apiError, authContextMock, renderScreen } from "@/test/screen-harness";
import { tokenStore } from "@/lib/token-store";
import { PayrollRunPage } from "./payroll-run";

vi.mock("@/lib/api-client", async () => apiClientMock());
vi.mock("@/app/auth/auth-context", async () => authContextMock());

const RUN = "run-1";

const slip = (over: Record<string, unknown> = {}) => ({
  base: 450000,
  gross: 475000,
  net_pay: 390000,
  cash_lines: [{ label: "Transport", amount: 25000, taxable: false }],
  benefits_in_kind: [],
  employee: { cnps_pension: 18900, irpp: 40000, cac: 4000, cfc: 4750, rav: 1950, tdl: 2500 },
  employer: { pension: 18900, family: 31500, injury: 8313, cfc: 7125, fne: 4750 },
  total_employee_deductions: 72100,
  total_post_tax_deductions: 0,
  employer_cost: 545588,
  employment: { days: 30, period_days: 30 },
  post_tax_deductions: [],
  warnings: [],
  ...over,
});

const items = [
  {
    payroll_run_item_id: "i-1",
    employee_id: "e-1",
    employee_name: "Ada Mbarga",
    job_title: "Dispatcher",
    staff_no: "S-001",
    gross: "475000.00",
    net_pay: "390000.00",
    previous_net: "390000.00",
    breakdown: slip(),
  },
  {
    payroll_run_item_id: "i-2",
    employee_id: "e-2",
    employee_name: "Ben Fotso",
    job_title: "Driver",
    staff_no: "S-002",
    gross: "300000.00",
    net_pay: "250000.00",
    previous_net: null,
    breakdown: slip({
      gross: 300000,
      net_pay: 250000,
      warnings: [{ code: "NO_CNPS_NUMBER" }],
    }),
  },
];

const checks = [
  { key: "computed", ok: true, count: 0 },
  { key: "attendance", ok: true, count: 0 },
  { key: "base_salary", ok: true, count: 0 },
  { key: "cnps_number", ok: false, count: 1 },
  { key: "legal_instrument", ok: true, count: 0 },
  { key: "deductions_taken", ok: true, count: 0 },
  { key: "withholding", ok: true, count: 0 },
  { key: "one_off_dated", ok: true, count: 0 },
];

const totals = {
  headcount: 2,
  gross: 775000,
  taxable_gross: 750000,
  benefits_in_kind: 0,
  absence: 0,
  unpaid_leave: 0,
  cnps_employee: 30000,
  irpp: 60000,
  cac: 6000,
  cfc_employee: 7750,
  rav: 3900,
  tdl: 5000,
  cnps_employer_pension: 30000,
  cnps_family: 52500,
  cnps_injury: 13563,
  cfc_employer: 11625,
  fne: 7750,
  other_deductions: 0,
  net: 640000,
  employee_statutory: 112650,
  employer_charges: 115438,
  employer_cost: 890438,
};

const detail = (status: string, over: Record<string, unknown> = {}) => ({
  payroll_run_id: RUN,
  entity_id: "ent-1",
  entity_name: "Acme Logistics SA",
  period_code: "2026-11",
  status,
  items,
  summary: {
    totals,
    remittance: {
      cnps: { lines: [{ key: "pension", employee: 30000, employer: 30000, total: 60000 }], total: 60000 },
      tax: { lines: [{ key: "irpp", employee: 60000, employer: 0, total: 60000 }], total: 60000 },
      net_pay: 640000,
      retained: 0,
      cash_out: 760000,
      balances: true,
    },
    change: null,
    checks,
    warnings: [{ code: "NO_CNPS_NUMBER", employee_id: "e-2", employee_name: "Ben Fotso", item_id: "i-2" }],
  },
  ...over,
});

/** Where the router is, so the deep link is asserted rather than assumed. */
function Where() {
  const loc = useLocation();
  return <output data-testid="where">{loc.pathname + loc.search}</output>;
}

function renderRun(
  status: string,
  path = `/hr/payroll/runs/${RUN}`,
  seals: unknown[] = [],
  over: Record<string, unknown> = {},
  extra: Record<string, unknown> = {},
) {
  return renderScreen(
    <>
      <Routes>
        <Route path="/hr/payroll/runs/:runId" element={<PayrollRunPage />} />
      </Routes>
      <Where />
    </>,
    {
      path,
      routes: {
        [`/payroll/${RUN}`]: detail(status, over),
        "/my-signature/apply-options": { seals, defaults: {} },
        ...extra,
      },
    },
  );
}

describe("payroll run page", () => {
  it("heads the page with the month and lists everybody on the run", async () => {
    renderRun("COMPUTED");
    expect(await screen.findByRole("heading", { level: 1, name: "November 2026 Payroll" })).toBeInTheDocument();
    expect(screen.getAllByText("Ada Mbarga").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Ben Fotso").length).toBeGreaterThan(0);
    expect(screen.getByRole("button", { name: "Submit for Approval" })).toBeInTheDocument();
    // Ben had no payslip last month.
    expect(screen.getAllByText("New").length).toBeGreaterThan(0);
  });

  it("names who the run does not pay, and why, even before it is computed (PAY-02)", async () => {
    renderRun("OPEN", undefined, [], {
      items: [],
      left_off: [
        { employee_id: "e-7", employee_name: "Cy Pending", paid_before: false, reason: "NO_START_DATE", on: null },
        { employee_id: "e-8", employee_name: "Dan Suspended", paid_before: true, reason: "SUSPENDED", on: "2026-10-20" },
      ],
    });
    expect(await screen.findByText("2 people are not on this payroll")).toBeInTheDocument();
    const rows = screen.getAllByRole("listitem").map((r) => r.textContent);
    // Paid last month and not this one comes first.
    expect(rows.findIndex((r) => r?.includes("Dan Suspended: Suspended since 20/10/2026 (paid last month)")))
      .toBeLessThan(rows.findIndex((r) => r?.includes("Cy Pending: Pending, no start date on file")));
    expect(rows.some((r) => r?.includes("Dan Suspended"))).toBe(true);
  });

  it("narrows the table to the people a failing check is about", async () => {
    renderRun("COMPUTED");
    const check = await screen.findByRole("button", { name: "1 without a CNPS number" });
    fireEvent.click(check);
    expect(check).toHaveAttribute("aria-pressed", "true");
    expect(screen.queryAllByText("Ada Mbarga")).toHaveLength(0);
    expect(screen.getAllByText("Ben Fotso").length).toBeGreaterThan(0);
    expect(screen.getByText("1 of 2 employees")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Show Everyone" }));
    expect(screen.getAllByText("Ada Mbarga").length).toBeGreaterThan(0);
  });

  it("opens a line's payslip beside the run and puts the employee in the address", async () => {
    renderRun("COMPUTED");
    fireEvent.click((await screen.findAllByText("Ada Mbarga"))[0]);
    const panel = await screen.findByRole("dialog", { name: "Ada Mbarga" });
    expect(screen.getByTestId("where")).toHaveTextContent(`/hr/payroll/runs/${RUN}?employee=e-1`);
    expect(within(panel).getByText("Statutory Deductions")).toBeInTheDocument();
    expect(within(panel).getByText("390,000 XAF")).toBeInTheDocument();

    fireEvent.click(within(panel).getByRole("button", { name: "Next employee" }));
    const ben = await screen.findByRole("dialog", { name: "Ben Fotso" });
    expect(screen.getByTestId("where")).toHaveTextContent("?employee=e-2");
    expect(within(ben).getByText("No CNPS number on the employee record.")).toBeInTheDocument();
    expect(within(ben).getByRole("button", { name: "Next employee" })).toBeDisabled();
  });

  it("opens straight onto a payslip from a deep link", async () => {
    renderRun("COMPUTED", `/hr/payroll/runs/${RUN}?employee=e-2`);
    expect(await screen.findByRole("dialog", { name: "Ben Fotso" })).toBeInTheDocument();
  });

  it("asks to look before submitting only while the run is still to submit", async () => {
    const at = `/hr/payroll/runs/${RUN}?employee=e-2`;
    const before = renderRun("COMPUTED", at);
    expect(await screen.findByText("Look at this before submitting")).toBeInTheDocument();
    before.unmount();
    for (const status of ["SUBMITTED", "VALIDATED", "DISBURSED"]) {
      const after = renderRun(status, at);
      expect(await screen.findByText("Noted when this pay was calculated")).toBeInTheDocument();
      expect(screen.queryByText("Look at this before submitting")).not.toBeInTheDocument();
      after.unmount();
    }
  });

  it("asks before posting, naming the cost, and posts nothing when the officer backs out", async () => {
    renderRun("APPROVED");
    fireEvent.click(await screen.findByRole("button", { name: "Validate and Post" }));
    const ask = await screen.findByRole("dialog", { name: "Validate and post the November 2026 payroll?" });
    expect(within(ask).getByText(/890,438 XAF/)).toBeInTheDocument();
    // Validating seals every payslip in the validator's name (14820), and this
    // validator has not been given the company's seal, so the dialog says so.
    expect(within(ask).getByText("Every payslip is sealed in your name.")).toBeInTheDocument();
    expect(within(ask).getByText(/payslips will be validated without it/)).toBeInTheDocument();
    fireEvent.click(within(ask).getByRole("button", { name: "Not Yet" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(screen.getByRole("button", { name: "Validate and Post" })).toBeEnabled();
  });

  it("offers to start a rejected month again", async () => {
    renderRun("REJECTED");
    expect(await screen.findByText("This run was rejected")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Start November 2026 Again" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Submit for Approval" })).not.toBeInTheDocument();
  });

  /* PAY-01 / PAY-03 (10/12/2026). The books start on 01/01/2027. */
  const books = { books_start: "2027-01-01", entry_id: null };

  it("says a month before the books start is paid without posting, and offers nothing to post", async () => {
    renderRun("DISBURSED", undefined, [], books);
    expect(await screen.findByText("Before the Books")).toBeInTheDocument();
    expect(
      screen.getByText("November 2026 is before your books start on 01/01/2027, so it is not posted. Its amounts belong in the opening balances."),
    ).toBeInTheDocument();
    expect(screen.queryByText("Not Posted")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Post to the Ledger" })).not.toBeInTheDocument();
  });

  it("names the company payroll cannot prepare, and offers no Compute that would be refused", async () => {
    renderRun("DRAFT", undefined, [], {
      items: [],
      blocked: { code: "PAYROLL_COUNTRY", message: "x", fields: { country: "DE", company: "Acme UG" } },
    });
    expect(await screen.findByText(/Acme UG is in Germany/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Compute/ })).not.toBeInTheDocument();
  });

  it("offers Post to the Ledger on a run validated without its entry, and asks first", async () => {
    renderRun("DISBURSED", undefined, [], { ...books, period_code: "2027-01" }, { [`/payroll/${RUN}/post`]: { payroll_run_id: RUN } });
    expect(await screen.findByText("Not Posted")).toBeInTheDocument();
    expect(screen.getByText("This run was validated without its ledger entry.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Post to the Ledger" }));
    const ask = await screen.findByRole("dialog", { name: "Post the January 2027 payroll to the ledger?" });
    expect(within(ask).getByText(/A run is posted once\./)).toBeInTheDocument();
    fireEvent.click(within(ask).getByRole("button", { name: "Post to the Ledger" }));
    expect(await screen.findByText("The payroll is posted to the ledger")).toBeInTheDocument();
  });

  it("shows why a posting was refused, in the server's words", async () => {
    const why = "The payroll could not be posted: January 2027 is closed in the books. Ask your accountant to reopen it. The run was not validated and nothing was changed.";
    renderRun("DISBURSED", undefined, [], { ...books, period_code: "2027-01" }, { [`/payroll/${RUN}/post`]: apiError(422, why, "PAYROLL_NOT_POSTED") });
    fireEvent.click(await screen.findByRole("button", { name: "Post to the Ledger" }));
    const ask = await screen.findByRole("dialog", { name: "Post the January 2027 payroll to the ledger?" });
    fireEvent.click(within(ask).getByRole("button", { name: "Post to the Ledger" }));
    expect(await screen.findByText("The payroll was not posted")).toBeInTheDocument();
    expect(screen.getByText(why)).toBeInTheDocument();
  });

  it("does not promise a posting when validating a month before the books", async () => {
    renderRun("APPROVED", undefined, [], books);
    fireEvent.click(await screen.findByRole("button", { name: "Validate and Post" }));
    const ask = await screen.findByRole("dialog", { name: "Validate the November 2026 payroll?" });
    expect(within(ask).getByText(/before your books start on 01\/01\/2027/)).toBeInTheDocument();
  });

  /* PSL-01 (review of 16/12/2026): TEST withholds every email by design, and
     Send Payslips still toasted "Sending the payslips by email". The CEO
     thought a payslip was lost. In TEST the panel says so before and after;
     LIVE is unchanged. */
  describe("payslip emails in Test", () => {
    afterEach(() => tokenStore.setEnv("live"));
    const kept = { ...books, items: items.map((i) => ({ ...i, payslip_emailed_at: null, payslip_email_error: "SUPPRESSED", has_email: true })) };

    it("says Test mode sends no email, and does not list withheld payslips as failures", async () => {
      tokenStore.setEnv("sandbox");
      renderRun("DISBURSED", undefined, [], kept, { [`/payroll/${RUN}/payslips/send`]: { queued: true } });
      expect(await screen.findByText("Test mode sends no email")).toBeInTheDocument();
      expect(screen.getByText(/kept back because Test mode sends no email/)).toBeInTheDocument();
      expect(screen.queryByText(/could not be sent/)).not.toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "Send Payslips" }));
      expect(await screen.findByText(/Test mode: no email was sent/)).toBeInTheDocument();
    });

    it("says nothing of the kind in Live", async () => {
      renderRun("DISBURSED", undefined, [], { ...books, items: items.map((i) => ({ ...i, payslip_emailed_at: null, has_email: true })) }, {
        [`/payroll/${RUN}/payslips/send`]: { queued: true },
      });
      fireEvent.click(await screen.findByRole("button", { name: "Send Payslips" }));
      expect(await screen.findByText("Sending the payslips by email")).toBeInTheDocument();
      expect(screen.queryByText("Test mode sends no email")).not.toBeInTheDocument();
    });
  });
});
