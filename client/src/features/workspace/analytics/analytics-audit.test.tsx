/**
 * Analytics, the My Workspace audit of 08/12/2026: what each fix promised, as
 * the reader meets it.
 *
 *   1.  the page carries HubCrumb "My Workspace" and <HubTabs />, so a phone
 *       (where the ribbon is not drawn) can still move between sections;
 *   44. the employee filter searches the assignee lookup, never `/employees`
 *       (the employee master, refused to Operations);
 *   45. every drill-down opens the Tasks list filtered the way its figure was
 *       counted (the Tasks page reads these parameters, so their NAMES are the
 *       contract: view, audience, status, priority, assigned_to,
 *       assignee_name, dossier_id, state, sort, completed_from, completed_to,
 *       has_file);
 *   46. chart days read day-first, and a quiet day is a row, not a gap;
 *   48. a blocked task opens at the audience it was counted at;
 *   49. "Last 7 Days" is seven days, and the footer names a city, not a zone id;
 *   50. a capped panel says "Showing N of M" and opens the whole list.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { screen, within, waitFor, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useLocation } from "react-router-dom";

import { renderScreen } from "@/test/screen-harness";

vi.mock("@/lib/api-client", async () => {
  const { apiClientMock } = await import("@/test/screen-harness");
  const { vi: v } = await import("vitest");
  const m = await apiClientMock();
  // Spies over the harness's fakes, so a test can say which paths were asked.
  return { ...m, tenant: v.fn(m.tenant), api: v.fn(m.api), tenantPaged: v.fn(m.tenantPaged) };
});

// The strip itself is the hub's (tabbed-hub.test.tsx pins what it draws); what
// this page owes is to place it, so it is stood in for by a marker that can
// only appear if the page renders <HubTabs />.
vi.mock("@/components/tabbed-hub", async () => {
  const actual = await vi.importActual<typeof import("@/components/tabbed-hub")>(
    "@/components/tabbed-hub",
  );
  return {
    ...actual,
    HubTabs: () => <nav aria-label="My Workspace sections" data-testid="hub-tabs" />,
  };
});

import { tenant, api, tenantPaged } from "@/lib/api-client";
import { AnalyticsPage } from "./analytics-page";
import { ASSIGNEES_PATH } from "../assignees";

const WINDOW = {
  from: "2026-09-14T23:00:00.000Z",
  to: "2026-09-17T23:00:00.000Z",
  timezone: "Africa/Douala",
  clamped: false,
  max_days: 370,
};

const ANALYTICS = {
  window: WINDOW,
  audience: "mine",
  audiences: ["mine", "team"],
  filters: { status: null, priority: null, assigned_to: null, scope_id: null, dossier_id: null },
  summary: { open: 17, overdue: 4, blocked: 2, completed: 23, cancelled: 1, total: 41 },
  // Three days, the middle one quiet: the server sends it as a zero row.
  throughput: [
    { day: "2026-09-15", completed: 3 },
    { day: "2026-09-16", completed: 0 },
    { day: "2026-09-17", completed: 5 },
  ],
  overdue_aging: [
    { bucket: "<1", tasks: 1 },
    { bucket: "1-2", tasks: 0 },
    { bucket: "3-7", tasks: 2 },
    { bucket: "8-30", tasks: 1 },
    { bucket: "30+", tasks: 0 },
  ],
  workload: [
    { user_id: "u-2", assignee_name: "Awa Ndiaye", open_tasks: 9, overdue_tasks: 2, blocked_tasks: 1 },
    { user_id: null, assignee_name: "Unassigned", open_tasks: 8, overdue_tasks: 2, blocked_tasks: 1 },
  ],
  cycle_time: {
    buckets: [
      { bucket: "<1", tasks: 4, avg_days: 0.4 },
      { bucket: "1-2", tasks: 6, avg_days: 1.5 },
      { bucket: "3-7", tasks: 9, avg_days: 4.2 },
      { bucket: "8-30", tasks: 3, avg_days: 12 },
      { bucket: "30+", tasks: 1, avg_days: 44 },
    ],
    median_days: 3.5,
  },
  blocked: [
    {
      task_id: "t-1",
      title: "File the customs declaration",
      status: "TO_DO",
      priority: "HIGH",
      due_at: "2026-09-20T16:00:00.000Z",
      assigned_to_name: "Awa Ndiaye",
      blocking_count: 1,
      blockage_note: "Waiting for the certificate of origin.",
      blockage_eta: null,
      blocked_since: "2026-09-10T09:00:00.000Z",
      link_url: "/workspace/tasks?task=t-1",
    },
  ],
  burndown: {
    open_at_start: 12,
    days: [
      { day: "2026-09-15", created: 3, completed: 1, open: 14 },
      { day: "2026-09-16", created: 0, completed: 0, open: 14 },
      { day: "2026-09-17", created: 0, completed: 5, open: 9 },
    ],
  },
  composition: [{ status: "TO_DO", priority: "HIGH", tasks: 6 }],
  by_file: [
    {
      dossier_id: "d-1",
      dossier_ref: "SL-7Z3K9QW2M4XB-SM",
      client_name: "Brasseries du Cameroun",
      label: "SL-7Z3K9QW2M4XB-SM",
      open_tasks: 6,
      overdue_tasks: 2,
      blocked_tasks: 1,
      completed_tasks: 4,
      total_tasks: 10,
    },
  ],
  by_milestone: [],
  totals: { workload: 2, blocked: 1, by_file: 1 },
};

type Data = typeof ANALYTICS;

/** Where the router is, drawn so a test can read where a click took it. */
function Where() {
  const l = useLocation();
  return <output data-testid="where">{`${l.pathname}${l.search}`}</output>;
}

