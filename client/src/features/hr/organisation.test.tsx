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
 *   - People & HR review of 22/12/2026: a drop asks first and offers the head
 *     (PEO-24), an empty department can be removed (PEO-23), somebody suspended
 *     or not started is marked (PEO-25), and TEST does not promise access that
 *     only LIVE gives (PEO-26).
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, within, fireEvent, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { choose } from "@/test/choose";

import { apiClientMock, authContextMock, renderScreen } from "@/test/screen-harness";

vi.mock("@/lib/api-client", async () => apiClientMock());
vi.mock("@/app/auth/auth-context", async () => authContextMock());

const fetchOrgChart = vi.fn();
const setManager = vi.fn();
const setDepartment = vi.fn();
const moveDepartment = vi.fn();
const fetchOrgPresence = vi.fn();
const fetchOrgPersonCard = vi.fn();
const removeDepartment = vi.fn();
const createDepartment = vi.fn();
const downloadOrgChartPdf = vi.fn();
vi.mock("@/lib/org-chart-api", async () => {
  const actual = await vi.importActual<typeof import("@/lib/org-chart-api")>("@/lib/org-chart-api");
  return {
    ...actual,
    fetchOrgChart: (...a: unknown[]) => fetchOrgChart(...a),
    setManager: (...a: unknown[]) => setManager(...a),
    setDepartment: (...a: unknown[]) => setDepartment(...a),
    moveDepartment: (...a: unknown[]) => moveDepartment(...a),
    fetchOrgPresence: (...a: unknown[]) => fetchOrgPresence(...a),
    fetchOrgPersonCard: (...a: unknown[]) => fetchOrgPersonCard(...a),
    removeDepartment: (...a: unknown[]) => removeDepartment(...a),
    createDepartment: (...a: unknown[]) => createDepartment(...a),
    downloadOrgChartPdf: (...a: unknown[]) => downloadOrgChartPdf(...a),
  };
});

import { OrganisationPage } from "./organisation";
import { buildOrgModel, deptSubtree, managersOf, reportingSubtree, suggestCode } from "./organisation-model";
import type { OrgChart } from "@/lib/org-chart-api";
import { tokenStore } from "@/lib/token-store";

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

/** The draggable avatar a person sits on, or the box a department's name sits on. */
function boxOf(name: string): HTMLElement {
  // A person is an avatar button named "Name, Post"; a department is its heading.
  const label =
    screen.queryByRole("button", { name: new RegExp(`^${name}(,|$)`) }) ?? screen.getAllByText(name)[0];
  const box = label.closest("[draggable]");
  if (!box) throw new Error(`no draggable box for ${name}`);
  return box as HTMLElement;
}

