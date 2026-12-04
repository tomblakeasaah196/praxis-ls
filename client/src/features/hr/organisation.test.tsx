/**
 * People & HR › Organisation.
 *
 * WHAT THESE PIN
 *   - Every employee is drawn, including the ones with no login. The chart
 *     this replaces (Security › Scopes) drew app users only, which left most
 *     of a logistics company off it.
 *   - The tree is built defensively: a missing parent or manager makes a root,
 *     a cycle in old data is broken, a department's head is listed first.
 *   - A drag calls the same write a form would: a person dropped on a person
 *     sets their manager, on a department moves them there; a department
 *     dropped on another is re-parented, after a confirm that says what that
 *     changes.
 *   - The same moves work without a mouse, from the sheet a box opens.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, within, fireEvent, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { apiClientMock, authContextMock, renderScreen } from "@/test/screen-harness";

vi.mock("@/lib/api-client", async () => apiClientMock());
vi.mock("@/app/auth/auth-context", async () => authContextMock());

const fetchOrgChart = vi.fn();
const setManager = vi.fn();
const setDepartment = vi.fn();
const moveDepartment = vi.fn();
vi.mock("@/lib/org-chart-api", async () => {
  const actual = await vi.importActual<typeof import("@/lib/org-chart-api")>("@/lib/org-chart-api");
  return {
    ...actual,
    fetchOrgChart: (...a: unknown[]) => fetchOrgChart(...a),
    setManager: (...a: unknown[]) => setManager(...a),
    setDepartment: (...a: unknown[]) => setDepartment(...a),
    moveDepartment: (...a: unknown[]) => moveDepartment(...a),
  };
});

import { OrganisationPage } from "./organisation";
import { buildOrgModel, deptSubtree, reportingSubtree, suggestCode } from "./organisation-model";
import type { OrgChart } from "@/lib/org-chart-api";

const CHART: OrgChart = {
  departments: [
    { scope_id: "d-hq", code: "HQ", name: "Head Office", parent_scope_id: null, head_employee_id: "p-boss", headcount: 1 },
    { scope_id: "d-ops", code: "OPS", name: "Operations", parent_scope_id: "d-hq", head_employee_id: null, headcount: 1 },
    { scope_id: "d-fin", code: "FIN", name: "Finance", parent_scope_id: "d-hq", head_employee_id: null, headcount: 0 },
  ],
  people: [
    { employee_id: "p-boss", full_name: "Amina Ndongo", job_title: "Managing Director", staff_no: "SL-001", status: "ACTIVE", has_account: true, scope_id: "d-hq", reports_to: null },
    { employee_id: "p-driver", full_name: "Brice Tchana", job_title: "Driver", staff_no: "SL-014", status: "ACTIVE", has_account: false, scope_id: "d-ops", reports_to: "p-boss" },
    { employee_id: "p-guard", full_name: "Joseph Nkou", job_title: "Guard", staff_no: null, status: "ACTIVE", has_account: false, scope_id: null, reports_to: null },
  ],
  totals: { departments: 3, people: 3, without_account: 2, without_department: 1 },
};

const drag = { dataTransfer: { setData: () => {}, effectAllowed: "" } };

/** The draggable row or card a person's name sits on. */
function boxOf(name: string): HTMLElement {
  // By exact text: "Head: Amina Ndongo" on her department's box must not match.
  const label = screen.getAllByText(name)[0];
  const box = label.closest("[draggable]");
  if (!box) throw new Error(`no draggable box for ${name}`);
  return box as HTMLElement;
}

describe("the tree", () => {
  it("draws everybody, people without a login and without a department included", () => {
    const m = buildOrgModel(CHART);
    expect(m.unplaced.map((p) => p.full_name)).toEqual(["Joseph Nkou"]);
    expect(m.departments).toHaveLength(1);
    expect(m.departments[0].children.map((d) => d.name)).toEqual(["Finance", "Operations"]);
    expect(m.departments[0].members[0].full_name).toBe("Amina Ndongo");
    // Reporting lines: the manager opens the chart, the unplaced guard is a root.
    expect(m.people.map((p) => p.full_name)).toEqual(["Amina Ndongo", "Joseph Nkou"]);
    expect(m.people[0].reports.map((p) => p.full_name)).toEqual(["Brice Tchana"]);
  });

  it("promotes an orphan to a root and breaks a cycle rather than losing anybody", () => {
    const m = buildOrgModel({
      ...CHART,
      people: [
        { ...CHART.people[0], reports_to: "p-driver" },
        { ...CHART.people[1], reports_to: "p-boss" },
        { ...CHART.people[2], reports_to: "p-nobody" },
      ],
    });
    const seen: string[] = [];
    const walk = (list: typeof m.people) =>
      list.forEach((p) => {
        seen.push(p.employee_id);
        walk(p.reports);
      });
    walk(m.people);
    expect(seen.sort()).toEqual(["p-boss", "p-driver", "p-guard"]);
  });

  it("knows where a department or a person may not be moved", () => {
    expect([...deptSubtree(CHART, "d-hq")].sort()).toEqual(["d-fin", "d-hq", "d-ops"]);
    expect([...reportingSubtree(CHART, "p-boss")].sort()).toEqual(["p-boss", "p-driver"]);
  });

  it("suggests a unique code from a department's name", () => {
    expect(suggestCode("Human Resources", [])).toBe("HR");
    expect(suggestCode("Finance", ["FINANCE"])).toBe("FINANCE2");
    expect(suggestCode("Sécurité", [])).toBe("SECURITE");
  });
});