function view(path = "/workspace/analytics", data: Data | Record<string, unknown> = ANALYTICS, extra: Record<string, unknown> = {}) {
  return renderScreen(
    <>
      <AnalyticsPage />
      <Where />
    </>,
    { path, routes: { "/workspace/analytics": data, ...extra } },
  );
}

/** The URL the last navigation landed on, as path + parsed query. */
function landed() {
  const href = screen.getByTestId("where").textContent ?? "";
  const [path, query = ""] = href.split("?");
  return { path, params: Object.fromEntries(new URLSearchParams(query)) };
}

/** Every path the screen asked the API for. */
function asked(): string[] {
  return [
    ...vi.mocked(tenant).mock.calls,
    ...vi.mocked(api).mock.calls,
    ...vi.mocked(tenantPaged).mock.calls,
  ].map((c) => String(c[0]));
}

const showTables = async (user: ReturnType<typeof userEvent.setup>) => {
  const group = screen.getByRole("radiogroup", { name: "How to show the figures" });
  await user.click(within(group).getByRole("radio", { name: "Tables" }));
};

beforeEach(() => {
  vi.mocked(tenant).mockClear();
  vi.mocked(api).mockClear();
  vi.mocked(tenantPaged).mockClear();
});

describe("item 1: the header is My Workspace's", () => {
  it("carries the hub crumb and the section strip", async () => {
    view();
    await screen.findByText("17");
    expect(screen.getByRole("link", { name: "My Workspace" })).toHaveAttribute("href", "/workspace");
    expect(screen.getByTestId("hub-tabs")).toBeInTheDocument();
  });
});

describe("item 44: the employee filter searches the assignee lookup", () => {
  it("asks /workspace/tasks/assignees, never /employees, and files the pick in the URL", async () => {
    const user = userEvent.setup();
    view("/workspace/analytics", ANALYTICS, {
      [ASSIGNEES_PATH]: [{ user_id: "u-7", full_name: "Awa Ndiaye" }],
    });
    await screen.findByText("17");

    await user.click(screen.getByRole("button", { name: "Employee" }));
    await user.type(screen.getByRole("combobox", { name: "Employee" }), "awa");
    const option = await screen.findByRole("option", { name: "Awa Ndiaye" });
    fireEvent.mouseDown(option);

    await waitFor(() => expect(landed().params.assigned_to).toBe("u-7"));
    expect(landed().params.assignee_name).toBe("Awa Ndiaye");
    expect(asked().some((p) => p.startsWith(`${ASSIGNEES_PATH}?`))).toBe(true);
    expect(asked().filter((p) => p.startsWith("/employees"))).toEqual([]);
  });

  it("is not offered to someone who may measure only their own work", async () => {
    view("/workspace/analytics", { ...ANALYTICS, audiences: ["mine"] });
    await screen.findByText("17");
    expect(screen.queryByRole("button", { name: "Employee" })).not.toBeInTheDocument();
    expect(asked().filter((p) => p.startsWith("/employees"))).toEqual([]);
  });
});