describe("the other company's CEO, where two companies are kept apart", () => {
  const WALLED: OrgChart = {
    ...CHART,
    people: CHART.people.map((p) => (p.employee_id === "p-guard" ? { ...p, reports_to: "c-1" } : p)),
    ceos: [{ employee_id: "c-1", full_name: "Awa Sarr", job_title: "Chief Executive", company: "South Freight", user_id: "u-c1", avatar_ref: null }],
  };

  it("stands above everybody, in no department, and keeps the people who report to them", () => {
    const m = buildOrgModel(WALLED);
    expect(m.people[0]).toMatchObject({ full_name: "Awa Sarr", company: "South Freight" });
    expect(m.people[0].reports.map((p) => p.full_name)).toEqual(["Joseph Nkou"]);
    expect(m.ceos.map((p) => p.full_name)).toEqual(["Awa Sarr"]);
    expect(m.unplaced.map((p) => p.full_name)).toEqual(["Joseph Nkou"]);
    expect(managersOf(WALLED)).toHaveLength(4);
  });

  it("is a card and nothing more: no sheet, no drag, no record, and not one of the people counted", async () => {
    fetchOrgChart.mockResolvedValue(WALLED);
    fetchOrgPresence.mockResolvedValue({ online: {} });
    fetchOrgPersonCard.mockResolvedValue({ user_id: "u-c1", employee_id: null, full_name: "Awa Sarr", job_title: "Chief Executive", has_account: true });
    renderScreen(<OrganisationPage />);
    const avatar = await screen.findByRole("button", { name: "Awa Sarr, Chief Executive" });
    expect(avatar.closest("[draggable]")).toHaveAttribute("draggable", "false");
    expect(screen.getByText("South Freight")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Awa Sarr" })).toBeNull();
    expect(screen.getByText(/^3 people/)).toBeInTheDocument();
    await userEvent.click(avatar);
    const card = await screen.findByRole("dialog");
    expect(within(card).queryByText("Matricule")).toBeNull();
    expect(within(card).queryByText("Direct Reports")).toBeNull();
    expect(within(card).queryByRole("button", { name: "Manage" })).toBeNull();
  });
});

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
    removeDepartment.mockReset().mockResolvedValue({ deleted: true });
    fetchOrgPresence.mockReset().mockResolvedValue({ online: {} });
    // The card's own read stays in flight: what the chart holds is drawn at once.
    fetchOrgPersonCard.mockReset().mockReturnValue(new Promise(() => {}));
  });

  it("prints one company, and asks whose a new department is, where a CEO keeps two apart", async () => {
    const user = userEvent.setup();
    downloadOrgChartPdf.mockReset().mockResolvedValue(undefined);
    createDepartment.mockReset().mockResolvedValue({ scope_id: "d-new" });
    fetchOrgChart.mockResolvedValue({ ...CHART, companies: [{ entity_id: "c-n", name: "North Freight" }, { entity_id: "c-s", name: "South Freight" }] });
    renderScreen(<OrganisationPage />, { path: "/hr/organisation" });
    await screen.findByRole("button", { name: /Brice Tchana/ });
    await user.click(screen.getByRole("button", { name: "Download PDF" }));
    expect(downloadOrgChartPdf).not.toHaveBeenCalled();
    await user.click(await screen.findByRole("menuitem", { name: "South Freight" }));
    expect(downloadOrgChartPdf).toHaveBeenCalledWith("en", "c-s");

    await user.click(screen.getByRole("button", { name: "Add Department" }));
    const dialog = await screen.findByRole("dialog", { name: "Add Department" });
    await user.type(within(dialog).getByLabelText(/^Name/), "Night Desk");
    choose(within(dialog).getByRole("combobox", { name: /Company/ }), "South Freight");
    await user.click(within(dialog).getByRole("button", { name: "Add Department" }));
    await waitFor(() => expect(createDepartment).toHaveBeenCalledWith(expect.objectContaining({ name: "Night Desk", entity_id: "c-s" })));
  });

  it("prints the whole chart at once, and asks for no company, everywhere else", async () => {
    const user = userEvent.setup();
    downloadOrgChartPdf.mockReset().mockResolvedValue(undefined);
    renderScreen(<OrganisationPage />, { path: "/hr/organisation" });
    await screen.findByRole("button", { name: /Brice Tchana/ });
    await user.click(screen.getByRole("button", { name: "Download PDF" }));
    expect(downloadOrgChartPdf).toHaveBeenCalledWith("en", undefined);
    await user.click(screen.getByRole("button", { name: "Add Department" }));
    const dialog = await screen.findByRole("dialog", { name: "Add Department" });
    expect(within(dialog).queryByText("Company")).not.toBeInTheDocument();
  });

  it("shows employees who have no login, and who sit in no department", async () => {
    const user = userEvent.setup();
    renderScreen(<OrganisationPage />, { path: "/hr/organisation" });
    expect(await screen.findByRole("button", { name: /Brice Tchana/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Joseph Nkou/ })).toBeInTheDocument();
    expect(screen.getByText("No Department")).toBeInTheDocument();
    // The login is on the card, not printed beside every avatar.
    await user.click(screen.getByRole("button", { name: /Brice Tchana/ }));
    expect(await screen.findByText("No login yet")).toBeInTheDocument();
  });

  it("draws people as avatars, with no name or post printed in the box", async () => {
    renderScreen(<OrganisationPage />, { path: "/hr/organisation" });
    await screen.findByRole("button", { name: /Brice Tchana/ });
    // A name is written only as the avatar's accessible name and in the head
    // line of the box: no second copy, and no pill beside it.
    expect(screen.queryByText("Brice Tchana")).not.toBeInTheDocument();
    expect(screen.queryByText("No Login")).not.toBeInTheDocument();
    expect(screen.getByText("Head: Amina Ndongo")).toBeInTheDocument();
    // The code and the per-box plus are gone; adding sits in the sheet.
    expect(screen.queryByText("OPS")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Add a department under/ })).not.toBeInTheDocument();
  });

  it("rings a department head in orange and the rest of the team in blue", async () => {
    renderScreen(<OrganisationPage />, { path: "/hr/organisation" });
    const ring = async (name: RegExp) =>
      (await screen.findByRole("button", { name })).firstElementChild as HTMLElement;
    // Amina heads Head Office; Brice sits in Operations, which has no head.
    expect(await ring(/^Amina Ndongo,/)).toHaveClass("ring-primary");
    const brice = await ring(/^Brice Tchana,/);
    expect(brice).toHaveClass("ring-brand-blue");
    expect(brice).not.toHaveClass("ring-primary");
  });

  it("an avatar's card shows the person and offers Manage", async () => {
    const user = userEvent.setup();
    renderScreen(<OrganisationPage />, { path: "/hr/organisation" });
    await user.click(await screen.findByRole("button", { name: /^Amina Ndongo,/ }));
    const card = await screen.findByRole("dialog", { name: "Amina Ndongo" });
    expect(within(card).getByText("Managing Director")).toBeInTheDocument();
    expect(within(card).getByText("SL-001")).toBeInTheDocument();
    expect(within(card).getByText("Has a login")).toBeInTheDocument();
    // Direct Reports: Brice reports to her.
    expect(within(card).getByText("Direct Reports").nextElementSibling).toHaveTextContent("1");
    expect(within(card).getByRole("button", { name: "Manage" })).toBeInTheDocument();
  });

  it("shows the work email, phone and a live online line when the chart carries them", async () => {
    const user = userEvent.setup();
    fetchOrgChart.mockResolvedValue({
      ...CHART,
      people: [
        { ...CHART.people[0], user_id: "u-amina", email: "amina@smartls.cm", phone_mobile: "+237 600 000 000", last_seen_at: "2026-12-04T09:00:00Z" },
        ...CHART.people.slice(1),
      ],
    });
    fetchOrgPresence.mockResolvedValue({ online: { "u-amina": true } });
    renderScreen(<OrganisationPage />, { path: "/hr/organisation" });
    await user.click(await screen.findByRole("button", { name: /^Amina Ndongo,/ }));
    const card = await screen.findByRole("dialog", { name: "Amina Ndongo" });
    expect(within(card).getByRole("link", { name: "amina@smartls.cm" })).toHaveAttribute("href", "mailto:amina@smartls.cm");
    expect(within(card).getByRole("link", { name: "+237 600 000 000" })).toHaveAttribute("href", "tel:+237600000000");
    await waitFor(() => expect(within(card).getByText("Online now")).toBeInTheDocument());
  });

  it("does not offer Message for someone with no login", async () => {
    const user = userEvent.setup();
    renderScreen(<OrganisationPage />, { path: "/hr/organisation" });
    await user.click(await screen.findByRole("button", { name: /Brice Tchana/ }));
    const card = await screen.findByRole("dialog", { name: "Brice Tchana" });
    expect(within(card).queryByRole("button", { name: /Message/ })).not.toBeInTheDocument();
  });

  it("dropping a person on another asks, then sets their manager through the employee edit", async () => {
    const user = userEvent.setup();
    renderScreen(<OrganisationPage />, { path: "/hr/organisation" });
    await screen.findByRole("button", { name: /Joseph Nkou/ });
    fireEvent.dragStart(boxOf("Joseph Nkou"), drag);
    fireEvent.dragOver(boxOf("Brice Tchana"), drag);
    fireEvent.drop(boxOf("Brice Tchana"), drag);
    const ask = await screen.findByRole("dialog", { name: "Change Manager" });
    expect(within(ask).getByText("Make Brice Tchana Joseph Nkou's manager?")).toBeInTheDocument();
    expect(setManager).not.toHaveBeenCalled();
    await user.click(within(ask).getByRole("button", { name: "Change Manager" }));
    await waitFor(() => expect(setManager).toHaveBeenCalledWith("p-guard", "p-driver"));
    expect(fetchOrgChart.mock.calls.length).toBeGreaterThanOrEqual(1);
  });

  it("a drop answered with Cancel changes nothing", async () => {
    const user = userEvent.setup();
    renderScreen(<OrganisationPage />, { path: "/hr/organisation" });
    await screen.findByRole("button", { name: /Joseph Nkou/ });
    fireEvent.dragStart(boxOf("Joseph Nkou"), drag);
    fireEvent.drop(boxOf("Head Office"), drag);
    const ask = await screen.findByRole("dialog", { name: "Change Department" });
    expect(within(ask).getByText("Move Joseph Nkou to Head Office?")).toBeInTheDocument();
    // The head of the department is offered here as in the sheet, ticked.
    expect(within(ask).getByRole("checkbox", { name: /Also Report to Amina Ndongo/ })).toBeChecked();
    await user.click(within(ask).getByRole("button", { name: "Cancel" }));
    expect(setDepartment).not.toHaveBeenCalled();
  });

  it("a drop on a department with a head moves the line too, unless it is unticked", async () => {
    const user = userEvent.setup();
    renderScreen(<OrganisationPage />, { path: "/hr/organisation" });
    await screen.findByRole("button", { name: /Joseph Nkou/ });
    fireEvent.dragStart(boxOf("Joseph Nkou"), drag);
    fireEvent.drop(boxOf("Head Office"), drag);
    const ask = await screen.findByRole("dialog", { name: "Change Department" });
    expect(within(ask).getByText("Move Joseph Nkou to Head Office?")).toBeInTheDocument();
    await user.click(within(ask).getByRole("button", { name: "Change Department" }));
    await waitFor(() => expect(setDepartment).toHaveBeenCalledWith("p-guard", "d-hq", "p-boss"));
  });

  it("marks somebody suspended and somebody who has not started", async () => {
    fetchOrgChart.mockResolvedValue({
      ...CHART,
      people: [CHART.people[0], { ...CHART.people[1], status: "SUSPENDED" }, { ...CHART.people[2], status: "PENDING" }],
    });
    renderScreen(<OrganisationPage />, { path: "/hr/organisation" });
    expect(await screen.findByRole("button", { name: "Brice Tchana, Driver, Suspended" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Joseph Nkou, Guard, Not Started" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Amina Ndongo, Managing Director" })).toBeInTheDocument();
  });

  it("removes an empty department after a question, and offers it for no other", async () => {
    const user = userEvent.setup();
    renderScreen(<OrganisationPage />, { path: "/hr/organisation" });
    await user.click(await screen.findByRole("button", { name: /^Operations/ }));
    const full = await screen.findByRole("dialog", { name: "Operations" });
    expect(within(full).getByRole("button", { name: "Remove Department" })).toBeDisabled();
    await user.keyboard("{Escape}");
    await user.click(await screen.findByRole("button", { name: /^Finance/ }));
    const sheet = await screen.findByRole("dialog", { name: "Finance" });
    await user.click(within(sheet).getByRole("button", { name: "Remove Department" }));
    const ask = await screen.findByRole("dialog", { name: "Remove Finance?" });
    expect(removeDepartment).not.toHaveBeenCalled();
    await user.click(within(ask).getByRole("button", { name: "Remove Department" }));
    await waitFor(() => expect(removeDepartment).toHaveBeenCalledWith("d-fin"));
  });

  it("in TEST, moving a department does not promise access", async () => {
    const env = vi.spyOn(tokenStore, "getEnv").mockReturnValue("sandbox");
    renderScreen(<OrganisationPage />, { path: "/hr/organisation" });
    await screen.findByRole("button", { name: /Brice Tchana/ });
    fireEvent.dragStart(boxOf("Finance"), drag);
    fireEvent.drop(boxOf("Operations"), drag);
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/You are in TEST: only this chart changes/)).toBeInTheDocument();
    expect(within(dialog).queryByText(/will reach/)).not.toBeInTheDocument();
    env.mockRestore();
  });

  it("dropping a person on a department box moves them there", async () => {
    const user = userEvent.setup();
    renderScreen(<OrganisationPage />, { path: "/hr/organisation" });
    await screen.findByRole("button", { name: /Joseph Nkou/ });
    fireEvent.dragStart(boxOf("Joseph Nkou"), drag);
    const finance = boxOf("Finance");
    fireEvent.dragOver(finance, drag);
    fireEvent.drop(finance, drag);
    const ask = await screen.findByRole("dialog", { name: "Change Department" });
    expect(within(ask).getByText("Move Joseph Nkou to Finance?")).toBeInTheDocument();
    // Finance has no head, so there is no line to offer.
    expect(within(ask).queryByRole("checkbox")).not.toBeInTheDocument();
    await user.click(within(ask).getByRole("button", { name: "Change Department" }));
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
    await user.click(await screen.findByRole("button", { name: "Manage" }));
    const sheet = await screen.findByRole("dialog", { name: "Joseph Nkou" });
    choose(within(sheet).getByLabelText("Manager"), "p-boss");
    await user.click(within(sheet).getByRole("button", { name: "Change Manager" }));
    await waitFor(() => expect(setManager).toHaveBeenCalledWith("p-guard", "p-boss"));
  });

  /* ORG-03 (review of 16/12/2026): Change Department moved only the
     department, and the reporting line stayed until Reports To was edited
     separately. The sheet now offers the department's head, ticked. */
  it("Change Department also moves the line to the department's head when ticked", async () => {
    const user = userEvent.setup();
    renderScreen(<OrganisationPage />, { path: "/hr/organisation" });
    await user.click(await screen.findByRole("button", { name: /Joseph Nkou/ }));
    await user.click(await screen.findByRole("button", { name: "Manage" }));
    const sheet = await screen.findByRole("dialog", { name: "Joseph Nkou" });
    choose(within(sheet).getByLabelText("Department"), "d-hq");
    const tick = within(sheet).getByRole("checkbox", { name: /Also Report to Amina Ndongo/ });
    expect(tick).toBeChecked();
    await user.click(within(sheet).getByRole("button", { name: "Change Department" }));
    await waitFor(() => expect(setDepartment).toHaveBeenCalledWith("p-guard", "d-hq", "p-boss"));
  });

  it("unticked, Change Department leaves the reporting line alone", async () => {
    const user = userEvent.setup();
    renderScreen(<OrganisationPage />, { path: "/hr/organisation" });
    await user.click(await screen.findByRole("button", { name: /Joseph Nkou/ }));
    await user.click(await screen.findByRole("button", { name: "Manage" }));
    const sheet = await screen.findByRole("dialog", { name: "Joseph Nkou" });
    choose(within(sheet).getByLabelText("Department"), "d-hq");
    await user.click(within(sheet).getByRole("checkbox", { name: /Also Report to Amina Ndongo/ }));
    await user.click(within(sheet).getByRole("button", { name: "Change Department" }));
    await waitFor(() => expect(setDepartment).toHaveBeenCalledWith("p-guard", "d-hq"));
  });

  it("offers no tick when the department has no head, or they already report to the head", async () => {
    const user = userEvent.setup();
    renderScreen(<OrganisationPage />, { path: "/hr/organisation" });
    await user.click(await screen.findByRole("button", { name: /Brice Tchana/ }));
    await user.click(await screen.findByRole("button", { name: "Manage" }));
    const sheet = await screen.findByRole("dialog", { name: "Brice Tchana" });
    choose(within(sheet).getByLabelText("Department"), "d-fin");
    expect(within(sheet).queryByRole("checkbox")).not.toBeInTheDocument();
    choose(within(sheet).getByLabelText("Department"), "d-hq");
    expect(within(sheet).queryByRole("checkbox")).not.toBeInTheDocument();
  });
});
