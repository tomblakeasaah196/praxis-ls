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
import { apiClientMock, apiError, authContextMock, renderScreen, type RouteFixture } from "@/test/screen-harness";
import { MyHrPage, RequestLeaveForm } from "./my-hr";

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
// The hub strip is published on context by the shell, which this file does not
// mount, so the real <HubTabs /> draws nothing here. A marker stands in for it,
// which is what lets a test see that the page asks for the strip at all.
vi.mock("@/components/tabbed-hub", async () => {
  const actual = await vi.importActual<typeof import("@/components/tabbed-hub")>("@/components/tabbed-hub");
  return { ...actual, HubTabs: () => <nav aria-label="My Workspace sections" /> };
});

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
  "/attendance/analytics/mine": { kpis: { expected_days: 20, attended_days: 19, absent_days: 1, owed_settled_days: 20, owed_attended_days: 19 } },
};

function Where() {
  const loc = useLocation();
  return <div data-testid="where">{loc.pathname + loc.search}</div>;
}

function open(path = "/workspace/my-hr", routes: Record<string, RouteFixture> = {}) {
  renderScreen(
    <>
      <MyHrPage />
      <Where />
    </>,
    { routes: { ...ROUTES, ...routes }, path },
  );
  return userEvent.setup();
}

describe("My HR", () => {
  it("has the nine tabs, with a count only where there is something to do", async () => {
    open();
    const nav = screen.getByRole("navigation", { name: "My HR sections" });
    const names = () => within(nav).getAllByRole("button").map((t) => t.textContent);
    expect(names().map((x) => x?.replace(/\d+$/, ""))).toEqual([
      "Overview",
      "Attendance",
      "Leave",
      "Pay",
      "Reviews",
      "Trainings",
      "Contracts",
      "Documents",
      "Discipline",
    ]);
    expect(within(nav).getByRole("button", { name: "Overview" })).toHaveAttribute("aria-current", "page");
    await screen.findByText("Late arrival on 12/11");
    await screen.findByText(/Sign for your/);
    expect(names()).toEqual(["Overview", "Attendance", "Leave", "Pay1", "Reviews1", "Trainings", "Contracts", "Documents", "Discipline1"]);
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
    expect(screen.getByText("2026: 20 earned, 6 taken")).toBeInTheDocument();
    // One list at a time: the balance is showing, the requests are a sub-tab away.
    expect(screen.queryByText("Plans changed")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Request Leave" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("combobox", { name: "Type" })).toHaveTextContent(/Annual leave/);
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
    await user.click(await screen.findByRole("button", { name: /My Leave Requests/ }));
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
    expect(await screen.findByText("Leave cancelled")).toBeInTheDocument();
  });

  // The days taken stay taken, so "cancel" on the list promised what the window it opens does not do.
  it("ends leave already under way, in the list, the window and the message", async () => {
    cancelMyLeave.mockReset().mockResolvedValue({});
    const user = open("/workspace/my-hr?tab=requests", {
      "/leave/mine": [
        { leave_request_id: "l5", kind: "leave", leave_type_name: "Annual leave", starts_on: "2020-01-06", ends_on: "2099-01-09", days: 4, status: "APPROVED" },
      ],
    });
    await user.click(await screen.findByRole("button", { name: "End Early" }));
    expect(screen.queryByRole("button", { name: "Cancel Leave" })).not.toBeInTheDocument();
    const dialog = await screen.findByRole("dialog", { name: "End this leave early?" });
    await user.type(within(dialog).getByRole("textbox"), "Needed at the port");
    await user.click(within(dialog).getByRole("button", { name: "End Early" }));
    expect(cancelMyLeave).toHaveBeenCalledWith("l5", "Needed at the port");
    expect(await screen.findByText("Leave ended early")).toBeInTheDocument();
    expect(screen.queryByText("Leave cancelled")).not.toBeInTheDocument();
  });

  it("drops the sub-tab when the tab changes", async () => {
    const user = open("/workspace/my-hr?tab=pay&view=deductions");
    await screen.findByText("Being Repaid");
    await user.click(within(screen.getByRole("navigation", { name: "My HR sections" })).getByRole("button", { name: /Leave/ }));
    expect(screen.getByTestId("where").textContent).toBe("/workspace/my-hr?tab=leave");
  });
});

describe("My HR under My Workspace (audit item 1)", () => {
  it("carries the My Workspace crumb and the hub's section strip, as Today does", async () => {
    open();
    expect(await screen.findByRole("link", { name: "My Workspace" })).toHaveAttribute("href", "/workspace");
    expect(screen.getByRole("navigation", { name: "My Workspace sections" })).toBeInTheDocument();
  });
});

describe("an account with no employee record (audit item 51)", () => {
  const UNLINKED = { "/employees/mine": { linked: false, employee: null } };
  const NOT_LINKED = "Your account is not linked to an employee record. Ask HR to link it.";

  it("says so, and offers nothing that would only be refused", async () => {
    open("/workspace/my-hr", UNLINKED);
    expect(await screen.findByText(NOT_LINKED)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Request Leave" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Request an Advance" })).not.toBeInTheDocument();
  });

  it("offers no Request Leave on either Leave view", async () => {
    const user = open("/workspace/my-hr?tab=leave", UNLINKED);
    await screen.findByText(NOT_LINKED);
    expect(screen.queryByRole("button", { name: "Request Leave" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /My Leave Requests/ }));
    await screen.findByText("Sick leave");
    expect(screen.queryByRole("button", { name: "Request Leave" })).not.toBeInTheDocument();
  });

  it("offers no Request an Advance under Pay", async () => {
    open("/workspace/my-hr?tab=pay&view=advance-requests", UNLINKED);
    await screen.findByText(NOT_LINKED);
    await screen.findByText("Awaiting Your Signature");
    expect(screen.queryByRole("button", { name: "Request an Advance" })).not.toBeInTheDocument();
  });

  it("keeps every button for a linked account, and says nothing about linking", async () => {
    open("/workspace/my-hr", { "/employees/mine": { linked: true, employee: { employee_id: "e1" } } });
    expect(await screen.findByRole("button", { name: "Request Leave" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Request an Advance" })).toBeInTheDocument();
    expect(screen.queryByText(NOT_LINKED)).not.toBeInTheDocument();
  });

  it("does not call a failed check unlinked", async () => {
    open("/workspace/my-hr", {
      "/employees/mine": apiError(500, "The server did not answer."),
      // Its own read, under the same prefix: answered, so only the link check fails.
      "/employees/mine/papers": { documents: [], requests: [], types: [] },
    });
    await screen.findByText("Late arrival on 12/11");
    expect(screen.getByRole("button", { name: "Request Leave" })).toBeInTheDocument();
    expect(screen.queryByText(NOT_LINKED)).not.toBeInTheDocument();
  });
});

describe("a read that failed is said as a failure (audit item 52)", () => {
  it("never reads a failed list of queries as nothing waiting", async () => {
    open("/workspace/my-hr", { "/hr/queries/mine": apiError(500, "Queries could not be loaded.") });
    expect(await screen.findByText("Queries could not be loaded.")).toBeInTheDocument();
    expect(screen.queryByText("Nothing is waiting on you.")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument();
  });

  it("shows no 0 owed when the advances could not be read", async () => {
    open("/workspace/my-hr", { "/payroll/advances/mine": apiError(500, "Advances could not be loaded.") });
    expect(await screen.findByText("Advances could not be loaded.")).toBeInTheDocument();
    const tile = screen.getByText("Advance Owed").closest("button")!;
    expect(tile.textContent).not.toMatch(/\d/);
    expect(tile.textContent).not.toMatch(/—/);
  });

  it("says nothing is waiting only once every read has answered with nothing", async () => {
    open("/workspace/my-hr", {
      "/hr/queries/mine": [],
      "/appraisals/reviews/mine": [],
      "/payroll/advance-requests/mine": [],
    });
    expect(await screen.findByText("Nothing is waiting on you.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Retry" })).not.toBeInTheDocument();
  });
});

describe("sanctions say whether they are still in force (audit item 54)", () => {
  it("pills a lifted sanction Lifted and an active one In Effect", async () => {
    open("/workspace/my-hr?tab=discipline&view=sanctions", {
      "/hr/sanctions/mine": [
        { hr_sanction_id: "s1", type: "WARNING", reason: "Late three times", status: "ACTIVE", effective_date: "2026-11-02" },
        {
          hr_sanction_id: "s2",
          type: "SUSPENSION",
          reason: "Left the yard open",
          status: "LIFTED",
          effective_date: "2026-03-02",
          end_date: "2026-03-09",
        },
      ],
    });
    const active = (await screen.findByText("Late three times")).closest(".lux-card") as HTMLElement;
    const lifted = screen.getByText("Left the yard open").closest(".lux-card") as HTMLElement;
    expect(within(active).getByText("Warning")).toBeInTheDocument();
    expect(within(active).getByText("In Effect")).toBeInTheDocument();
    expect(within(active).queryByText("Lifted")).not.toBeInTheDocument();
    expect(within(lifted).getByText("Suspension")).toBeInTheDocument();
    expect(within(lifted).getByText("Lifted")).toBeInTheDocument();
    expect(within(lifted).queryByText("In Effect")).not.toBeInTheDocument();
  });
});

describe("a sent request says it was sent (audit item 55)", () => {
  it("confirms a leave request with a toast and closes the form", async () => {
    const user = open("/workspace/my-hr?tab=leave");
    await user.click(await screen.findByRole("button", { name: "Request Leave" }));
    const dialog = await screen.findByRole("dialog");
    // `DateField` is day-first and masks as you type: eight digits.
    await user.type(within(dialog).getByRole("textbox", { name: /^From/ }), "02032099");
    await user.type(within(dialog).getByRole("textbox", { name: /^To/ }), "06032099");
    await user.click(within(dialog).getByRole("button", { name: "Send Request" }));
    expect(await screen.findByText("Leave request sent to HR.")).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("confirms an answered query with a toast and closes the dialog", async () => {
    const user = open();
    await user.click(await screen.findByRole("button", { name: "Answer" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByRole("textbox"), "The bus broke down.");
    await user.click(within(dialog).getByRole("button", { name: "Send Response" }));
    expect(await screen.findByText("Response sent to HR.")).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});

// Found filming My Workspace part 2: the server refuses an overlapping request
// with a message written for HR, "This overlaps leave already booked for that
// person", and the dated sentence an employee can act on rode along per field and
// was never shown.
describe("a refused leave request says why, under the date", () => {
  it("shows the overlap with its dates under From, not the message written for HR", async () => {
    renderScreen(
      <RequestLeaveForm
        balances={[{ leave_type_id: "lt-1", code: "ANNUAL", name: "Annual leave", balance: 22.5 } as never]}
        onClose={() => {}}
        onSaved={() => {}}
      />,
      {
        routes: {
          "/leave/mine": apiError(409, "This overlaps leave already booked for that person", "LEAVE_OVERLAP", {
            starts_on: ["Overlaps leave already requested from 21/12/2026 to 24/12/2026."],
          }),
        },
      },
    );
    const user = userEvent.setup();
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByRole("textbox", { name: /^From/ }), "22122026");
    await user.type(within(dialog).getByRole("textbox", { name: /^To/ }), "31122026");
    await user.click(within(dialog).getByRole("button", { name: "Send Request" }));
    expect(await within(dialog).findByText("Overlaps leave already requested from 21/12/2026 to 24/12/2026.")).toBeInTheDocument();
    expect(within(dialog).queryByText(/that person/)).not.toBeInTheDocument();
    // Moving a date takes the complaint away: it was about the dates as they were.
    await user.clear(within(dialog).getByRole("textbox", { name: /^From/ }));
    expect(within(dialog).queryByText(/^Overlaps leave/)).not.toBeInTheDocument();
  });
});

describe("appraisals switched off for the company (audit item 57)", () => {
  const OFF = {
    "/appraisals/reviews/mine": apiError(403, "Feature appraisals is off for this tenant", "FEATURE_DISABLED"),
  };

  it("says reviews are not turned on, never the server's words", async () => {
    open("/workspace/my-hr?tab=reviews", OFF);
    expect(await screen.findByText("Performance reviews are not turned on for your company.")).toBeInTheDocument();
    expect(screen.queryByText(/Feature appraisals is off/)).not.toBeInTheDocument();
  });

  it("drops the Reviews tab, and the Overview does not call it a failure", async () => {
    open("/workspace/my-hr", OFF);
    await screen.findByText("Late arrival on 12/11");
    const nav = screen.getByRole("navigation", { name: "My HR sections" });
    expect(within(nav).queryByRole("button", { name: /Reviews/ })).not.toBeInTheDocument();
    expect(screen.queryByText(/Feature appraisals is off/)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Retry" })).not.toBeInTheDocument();
  });
});

describe("contracts are named as their reading dialog names them", () => {
  it("says Employment Contract, not the bare kind", async () => {
    open("/workspace/my-hr?tab=contracts", {
      "/contracts/mine": [
        { hr_contract_id: "k1", kind: "EMPLOYMENT", status: "SIGNED", effective_on: "2026-01-05" },
        { hr_contract_id: "k2", kind: "OFFER_LETTER", status: "ISSUED", effective_on: "2026-12-01" },
        { hr_contract_id: "k3", kind: "AMENDMENT", title: "Salary review 2027", status: "ISSUED", effective_on: "2027-01-01" },
      ],
    });
    expect(await screen.findByText("Employment Contract")).toBeInTheDocument();
    expect(screen.getByText("Offer Letter")).toBeInTheDocument();
    // A contract with its own title is called by it, as the dialog does.
    expect(screen.getByText("Salary review 2027")).toBeInTheDocument();
    expect(screen.queryByText("Employment")).not.toBeInTheDocument();
    expect(screen.queryByText("Offer letter")).not.toBeInTheDocument();
  });
});

describe("a weekly lateness query (TIM-08)", () => {
  it("shows the employee each late day to explain, not the stored English text", async () => {
    const user = open("/workspace/my-hr?tab=discipline", {
      "/hr/queries/mine": [
        {
          hr_query_id: "w1", subject: "Weekly lateness", body: "Stored in English.", severity: "WARNING", status: "OPEN",
          due_at: "2099-12-23T16:00:00Z",
          details: {
            week_start: "2026-12-14", week_end: "2026-12-20", total_minutes: 45, waived: 1,
            days: [
              { work_date: "2026-12-14", due: "08:00", clock_in: "08:25", minutes_late: 25 },
              { work_date: "2026-12-15", due: "08:00", clock_in: "08:20", minutes_late: 20 },
            ],
          },
        },
      ],
    });
    expect(await screen.findByText("Weekly lateness, 14 Dec 2026 to 20 Dec 2026")).toBeInTheDocument();
    expect(screen.queryByText("Stored in English.")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Answer" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("08:25")).toBeInTheDocument();
    expect(within(dialog).getByText("1 more late day that week was excused and is not counted.")).toBeInTheDocument();
  });
});

describe("the people who report to you (PAY-61)", () => {
  const person = (over: Record<string, unknown>) => ({
    appraisal_review_id: "t1", appraisal_cycle_id: "c1", employee_id: "e1", employee_name: "Ada Mbarga", job_title: "Clerk",
    cycle_name: "2026 Annual Review", cycle_status: "SCORING", status: "DRAFT", overall_score: null, to_do: true, ...over,
  });

  it("are rated from Reviews, the waiting ones counted on the tab", async () => {
    renderScreen(<MyHrPage />, {
      path: "/workspace/my-hr?tab=reviews",
      routes: {
        ...ROUTES,
        "/appraisals/reviews/team": [
          person({}),
          person({ appraisal_review_id: "t2", employee_name: "Bih Ngwa", status: "DISPUTED", cycle_status: "RELEASED" }),
          person({ appraisal_review_id: "t3", employee_name: "Cyr Talla", status: "SUBMITTED", to_do: false, overall_score: 3.8 }),
        ],
      } as Record<string, RouteFixture>,
    });
    const team = await screen.findByRole("region", { name: "Your Team's Reviews" });
    expect(within(team).getByRole("button", { name: "Rate: Ada Mbarga" })).toBeInTheDocument();
    expect(within(team).getByRole("button", { name: "Answer: Bih Ngwa" })).toBeInTheDocument();
    expect(within(team).getByRole("button", { name: "Open: Cyr Talla" })).toBeInTheDocument();
    // One review of their own to answer, and two of their team.
    expect(screen.getByRole("button", { name: /^Reviews/ })).toHaveTextContent("3");
  });

  it("wait on the Overview too, and the button opens Reviews", async () => {
    renderScreen(<MyHrPage />, {
      path: "/workspace/my-hr",
      routes: { ...ROUTES, "/appraisals/reviews/team": [person({}), person({ appraisal_review_id: "t2" })] } as Record<string, RouteFixture>,
    });
    expect(await screen.findByText("Your team: 2 reviews to rate or answer")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Rate Your Team" }));
    expect(await screen.findByRole("region", { name: "Your Team's Reviews" })).toBeInTheDocument();
  });

  it("are not mentioned to somebody who manages nobody", async () => {
    renderScreen(<MyHrPage />, { path: "/workspace/my-hr?tab=reviews", routes: { ...ROUTES, "/appraisals/reviews/team": [] } as Record<string, RouteFixture> });
    expect((await screen.findAllByText("2026 Annual Review")).length).toBeGreaterThan(0);
    expect(screen.queryByText("Your Team's Reviews")).toBeNull();
  });
});