describe("item 45: each drill-down opens the rows its figure counted", () => {
  it.each([
    ["Open", { state: "open" }],
    ["Overdue", { state: "overdue", sort: "due_asc" }],
    ["Blocked", { state: "blocked" }],
    ["Completed", { state: "completed", completed_from: WINDOW.from, completed_to: WINDOW.to }],
  ])("the %s tile", async (label, expected) => {
    view();
    await screen.findByText("17");
    fireEvent.click(screen.getByRole("button", { name: new RegExp(`^${label}\\s*\\d+`) }));
    expect(landed()).toEqual({ path: "/workspace/tasks", params: { view: "list", ...expected } });
  });

  it("carries the page's own filters with it: audience, status, priority, person and file", async () => {
    view(
      "/workspace/analytics?audience=team&status=IN_PROGRESS&priority=HIGH&assigned_to=u-7&assignee_name=Awa%20Ndiaye&dossier_id=d-1",
      { ...ANALYTICS, audience: "team" },
    );
    await screen.findByText("17");
    fireEvent.click(screen.getByRole("button", { name: /^Overdue\s*4/ }));
    expect(landed()).toEqual({
      path: "/workspace/tasks",
      params: {
        view: "list",
        audience: "team",
        status: "IN_PROGRESS",
        priority: "HIGH",
        assigned_to: "u-7",
        assignee_name: "Awa Ndiaye",
        dossier_id: "d-1",
        state: "overdue",
        sort: "due_asc",
      },
    });
  });

  it("Overdue Aging's Open the List opens the overdue rows, oldest deadline first", async () => {
    view();
    await screen.findByText("17");
    // Nothing is capped in this fixture, so the panel's own button is the only
    // "Open the List" on the page.
    fireEvent.click(screen.getByRole("button", { name: "Open the List" }));
    expect(landed().params).toEqual({ view: "list", state: "overdue", sort: "due_asc" });
  });

  it("a Workload row opens that person's open work, named", async () => {
    const user = userEvent.setup();
    view();
    await screen.findByText("17");
    await showTables(user);
    const table = screen.getAllByRole("table").find((t) => /Open work by assignee/i.test(t.textContent ?? "")) as HTMLElement;
    const row = within(table).getByText("Awa Ndiaye").closest("tr") as HTMLElement;
    fireEvent.click(within(row).getByRole("button", { name: "Open" }));
    expect(landed().params).toEqual({ view: "list", state: "open", assigned_to: "u-2", assignee_name: "Awa Ndiaye" });
  });

  it("a Work by Operations File row opens that file's open work", async () => {
    const user = userEvent.setup();
    view();
    await screen.findByText("17");
    await showTables(user);
    const table = screen.getAllByRole("table").find((t) => /Open work by operations file/i.test(t.textContent ?? "")) as HTMLElement;
    const row = within(table).getByText("SL-7Z3K9QW2M4XB-SM").closest("tr") as HTMLElement;
    fireEvent.click(within(row).getByRole("button", { name: "Open" }));
    expect(landed().params).toEqual({ view: "list", state: "open", dossier_id: "d-1" });
  });
});

describe("item 46: chart days read day-first, quiet days included", () => {
  it("the throughput and burn-down tables print every day as dd/mm/yyyy, the quiet one as zero", async () => {
    const user = userEvent.setup();
    view();
    await screen.findByText("17");
    await showTables(user);

    const throughput = screen.getAllByRole("table").find((t) => /Tasks completed per day/i.test(t.textContent ?? "")) as HTMLElement;
    const rows = within(throughput).getAllByRole("row").slice(1).map((r) =>
      within(r).getAllByRole("cell").map((c) => c.textContent),
    );
    expect(rows.map((r) => r.join(" "))).toEqual(["15/09/2026 3", "16/09/2026 0", "17/09/2026 5"]);

    const burndown = screen.getAllByRole("table").find((t) => /16\/09\/2026/.test(t.textContent ?? "") && t !== throughput) as HTMLElement;
    expect(within(burndown).getByText("16/09/2026")).toBeInTheDocument();

    // No ISO day reaches the reader anywhere on the page.
    expect(document.body.textContent).not.toMatch(/2026-09-1\d/);
  });

  it("the chart describes every day of the period, not only the busy ones", async () => {
    view();
    await screen.findByText("17");
    expect(screen.getByLabelText("Tasks completed on each of 3 days in the selected period.")).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/2026-09-1\d/);
  });
});

