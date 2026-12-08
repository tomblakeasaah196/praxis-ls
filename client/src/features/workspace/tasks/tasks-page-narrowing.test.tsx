/**
 * The Tasks page: its header, what it reads from the URL, and what it says
 * about a narrowing. My Workspace audit of 08/12/2026:
 *
 *   1.  the page carries HubCrumb "My Workspace" and <HubTabs />, so a phone
 *       (where the ribbon is not drawn) can still move between sections;
 *   22. a board narrowed to a file or a person says so with a chip, and the
 *       chip's Clear takes the narrowing off;
 *   23. opening a child or the parent from the panel keeps the page's view,
 *       search and audience;
 *   45. an Analytics drill-down opens the List narrowed to what its figure
 *       counted: the page READS every parameter the drill link sends, and the
 *       list request carries them to the server.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import * as React from "react";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useLocation } from "react-router-dom";

import { authContextMock, renderScreen } from "@/test/screen-harness";
import * as apiClient from "@/lib/api-client";

vi.mock("@/lib/api-client", async () => {
  const { apiClientMock } = await import("@/test/screen-harness");
  const { vi } = await import("vitest");
  const mod = await apiClientMock();
  return { ...mod, tenant: vi.fn(mod.tenant), tenantPaged: vi.fn(mod.tenantPaged) };
});
vi.mock("@/app/auth/auth-context", async () => authContextMock());

// The strip itself is the hub's (tabbed-hub.test.tsx pins what it draws); what
// this page owes is to place it, so the real component is stood in for by a
// marker that can only appear if the page renders <HubTabs />.
vi.mock("@/components/tabbed-hub", async () => {
  const actual = await vi.importActual<typeof import("@/components/tabbed-hub")>("@/components/tabbed-hub");
  return {
    ...actual,
    HubTabs: () => <nav aria-label="My Workspace sections" data-testid="hub-tabs" />,
  };
});

import { TasksPage } from "./tasks-page";

const TASK = {
  task_id: "t-1",
  title: "Clear the shipment",
  description: null,
  status: "IN_PROGRESS",
  priority: "NORMAL",
  assigned_to: "u-2",
  assigned_to_name: "JBS Praxis",
  created_by: "u-2",
  created_by_name: "JBS Praxis",
  due_at: null,
  completed_at: null,
  is_personal: false,
  scope_id: null,
  reminder_minutes: null,
  remind_at: null,
  entity_type: null,
  entity_id: null,
  dossier_id: "d-1",
  dossier_ref: "SL3213P44RG55ZSM",
  dossier_client_name: "Brasseries du Cameroun",
  milestone_instance_id: null,
  milestone_label: null,
  link_url: null,
  entity_label: null,
  has_link: false,
  subtask_count: 0,
  subtask_done_count: 0,
  created_at: "2026-09-17T08:00:00.000Z",
  updated_at: "2026-09-17T08:00:00.000Z",
  subtasks: [],
  watchers: [],
  children: [{ task_id: "c-1", title: "Pay the duty", status: "TO_DO", assigned_to_name: null, due_at: null }],
  parent_task_id: null,
  parent: null,
  dependencies: [],
};

const CHILD = { ...TASK, task_id: "c-1", title: "Pay the duty", parent_task_id: "t-1", children: [], parent: { task_id: "t-1", title: "Clear the shipment", link_url: null } };

const board = (audiences: string[] = ["mine"], audience = "mine") => ({
  board: { TO_DO: [], IN_PROGRESS: [TASK], IN_REVIEW: [], DONE: [] },
  audience,
  audiences,
  completeness: { total: 1, shown: 1, limit: 200, truncated: false, done_window_days: 14 },
});

const ROUTES = {
  "/workspace/tasks/board": board(),
  "/workspace/tasks/t-1": TASK,
  "/workspace/tasks/c-1": CHILD,
  "/workspace/tasks": [TASK],
  "/workspace/context": { timeZone: "Africa/Douala" },
  "/operations": [{ dossier_id: "d-1", ref: "SL3213P44RG55ZSM", client_name: "Brasseries du Cameroun" }],
};

/** Every path the page asked for through `tenant`. */
const tenantPaths = () => vi.mocked(apiClient.tenant).mock.calls.map((c) => String(c[0]));
/** Every path the List asked for (the paged read). */
const listPaths = () => vi.mocked(apiClient.tenantPaged).mock.calls.map((c) => String(c[0]));
const query = (path: string) => new URL(path, "http://x").searchParams;

