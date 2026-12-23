/**
 * Starting an appraisal round, and the templates behind it.
 *
 * WHAT THESE PIN
 *
 *   - Start Round stays disabled until there is a name, a period and, when the
 *     round is limited, someone in scope.
 *   - The request carries the scope the person chose, and the answer names
 *     the roles filled from the library and who is on the company default.
 *   - A template needs a job title picked from the staff's roles (or to be the
 *     default) and weights that add up to 100; deleting one asks first and says
 *     what stays; the company default cannot be deleted.
 *   - Draft with AI fills the form and saves nothing until Save Template.
 *   - Roles with no template are listed, and Fill Now fills them.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { apiClientMock, authContextMock, renderScreen } from "@/test/screen-harness";

vi.mock("@/lib/api-client", async () => apiClientMock());
vi.mock("@/app/auth/auth-context", async () => authContextMock());

const startAppraisalRound = vi.fn();
const roundReach = vi.fn();
const createKpiTemplate = vi.fn();
const deleteKpiTemplate = vi.fn();
const draftKpiTemplate = vi.fn();
const fillKpiRoles = vi.fn();
vi.mock("@/lib/hr-api", async () => {
  const actual = await vi.importActual<typeof import("@/lib/hr-api")>("@/lib/hr-api");
  return {
    ...actual,
    startAppraisalRound: (...a: unknown[]) => startAppraisalRound(...a),
    roundReach: (...a: unknown[]) => roundReach(...a),
    createKpiTemplate: (...a: unknown[]) => createKpiTemplate(...a),
    deleteKpiTemplate: (...a: unknown[]) => deleteKpiTemplate(...a),
    draftKpiTemplate: (...a: unknown[]) => draftKpiTemplate(...a),
    fillKpiRoles: (...a: unknown[]) => fillKpiRoles(...a),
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
      lines: [{ kpi_template_line_id: "l1", metric: "Deliveries", kind: "numeric", target_value: 1, target_unit: "hours" }],
    },
    {
      kpi_template_id: "t0",
      name: "Company Default",
      job_title: null,
      is_default: true,
      origin: "seed",
      lines: [{ kpi_template_line_id: "l0", metric: "Quality of Work", kind: "text", target_text: "Accurate" }],
    },
  ],
  "/appraisals/templates/missing-roles": ["Accountant"],
  "/employees": [
    { employee_id: "e1", full_name: "A", job_title: "Clerk", is_active: true },
    { employee_id: "e2", full_name: "B", job_title: "Accountant", is_active: true },
  ],
};

beforeEach(() => {
  startAppraisalRound.mockReset();
  roundReach.mockReset().mockResolvedValue({ people: 12, told: 11 });
  createKpiTemplate.mockReset().mockResolvedValue({});
  deleteKpiTemplate.mockReset().mockResolvedValue({});
  draftKpiTemplate.mockReset();
  fillKpiRoles.mockReset();
});

async function fillBasics(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByLabelText(/Round Name/), "H1 Review");
  const dates = screen.getAllByPlaceholderText(/dd\/mm\/yyyy/i);
  await user.type(dates[0], "01/01/2026");
  await user.type(dates[1], "30/06/2026");
}

describe("NewRoundDialog", () => {
  it("stays disabled until there is a name, a period and a choice of people: nobody is chosen for you", async () => {
    renderScreen(<NewRoundDialog onClose={() => {}} onStarted={() => {}} />, { routes: ROUTES });
    const user = userEvent.setup();
    const start = screen.getByRole("button", { name: "Start Round" });
    expect(start).toBeDisabled();
    await fillBasics(user);
    expect(start).toBeDisabled();
    for (const radio of screen.getAllByRole("radio")) expect(radio).not.toBeChecked();
    await user.click(screen.getByRole("radio", { name: "Everyone" }));
    expect(start).toBeEnabled();
  });

  it("says how many people will be told before it tells them, and starts nothing on Cancel", async () => {
    renderScreen(<NewRoundDialog onClose={() => {}} onStarted={() => {}} />, { routes: ROUTES });
    const user = userEvent.setup();
    await fillBasics(user);
    await user.click(screen.getByRole("radio", { name: "Everyone" }));
    await user.click(screen.getByRole("button", { name: "Start Round" }));
    const title = await screen.findByText("11 people will be told. Start?");
    expect(roundReach).toHaveBeenCalledWith({ mode: "all" });
    const ask = title.closest("[role=dialog],[role=alertdialog]") as HTMLElement;
    expect(within(ask).getByText(/1 person in it has no Praxis account/)).toBeInTheDocument();
    await user.click(within(ask).getByRole("button", { name: "Cancel" }));
    expect(startAppraisalRound).not.toHaveBeenCalled();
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

  it("sends the scope, then names the roles filled and who is on the default", async () => {
    startAppraisalRound.mockResolvedValue({
      cycle: { appraisal_cycle_id: "c1", name: "H1 Review" },
      employees: 2,
      with_targets: 2,
      without_targets: [],
      notified: 2,
      roles_added: [{ job_title: "Accountant", origin: "library" }],
      by_default: [{ employee_id: "e3", full_name: "Paul Eto", job_title: null }],
    });
    const onStarted = vi.fn();
    renderScreen(<NewRoundDialog onClose={() => {}} onStarted={onStarted} />, { routes: ROUTES });
    const user = userEvent.setup();
    await fillBasics(user);
    await user.click(screen.getByRole("radio", { name: "Some Departments" }));
    await user.click(await screen.findByRole("checkbox", { name: "Operations (11)" }));
    await user.click(screen.getByRole("button", { name: "Start Round" }));
    const ask = (await screen.findByText("11 people will be told. Start?")).closest("[role=dialog],[role=alertdialog]") as HTMLElement;
    await user.click(within(ask).getByRole("button", { name: "Start Round" }));

    await vi.waitFor(() => expect(startAppraisalRound).toHaveBeenCalled());
    expect(startAppraisalRound).toHaveBeenCalledWith({
      name: "H1 Review",
      starts_on: "2026-01-01",
      ends_on: "2026-06-30",
      scope: { mode: "departments", departments: ["Operations"] },
    });
    expect(await screen.findByText("2 people can now rate themselves.")).toBeInTheDocument();
    expect(screen.getByText("Templates added for new roles")).toBeInTheDocument();
    expect(screen.getByText(/Accountant/)).toBeInTheDocument();
    expect(screen.getByText("On the company default")).toBeInTheDocument();
    expect(screen.getByText(/Paul Eto/)).toBeInTheDocument();
    expect(onStarted).toHaveBeenCalled();
  });
});

describe("TemplatesDialog", () => {
  it("lists each template with its job title and KPIs, each target with its unit", async () => {
    renderScreen(<TemplatesDialog onClose={() => {}} />, { routes: ROUTES });
    expect(await screen.findByText("Drivers")).toBeInTheDocument();
    expect(screen.getByText("Driver")).toBeInTheDocument();
    expect(screen.getByText("Deliveries (1 hour)")).toBeInTheDocument();
    expect(screen.getByText("Built In")).toBeInTheDocument();
  });

  it("will not save a template for nobody or with weights short of 100, and saves one with a job title", async () => {
    renderScreen(<TemplatesDialog onClose={() => {}} />, { routes: ROUTES });
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "New Template" }));
    const form = (await screen.findAllByRole("dialog")).at(-1) as HTMLElement;
    const save = within(form).getByRole("button", { name: "Save Template" });
    await user.type(within(form).getByLabelText(/Template Name/), "Clerks");
    await user.type(within(form).getByLabelText("KPI 1"), "Filing accuracy");
    await user.type(within(form).getByLabelText("Weight 1"), "60");
    expect(save).toBeDisabled();
    // The job title comes from the roles staff hold.
    const role = await within(form).findByRole("combobox", { name: "Role" });
    await vi.waitFor(() => expect(within(role).getByRole("option", { name: "Clerk" })).toBeInTheDocument());
    await user.selectOptions(role, "Clerk");
    expect(save).toBeDisabled();
    expect(within(form).getByText("Weights total 60%, not 100%")).toBeInTheDocument();
    await user.clear(within(form).getByLabelText("Weight 1"));
    await user.type(within(form).getByLabelText("Weight 1"), "100");
    await user.selectOptions(within(form).getByLabelText("Unit 1"), "percent");
    await user.type(within(form).getByLabelText("Target 1"), "98");
    expect(save).toBeEnabled();
    await user.click(save);
    await vi.waitFor(() => expect(createKpiTemplate).toHaveBeenCalled());
    expect(createKpiTemplate).toHaveBeenCalledWith({
      name: "Clerks",
      job_title: "Clerk",
      is_default: false,
      lines: [
        {
          metric: "Filing accuracy",
          kind: "numeric",
          weight: 100,
          target_value: 98,
          target_unit: "percent",
          target_text: null,
          auto_source: null,
        },
      ],
    });
  });

  it("drafts with AI into the form, then saves only on Save Template, KPIs in words included", async () => {
    draftKpiTemplate.mockResolvedValue({
      name: "Accountant",
      job_title: "Accountant",
      origin: "ai",
      lines: [
        { metric: "Books Closed", kind: "numeric", target_value: 5, target_unit: "days", weight: 60 },
        { metric: "Accuracy", kind: "text", target_text: "Right first time", weight: 40 },
      ],
    });
    renderScreen(<TemplatesDialog onClose={() => {}} />, { routes: ROUTES });
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "New Template" }));
    const form = (await screen.findAllByRole("dialog")).at(-1) as HTMLElement;
    const draft = within(form).getByRole("button", { name: "Draft with AI" });
    expect(draft).toBeDisabled();
    const role = await within(form).findByRole("combobox", { name: "Role" });
    await vi.waitFor(() => expect(within(role).getByRole("option", { name: "Accountant" })).toBeInTheDocument());
    await user.selectOptions(role, "Accountant");
    await user.click(draft);
    await vi.waitFor(() => expect(draftKpiTemplate).toHaveBeenCalledWith("Accountant"));
    expect(await within(form).findByText(/Nothing is saved until you do/)).toBeInTheDocument();
    expect(within(form).getByLabelText("What Good Looks Like 2")).toHaveValue("Right first time");
    expect(within(form).getByLabelText(/Template Name/)).toHaveValue("Accountant");
    expect(createKpiTemplate).not.toHaveBeenCalled();
    // HR changes a line before saving.
    await user.clear(within(form).getByLabelText("Target 1"));
    await user.type(within(form).getByLabelText("Target 1"), "3");
    await user.click(within(form).getByRole("button", { name: "Save Template" }));
    await vi.waitFor(() => expect(createKpiTemplate).toHaveBeenCalled());
    const body = createKpiTemplate.mock.calls[0][0];
    expect(body.origin).toBe("ai");
    expect(body.lines[0]).toMatchObject({ metric: "Books Closed", target_value: 3, target_unit: "days" });
    expect(body.lines[1]).toMatchObject({ kind: "text", target_text: "Right first time", weight: 40, auto_source: null });
  });

  it("lists roles with no template and fills them on Fill Now", async () => {
    fillKpiRoles.mockResolvedValue({ added: [{ job_title: "Accountant", origin: "library" }], unfilled: [] });
    renderScreen(<TemplatesDialog onClose={() => {}} />, { routes: ROUTES });
    const user = userEvent.setup();
    expect(await screen.findByText("1 role has no template")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Fill Now" }));
    expect(await screen.findByText("Added: Accountant.")).toBeInTheDocument();
  });

  it("offers no Delete on the company default", async () => {
    renderScreen(<TemplatesDialog onClose={() => {}} />, { routes: ROUTES });
    expect(await screen.findByText("Company Default")).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Delete" })).toHaveLength(1);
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
