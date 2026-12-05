/**
 * Starting an appraisal round, and the templates behind it.
 *
 * WHAT THESE PIN
 *
 *   - Start Round stays disabled until there is a name, a period and, when the
 *     round is limited, someone in scope.
 *   - The request carries the scope the person chose, and the answer says who
 *     could not be given targets.
 *   - A template needs a job title or to be the default, and deleting one asks
 *     first and says what stays.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { apiClientMock, authContextMock, renderScreen } from "@/test/screen-harness";

vi.mock("@/lib/api-client", async () => apiClientMock());
vi.mock("@/app/auth/auth-context", async () => authContextMock());

const startAppraisalRound = vi.fn();
const createKpiTemplate = vi.fn();
const deleteKpiTemplate = vi.fn();
vi.mock("@/lib/hr-api", async () => {
  const actual = await vi.importActual<typeof import("@/lib/hr-api")>("@/lib/hr-api");
  return {
    ...actual,
    startAppraisalRound: (...a: unknown[]) => startAppraisalRound(...a),
    createKpiTemplate: (...a: unknown[]) => createKpiTemplate(...a),
    deleteKpiTemplate: (...a: unknown[]) => deleteKpiTemplate(...a),
  };
});

import { NewRoundDialog, TemplatesDialog } from "./appraisal-round";

const ROUTES = {
  "/appraisals/departments": [
    { department: "Finance", people: 4 },
    { department: "Operations", people: 11 },
  ],
  "/appraisals/templates": [
    {
      kpi_template_id: "t1",
      name: "Drivers",
      job_title: "Driver",
      is_default: false,
      lines: [{ kpi_template_line_id: "l1", metric: "Deliveries" }],
    },
  ],
};

beforeEach(() => {
  startAppraisalRound.mockReset();
  createKpiTemplate.mockReset().mockResolvedValue({});
  deleteKpiTemplate.mockReset().mockResolvedValue({});
});

async function fillBasics(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByLabelText(/Round Name/), "H1 Review");
  const dates = screen.getAllByPlaceholderText(/dd\/mm\/yyyy/i);
  await user.type(dates[0], "01/01/2026");
  await user.type(dates[1], "30/06/2026");
}

describe("NewRoundDialog", () => {
  it("stays disabled until there is a name and a period", async () => {
    renderScreen(<NewRoundDialog onClose={() => {}} onStarted={() => {}} />, { routes: ROUTES });
    const user = userEvent.setup();
    const start = screen.getByRole("button", { name: "Start Round" });
    expect(start).toBeDisabled();
    await fillBasics(user);
    expect(start).toBeEnabled();
  });

  it("needs a department ticked once the round is limited to departments", async () => {
    renderScreen(<NewRoundDialog onClose={() => {}} onStarted={() => {}} />, { routes: ROUTES });
    const user = userEvent.setup();
    await fillBasics(user);
    await user.click(screen.getByRole("radio", { name: "Some Departments" }));
    const start = screen.getByRole("button", { name: "Start Round" });
    expect(start).toBeDisabled();
    await user.click(await screen.findByRole("checkbox", { name: "Finance (4)" }));
    expect(start).toBeEnabled();
  });

  it("sends the scope, then names the people who got no targets", async () => {
    startAppraisalRound.mockResolvedValue({
      cycle: { appraisal_cycle_id: "c1", name: "H1 Review" },
      employees: 3,
      with_targets: 2,
      without_targets: [{ employee_id: "e3", full_name: "Paul Eto", job_title: "Accountant" }],
    });
    const onStarted = vi.fn();
    renderScreen(<NewRoundDialog onClose={() => {}} onStarted={onStarted} />, { routes: ROUTES });
    const user = userEvent.setup();
    await fillBasics(user);
    await user.click(screen.getByRole("radio", { name: "Some Departments" }));
    await user.click(await screen.findByRole("checkbox", { name: "Operations (11)" }));
    await user.click(screen.getByRole("button", { name: "Start Round" }));

    await vi.waitFor(() => expect(startAppraisalRound).toHaveBeenCalled());
    expect(startAppraisalRound).toHaveBeenCalledWith({
      name: "H1 Review",
      starts_on: "2026-01-01",
      ends_on: "2026-06-30",
      scope: { mode: "departments", departments: ["Operations"] },
    });
    expect(await screen.findByText("2 people can now rate themselves.")).toBeInTheDocument();
    expect(screen.getByText("No template for some people")).toBeInTheDocument();
    expect(screen.getByText(/Paul Eto/)).toBeInTheDocument();
    expect(onStarted).toHaveBeenCalled();
  });
});

describe("TemplatesDialog", () => {
  it("lists each template with its job title and KPIs", async () => {
    renderScreen(<TemplatesDialog onClose={() => {}} />, { routes: ROUTES });
    expect(await screen.findByText("Drivers")).toBeInTheDocument();
    expect(screen.getByText("Driver")).toBeInTheDocument();
    expect(screen.getByText("Deliveries")).toBeInTheDocument();
  });

  it("will not save a template for nobody, and saves one with a job title", async () => {
    renderScreen(<TemplatesDialog onClose={() => {}} />, { routes: ROUTES });
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "New Template" }));
    const form = (await screen.findAllByRole("dialog")).at(-1) as HTMLElement;
    const save = within(form).getByRole("button", { name: "Save Template" });
    await user.type(within(form).getByLabelText(/Template Name/), "Clerks");
    await user.type(within(form).getByLabelText("KPI 1"), "Filing accuracy");
    expect(save).toBeDisabled();
    await user.type(within(form).getByLabelText(/Job Title/), "Clerk");
    expect(save).toBeEnabled();
    await user.click(save);
    await vi.waitFor(() => expect(createKpiTemplate).toHaveBeenCalled());
    expect(createKpiTemplate).toHaveBeenCalledWith({
      name: "Clerks",
      job_title: "Clerk",
      is_default: false,
      lines: [{ metric: "Filing accuracy", target_value: null, weight: null, auto_source: null }],
    });
  });

  it("asks before deleting, and says rounds already started keep their targets", async () => {
    renderScreen(<TemplatesDialog onClose={() => {}} />, { routes: ROUTES });
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Delete" }));
    const confirm = (await screen.findAllByRole("dialog")).at(-1) as HTMLElement;
    expect(within(confirm).getByText("Delete this template?")).toBeInTheDocument();
    expect(within(confirm).getByText("Rounds already started keep their targets.")).toBeInTheDocument();
    expect(deleteKpiTemplate).not.toHaveBeenCalled();
    await user.click(within(confirm).getByRole("button", { name: "Delete Template" }));
    await vi.waitFor(() => expect(deleteKpiTemplate).toHaveBeenCalledWith("t1"));
  });
});