/** Where the router is, as the page last left it. */
let where = "";
function Where() {
  const loc = useLocation();
  React.useEffect(() => {
    where = loc.pathname + loc.search;
  }, [loc]);
  return null;
}

const show = (path = "/workspace/tasks", routes: Record<string, unknown> = ROUTES) =>
  renderScreen(
    <>
      <TasksPage />
      <Where />
    </>,
    { path, routes },
  );

beforeEach(() => {
  vi.clearAllMocks();
  where = "";
});

describe("Tasks: the header is My Workspace's (item 1)", () => {
  it("carries the hub crumb and the section tabs a phone needs", async () => {
    show();
    expect(await screen.findByRole("link", { name: "My Workspace" })).toHaveAttribute("href", "/workspace");
    expect(screen.getByTestId("hub-tabs")).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1, name: "Tasks" })).toBeInTheDocument();
  });
});

describe("Tasks: a narrowed board says so (item 22)", () => {
  it("shows a file chip, and Clear takes the file (and its stage) off", async () => {
    const user = userEvent.setup();
    show("/workspace/tasks?dossier_id=d-1&milestone_instance_id=m-1&milestone_label=Customs");
    const chips = await screen.findByRole("list", { name: "Board narrowed to" });
    const file = within(chips).getByText("Operations File").closest("li")!;
    await waitFor(() => expect(file).toHaveTextContent("SL3213P44RG55ZSM"));
    // The board was asked for that file only.
    expect(tenantPaths().some((p) => p.startsWith("/workspace/tasks/board") && query(p).get("dossier_id") === "d-1")).toBe(true);

    await user.click(within(file).getByRole("button", { name: "Clear" }));
    await waitFor(() => expect(screen.queryByRole("list", { name: "Board narrowed to" })).toBeNull());
    const params = query(where);
    expect(params.get("dossier_id")).toBeNull();
    expect(params.get("milestone_instance_id")).toBeNull();
    expect(params.get("milestone_label")).toBeNull();
  });

  it("shows a person chip, named, and Clear takes the person off", async () => {
    const user = userEvent.setup();
    show("/workspace/tasks?assigned_to=u-7&assignee_name=Ada%20Lovelace");
    const chips = await screen.findByRole("list", { name: "Board narrowed to" });
    const person = within(chips).getByText("Assigned To").closest("li")!;
    expect(person).toHaveTextContent("Ada Lovelace");
    expect(tenantPaths().some((p) => p.startsWith("/workspace/tasks/board") && query(p).get("assigned_to") === "u-7")).toBe(true);

    await user.click(within(person).getByRole("button", { name: "Clear" }));
    await waitFor(() => expect(screen.queryByRole("list", { name: "Board narrowed to" })).toBeNull());
    expect(query(where).get("assigned_to")).toBeNull();
    expect(query(where).get("assignee_name")).toBeNull();
  });

  it("names the reader's own work as Me", async () => {
    show("/workspace/tasks?assigned_to=me");
    const chips = await screen.findByRole("list", { name: "Board narrowed to" });
    expect(within(chips).getByText("Assigned To").closest("li")).toHaveTextContent("Me");
  });

  it("draws no chip row on an un-narrowed board", async () => {
    show();
    await screen.findByRole("button", { name: /^Clear the shipment/ });
    expect(screen.queryByRole("list", { name: "Board narrowed to" })).toBeNull();
  });
});

