/**
 * My HR as a tab of My Workspace (3 Dec 2026): seven tabs, the Overview
 * putting what is waiting on the employee before any figure, and the two old
 * pages' content (payslip PDFs and the leave form from /self-service, queries
 * and reviews from /my-hr) in one place.
 */
import { describe, it, expect, vi } from "vitest";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useLocation } from "react-router-dom";
import { apiClientMock, authContextMock, renderScreen } from "@/test/screen-harness";
import { MyHrPage } from "./my-hr";

vi.mock("@/lib/api-client", async () => apiClientMock());
// Only the cancel call is replaced, so a test can see what it was sent.
const cancelMyLeave = vi.fn();
vi.mock("@/lib/hr-api", async () => {
  const actual = await vi.importActual<typeof import("@/lib/hr-api")>("@/lib/hr-api");
  return { ...actual, cancelMyLeave: (...a: unknown[]) => cancelMyLeave(...a) };
});
// The Pay tab's Confirm Receipt and the advance dialog's signing step both
// read who is signed in.
vi.mock("@/app/auth/auth-context", async () => authContextMock());

const ROUTES = {
  "/hr/queries/mine": [
    {
      hr_query_id: "q1",
      subject: "Late arrival on 12/11",
      body: "You arrived at 09:40.",
      severity: "WARNING",
      status: "OPEN",
      due_at: "2026-12-05",
      created_at: "2026-12-01",
    },
    { hr_query_id: "q2", subject: "Missing timesheet", body: "…", severity: "INFO", status: "RESPONDED", response: "Sent." },
  ],
  "/hr/sanctions/mine": [],
  "/appraisals/reviews/mine": [
    {
      appraisal_review_id: "r1",
      appraisal_cycle_id: "c1",
      cycle_name: "2026 Annual Review",
      cycle_status: "RELEASED",
      status: "SUBMITTED",
      scores_visible: true,
      action: "respond",
      lines: [],
    },
  ],
  "/leave/mine/balances": [
    { leave_type_id: "lt1", code: "ANNUAL", name: "Annual leave", is_paid: true, period_year: 2026, accrued: 18, carried: 2, taken: 6, balance: 14 },
  ],
  "/leave/mine": [
    { leave_request_id: "l1", kind: "leave", leave_type_name: "Annual leave", starts_on: "2026-08-03", ends_on: "2026-08-07", days: 5, status: "APPROVED" },
    {
      leave_request_id: "l2",
      kind: "leave",
      leave_type_name: "Annual leave",
      starts_on: "2026-12-07",
      ends_on: "2026-12-08",
      days: 2,
      status: "CANCELLED",
      cancel_note: "Plans changed",
    },
    { leave_request_id: "l3", kind: "leave", leave_type_name: "Sick leave", starts_on: "2099-03-02", ends_on: "2099-03-03", days: 2, status: "APPROVED" },
    { leave_request_id: "l4", kind: "leave", leave_type_name: "Unpaid leave", starts_on: "2099-05-04", ends_on: "2099-05-05", days: 2, status: "REQUESTED" },
  ],
  "/payroll/mine": [
    { payroll_run_item_id: "p11", period_code: "2026-11", gross: 250000, net_pay: 185000, status: "DISBURSED" },
    { payroll_run_item_id: "p10", period_code: "2026-10", gross: 250000, net_pay: 184000, status: "DISBURSED" },
  ],
  "/payroll/advances/mine": [
    {
      salary_advance_id: "a1",
      employee_id: "e1",
      kind: "ADVANCE",
      amount: 150000,
      instalments: 3,
      instalment_amount: 50000,
      first_period_code: "2026-11",
      status: "ACTIVE",
      recovered: 100000,
      outstanding: 50000,
    },
  ],
  // Asked for and never signed: HR cannot see it until the employee signs.
  "/payroll/advance-requests/mine": [
    {
      salary_advance_request_id: "ar1",
      employee_id: "e1",
      employee_name: "Awa Nde",
      requested_on: "2026-12-03",
      currency: "XAF",
      amount: 60000,
      instalments: 2,
      instalment_amount: 30000,
      last_instalment_amount: 30000,
      first_period_code: "2027-01",
      last_period_code: "2027-02",
      status: "AWAITING_SIGNATURE",
      agreement_ref: "salary_advance_agreement:ar1",
    },
  ],
  "/contracts/mine": [],
  "/attendance/analytics/mine": { kpis: { expected_days: 20, attended_days: 19, absent_days: 1 } },
};