describe("OrganisationPage", () => {
  beforeEach(() => {
    fetchOrgChart.mockReset().mockResolvedValue(CHART);
    setManager.mockReset().mockResolvedValue({});
    setDepartment.mockReset().mockResolvedValue({});
    moveDepartment.mockReset().mockResolvedValue({});
  });

  it("shows employees who have no login, and who sit in no department", async () => {
    renderScreen(<OrganisationPage />, { path: "/hr/organisation" });
    expect(await screen.findByRole("button", { name: /Brice Tchana/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Joseph Nkou/ })).toBeInTheDocument();
    expect(screen.getAllByText("No Login").length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText("No Department")).toBeInTheDocument();
  });

  it("dropping a person on another sets their manager through the employee edit", async () => {
    renderScreen(<OrganisationPage />, { path: "/hr/organisation" });
    await screen.findByRole("button", { name: /Joseph Nkou/ });
    fireEvent.dragStart(boxOf("Joseph Nkou"), drag);
    fireEvent.dragOver(boxOf("Brice Tchana"), drag);
    fireEvent.drop(boxOf("Brice Tchana"), drag);
    await waitFor(() => expect(setManager).toHaveBeenCalledWith("p-guard", "p-driver"));
    expect(fetchOrgChart.mock.calls.length).toBeGreaterThanOrEqual(1);
  });

  it("dropping a person on a department box moves them there", async () => {
    renderScreen(<OrganisationPage />, { path: "/hr/organisation" });
    await screen.findByRole("button", { name: /Joseph Nkou/ });
    fireEvent.dragStart(boxOf("Joseph Nkou"), drag);
    const finance = boxOf("Finance");
    fireEvent.dragOver(finance, drag);
    fireEvent.drop(finance, drag);
    await waitFor(() => expect(setDepartment).toHaveBeenCalledWith("p-guard", "d-fin"));
  });

  it("a manager cannot be dropped onto somebody who reports to them", async () => {
    renderScreen(<OrganisationPage />, { path: "/hr/organisation" });
    await screen.findByRole("button", { name: /Brice Tchana/ });
    fireEvent.dragStart(boxOf("Amina Ndongo"), drag);
    fireEvent.drop(boxOf("Brice Tchana"), drag);
    expect(setManager).not.toHaveBeenCalled();
  });

  it("dropping a department on another re-parents it after a confirm", async () => {
    const user = userEvent.setup();
    renderScreen(<OrganisationPage />, { path: "/hr/organisation" });
    await screen.findByRole("button", { name: /Brice Tchana/ });
    fireEvent.dragStart(boxOf("Finance"), drag);
    const ops = boxOf("Operations");
    fireEvent.dragOver(ops, drag);
    fireEvent.drop(ops, drag);
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/will reach the records and approvals of Finance/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Move Department" }));
    await waitFor(() => expect(moveDepartment).toHaveBeenCalledWith("d-fin", "d-ops"));
  });

  it("Change Manager in a person's sheet does what the drag does, without a mouse", async () => {
    const user = userEvent.setup();
    renderScreen(<OrganisationPage />, { path: "/hr/organisation" });
    await user.click(await screen.findByRole("button", { name: /Joseph Nkou/ }));
    const sheet = await screen.findByRole("dialog");
    await user.selectOptions(within(sheet).getByLabelText("Manager"), "p-boss");
    await user.click(within(sheet).getByRole("button", { name: "Change Manager" }));
    await waitFor(() => expect(setManager).toHaveBeenCalledWith("p-guard", "p-boss"));
  });
});