describe("Tasks: an Analytics drill-down lands on what it counted (item 45)", () => {
  it("sends every drill parameter on the list request", async () => {
    show(
      "/workspace/tasks?view=list&audience=team&status=IN_PROGRESS&priority=HIGH&sort=due_desc" +
        "&state=completed&completed_from=2026-11-08T23%3A00%3A00.000Z&completed_to=2026-12-08T23%3A00%3A00.000Z" +
        "&has_file=true&assigned_to=u-7&assignee_name=Ada%20Lovelace&dossier_id=d-1" +
        "&milestone_instance_id=m-1&milestone_label=Customs",
      { ...ROUTES, "/workspace/tasks/board": board(["mine", "team"], "team") },
    );
    await waitFor(() => expect(listPaths().length).toBeGreaterThan(0));
    const p = query(listPaths()[listPaths().length - 1]);
    expect(Object.fromEntries(p)).toMatchObject({
      audience: "team",
      status: "IN_PROGRESS",
      priority: "HIGH",
      sort: "due_desc",
      state: "completed",
      completed_from: "2026-11-08T23:00:00.000Z",
      completed_to: "2026-12-08T23:00:00.000Z",
      has_file: "true",
      assigned_to: "u-7",
      dossier_id: "d-1",
      milestone_instance_id: "m-1",
    });
  });

  it("names the narrowing it arrived with, on the tenant's clock", async () => {
    show(
      "/workspace/tasks?view=list&state=completed&completed_from=2026-11-08T23%3A00%3A00.000Z" +
        "&completed_to=2026-12-08T23%3A00%3A00.000Z&has_file=true",
    );
    // The end is exclusive: the last day named is the one the instant before
    // it falls on in Douala, the 8th.
    expect(await screen.findByText("Completed 09/11/2026 to 08/12/2026, linked to a file")).toBeInTheDocument();
  });

  it("drops a value the server would refuse rather than sending it", async () => {
    show("/workspace/tasks?view=list&state=bogus&status=NOPE&sort=sideways&has_file=yes");
    await waitFor(() => expect(listPaths().length).toBeGreaterThan(0));
    const p = query(listPaths()[listPaths().length - 1]);
    expect(p.get("state")).toBeNull();
    expect(p.get("status")).toBeNull();
    expect(p.get("has_file")).toBeNull();
    // The default order, not the unknown one.
    expect(p.get("sort")).toBe("due_asc");
  });

  it("opens the overdue figure as overdue work, soonest first", async () => {
    show("/workspace/tasks?view=list&state=overdue&sort=due_asc");
    await waitFor(() => expect(listPaths().length).toBeGreaterThan(0));
    const p = query(listPaths()[listPaths().length - 1]);
    expect(p.get("state")).toBe("overdue");
    expect(p.get("sort")).toBe("due_asc");
  });
});

describe("Tasks: opening a child keeps the reader's place (item 23)", () => {
  it("swaps the panel to the child and leaves view, search and audience alone", async () => {
    const user = userEvent.setup();
    show("/workspace/tasks?view=list&q=shipment&audience=team&task=t-1", {
      ...ROUTES,
      "/workspace/tasks/board": board(["mine", "team"], "team"),
    });
    expect(await screen.findByRole("heading", { level: 2, name: "Clear the shipment" })).toBeInTheDocument();
    await user.click(await screen.findByRole("button", { name: "Pay the duty" }));
    expect(await screen.findByRole("heading", { level: 2, name: "Pay the duty" })).toBeInTheDocument();
    const params = query(where);
    expect(params.get("view")).toBe("list");
    expect(params.get("q")).toBe("shipment");
    expect(params.get("audience")).toBe("team");
    // The child was read at the reach the page is showing.
    expect(tenantPaths().some((p) => p.startsWith("/workspace/tasks/c-1") && query(p).get("audience") === "team")).toBe(true);
  });
});