describe("item 48: a blocked task opens at the audience it was counted at", () => {
  async function openBlocked(path: string, data: Data) {
    const user = userEvent.setup();
    view(path, data);
    await screen.findByText("17");
    await showTables(user);
    fireEvent.click(screen.getByRole("button", { name: "File the customs declaration" }));
    return landed();
  }

  it("under My Team, the task opens with audience=team", async () => {
    const out = await openBlocked("/workspace/analytics?audience=team", { ...ANALYTICS, audience: "team" });
    expect(out).toEqual({ path: "/workspace/tasks", params: { task: "t-1", audience: "team" } });
  });

  it("under My Work, the link is left as the server sent it", async () => {
    const out = await openBlocked("/workspace/analytics", ANALYTICS);
    expect(out).toEqual({ path: "/workspace/tasks", params: { task: "t-1" } });
  });
});

describe("item 49: the window is what the label says", () => {
  afterEach(() => vi.useRealTimers());

  it.each([
    ["7", "2026-12-02"],
    ["30", "2026-11-09"],
    ["90", "2026-09-10"],
    ["365", "2025-12-09"],
  ])("Last %s: asks from that many days back to tomorrow, on the tenant's clock", async (range, from) => {
    vi.useFakeTimers({ toFake: ["Date"] });
    // 23:30 UTC on 7 Dec is 00:30 on 8 Dec in Douala: the tenant's today is the 8th.
    vi.setSystemTime(new Date("2026-12-07T23:30:00Z"));
    view(`/workspace/analytics?range=${range}`);
    await screen.findByText("17");
    const call = asked().find((p) => p.startsWith("/workspace/analytics?")) as string;
    const params = new URLSearchParams(call.split("?")[1]);
    expect(params.get("from")).toBe(from);
    expect(params.get("to")).toBe("2026-12-09");
    const days = (Date.parse(params.get("to") as string) - Date.parse(params.get("from") as string)) / 86400000;
    expect(days).toBe(Number(range));
  });

  it("the footer names the city and the first and last day counted, day-first", async () => {
    view();
    expect(await screen.findByText("Counted on Douala time, 15/09/2026 to 17/09/2026.")).toBeInTheDocument();
    expect(screen.queryByText(/Africa\/Douala/)).not.toBeInTheDocument();
  });
});

describe("item 50: a capped panel says so", () => {
  it("prints Showing N of M under a cut list, and opens the whole of it", async () => {
    view("/workspace/analytics", { ...ANALYTICS, totals: { workload: 31, blocked: 60, by_file: 27 } });
    await screen.findByText("17");
    expect(screen.getByText("Showing 2 of 31")).toBeInTheDocument();
    expect(screen.getByText("Showing 1 of 60")).toBeInTheDocument();
    expect(screen.getByText("Showing 1 of 27")).toBeInTheDocument();

    const notice = screen.getByText("Showing 2 of 31").parentElement as HTMLElement;
    fireEvent.click(within(notice).getByRole("button", { name: "Open the List" }));
    expect(landed().params).toEqual({ view: "list", state: "open" });
  });

  it.each([
    ["Showing 1 of 60", { state: "blocked" }],
    ["Showing 1 of 27", { state: "open", has_file: "true" }],
  ])("%s opens the rows that panel counted", async (text, expected) => {
    view("/workspace/analytics", { ...ANALYTICS, totals: { workload: 2, blocked: 60, by_file: 27 } });
    await screen.findByText("17");
    const notice = screen.getByText(text).parentElement as HTMLElement;
    fireEvent.click(within(notice).getByRole("button", { name: "Open the List" }));
    expect(landed().params).toEqual({ view: "list", ...expected });
  });

  it("says nothing when the panel holds every row", async () => {
    view();
    await screen.findByText("17");
    expect(screen.queryByText(/^Showing \d+ of \d+$/)).not.toBeInTheDocument();
  });
});