function Where() {
  const loc = useLocation();
  return <div data-testid="where">{loc.pathname + loc.search}</div>;
}

function open(path = "/workspace/my-hr") {
  renderScreen(
    <>
      <MyHrPage />
      <Where />
    </>,
    { routes: ROUTES, path },
  );
  return userEvent.setup();
}

describe("My HR", () => {
  it("has the seven tabs, with a count only where there is something to do", async () => {
    open();
    const nav = screen.getByRole("navigation", { name: "My HR sections" });
    const names = () => within(nav).getAllByRole("button").map((t) => t.textContent);
    expect(names().map((x) => x?.replace(/\d+$/, ""))).toEqual([
      "Overview",
      "Attendance",
      "Leave",
      "Pay",
      "Reviews",
      "Contracts",
      "Discipline",
    ]);
    expect(within(nav).getByRole("button", { name: "Overview" })).toHaveAttribute("aria-current", "page");
    await screen.findByText("Late arrival on 12/11");
    await screen.findByText(/Sign for your/);
    expect(names()).toEqual(["Overview", "Attendance", "Leave", "Pay1", "Reviews1", "Contracts", "Discipline1"]);
  });

  it("opens on what is waiting on the employee, then the four figures", async () => {
    open();
    expect(await screen.findByText("Late arrival on 12/11")).toBeInTheDocument();
    expect(screen.getByText("2026 Annual Review")).toBeInTheDocument();
    expect(await screen.findByText(/Sign for your 60,000(\.00)? XAF advance/)).toBeInTheDocument();
    // The answered query is not waiting on anybody.
    expect(screen.queryByText("Missing timesheet")).not.toBeInTheDocument();
    expect(await screen.findByText("14 days")).toBeInTheDocument();
    expect(screen.getByText(/185,000|185 000/)).toBeInTheDocument();
    expect(screen.getByText(/50,000|50 000/)).toBeInTheDocument();
    expect(await screen.findByText("19 of 20 days")).toBeInTheDocument();
  });

  it("answers a query from the Overview", async () => {
    const user = open();
    await user.click(await screen.findByRole("button", { name: "Answer" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("You arrived at 09:40.")).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Send Response" })).toBeDisabled();
  });

  it("a figure opens the tab behind it, and the tab is in the address", async () => {
    const user = open();
    await user.click(await screen.findByText("Last Net Pay"));
    expect(screen.getByTestId("where").textContent).toBe("/workspace/my-hr?tab=pay");
    expect(await screen.findByText("November 2026")).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Download PDF" })).toHaveLength(2);
    // Payslips alone: the other two lists are a sub-tab away.
    expect(screen.queryByText("Being Repaid")).not.toBeInTheDocument();
  });

  it("reopens an unsigned request at its signature instead of asking for a second one", async () => {
    const user = open();
    await screen.findByText(/Sign for your/);
    await user.click(screen.getByRole("button", { name: "Request an Advance" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("heading", { name: "Sign the Agreement" })).toBeInTheDocument();
    // No signature saved on My Signature here: it says where to add one.
    expect(await within(dialog).findByText("Add your signature first.")).toBeInTheDocument();
    expect(within(dialog).getByRole("link", { name: "Open My Signature" })).toHaveAttribute("href", "/workspace/my-signature");
    expect(within(dialog).getByRole("button", { name: "Apply My Signature" })).toBeDisabled();
  });

  it("deep-links to Leave, with the balance and a request form", async () => {
    const user = open("/workspace/my-hr?tab=leave");
    expect(await screen.findByText("Annual leave", { selector: "p" })).toBeInTheDocument();
    expect(screen.getByText("20 earned, 6 taken, 2026")).toBeInTheDocument();
    // One list at a time: the balance is showing, the requests are a sub-tab away.
    expect(screen.queryByText("Plans changed")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Request Leave" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("combobox", { name: "Type" })).toHaveDisplayValue(/Annual leave/);
    expect(within(dialog).getByRole("button", { name: "Send Request" })).toBeDisabled();
  });

  it("keeps queries and sanctions under Discipline, one at a time", async () => {
    const user = open("/workspace/my-hr?tab=discipline");
    expect(await screen.findByText("Late arrival on 12/11")).toBeInTheDocument();
    expect(screen.getByText("Missing timesheet")).toBeInTheDocument();
    expect(screen.queryByText("Nothing on your disciplinary record.")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /Sanctions/ }));
    expect(await screen.findByText("Nothing on your disciplinary record.")).toBeInTheDocument();
    expect(screen.queryByText("Late arrival on 12/11")).not.toBeInTheDocument();
    expect(screen.getByTestId("where").textContent).toBe("/workspace/my-hr?tab=discipline&view=sanctions");
  });

  it("shows payslips alone under Pay, with advances and deductions a sub-tab each", async () => {
    const user = open("/workspace/my-hr?tab=pay");
    expect(await screen.findByText("November 2026")).toBeInTheDocument();
    expect(screen.queryByText("Being Repaid")).not.toBeInTheDocument();
    expect(screen.queryByText("Awaiting Your Signature")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /Advance Requests/ }));
    expect(await screen.findByText("Awaiting Your Signature")).toBeInTheDocument();
    expect(screen.queryByText("November 2026")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /Advances and Deductions/ }));
    expect(await screen.findByText("Being Repaid")).toBeInTheDocument();
  });

  it("opens the right sub-tab from a link that names only the sub-tab", async () => {
    // What ⌘K opens: `?tab=payslips`, not `?tab=pay&view=payslips`.
    open("/workspace/my-hr?tab=deductions");
    expect(await screen.findByText("Being Repaid")).toBeInTheDocument();
    expect(screen.getByTestId("where").textContent).toBe("/workspace/my-hr?tab=pay&view=deductions");
  });

  it("says why a leave was cancelled, under Requests", async () => {
    const user = open("/workspace/my-hr?tab=leave");
    await user.click(await screen.findByRole("button", { name: /My Requests/ }));
    expect(await screen.findByText("Plans changed")).toBeInTheDocument();
  });

  it("lets the employee cancel approved leave that has not ended, or withdraw a pending one", async () => {
    open("/workspace/my-hr?tab=requests");
    await screen.findByText("Sick leave");
    // Over in August 2026: HR's to change. Already cancelled: nothing to do.
    expect(screen.getAllByRole("button", { name: "Cancel Leave" })).toHaveLength(1);
    expect(screen.getAllByRole("button", { name: "Withdraw Request" })).toHaveLength(1);
  });

  it("will not cancel without a note, and sends the note when there is one", async () => {
    cancelMyLeave.mockReset().mockResolvedValue({});
    const user = open("/workspace/my-hr?tab=requests");
    await screen.findByText("Sick leave");
    await user.click(screen.getByRole("button", { name: "Cancel Leave" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Cancel Leave" }));
    expect(cancelMyLeave).not.toHaveBeenCalled();
    await user.type(within(dialog).getByRole("textbox"), "Trip postponed");
    await user.click(within(dialog).getByRole("button", { name: "Cancel Leave" }));
    expect(cancelMyLeave).toHaveBeenCalledWith("l3", "Trip postponed");
  });

  it("drops the sub-tab when the tab changes", async () => {
    const user = open("/workspace/my-hr?tab=pay&view=deductions");
    await screen.findByText("Being Repaid");
    await user.click(within(screen.getByRole("navigation", { name: "My HR sections" })).getByRole("button", { name: /Leave/ }));
    expect(screen.getByTestId("where").textContent).toBe("/workspace/my-hr?tab=leave");
  });
});
