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
// The Pay tab confirms receipt with Apply My Signature (14810), whose proof
// sheet reads the signed-in person.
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
  "/appraisals/mine": [],
  "/appraisals/reviews/mine": [
    { appraisal_review_id: "r1", appraisal_cycle_id: "c1", employee_id: "e1", cycle_name: "2026 Annual Review", status: "SUBMITTED" },
  ],
  "/leave/mine/balances": [
    { leave_type_id: "lt1", code: "ANNUAL", name: "Annual leave", is_paid: true, period_year: 2026, accrued: 18, carried: 2, taken: 6, balance: 14 },
  ],
  "/leave/mine": [{ leave_request_id: "l1", kind: "leave", leave_type_name: "Annual leave", starts_on: "2026-08-03", ends_on: "2026-08-07", days: 5, status: "APPROVED" }],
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
    expect(names()).toEqual(["Overview", "Attendance", "Leave", "Pay", "Reviews1", "Contracts", "Discipline1"]);
  });

  it("opens on what is waiting on the employee, then the four figures", async () => {
    open();
    expect(await screen.findByText("Late arrival on 12/11")).toBeInTheDocument();
    expect(screen.getByText("2026 Annual Review")).toBeInTheDocument();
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
    expect(screen.getByText("Being Repaid")).toBeInTheDocument();
  });

  it("deep-links to Leave, with the balance and a request form", async () => {
    const user = open("/workspace/my-hr?tab=leave");
    expect(await screen.findByText("Annual leave", { selector: "p" })).toBeInTheDocument();
    expect(screen.getByText("20 earned, 6 taken, 2026")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Request Leave" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("combobox", { name: "Type" })).toHaveDisplayValue(/Annual leave/);
    expect(within(dialog).getByRole("button", { name: "Send Request" })).toBeDisabled();
  });

  it("keeps queries and sanctions under Discipline", async () => {
    open("/workspace/my-hr?tab=discipline");
    expect(await screen.findByText("Late arrival on 12/11")).toBeInTheDocument();
    expect(screen.getByText("Missing timesheet")).toBeInTheDocument();
    expect(screen.getByText("Nothing on your disciplinary record.")).toBeInTheDocument();
  });
});
