/**
 * Today — the two panels that were lost when the workspace became a hub.
 *
 * `/workspace` used to be a read-only roll-up of what is awaiting the signed-in
 * user's approval and which of their alerts are unread. When tasks and the
 * calendar moved in, that page became a redirect (workspace-page.tsx) and the
 * hub kept three sections — but the roll-up itself went with the old page. The
 * endpoint was never removed (`workspace.controller.js` → `service.mine`), the
 * full screens still exist (`/approvals`, `/notifications`), and `hub.tsx` still
 * documents "Today keeps a count of what is awaiting approval". Only the
 * on-page summary had quietly vanished, so Today promised a count it no longer
 * showed.
 *
 * These tests pin the summary to the surface: the rows, the empty states, the
 * links out to the two full queues, and the reused self-scoped Recent-activity
 * widget. (A strip of day counts sat here for a while and was dropped by design
 * — the panels and the day list ARE the source of truth, so no number test.)
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, useLocation } from "react-router-dom";
import type { NavAccess } from "@/lib/nav-access";
import { ShellContext } from "@/app/layout/shell-context";
import { EMPTY_SHELL_PREFS } from "@/lib/preferences";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ToastProvider } from "@/components/ui/toast";

const tenant = vi.fn();
const apiPaged = vi.fn();

// Partial mock: `use-resource` imports `ApiError` from the same module to
// classify errors, so replacing the whole module would take that export with it.
// `apiPaged` is stubbed too — the reused `<RecentActivity>` widget feeds on it
// (`/audit/my-feed`), and we only need to know Today mounts the widget.
vi.mock("@/lib/api-client", async () => {
  const actual = await vi.importActual<typeof import("@/lib/api-client")>(
    "@/lib/api-client",
  );
  return {
    ...actual,
    tenant: (...a: unknown[]) => tenant(...a),
    apiPaged: (...a: unknown[]) => apiPaged(...a),
  };
});

// The event dialog Today mounts (closed) asks who is signed in.
vi.mock("@/app/auth/auth-context", async () => {
  const { authContextMock } = await import("@/test/screen-harness");
  return authContextMock();
});

/**
 * The day timeline is not what these tests are about — pin it to a controllable
 * impl so a test can make it succeed or fail. The task and event dialogs, which
 * TodayPage mounts closed, take their mutations from this same module, so the
 * mock is partial rather than a whole-module stub.
 */
const useDayMock = vi.fn();
vi.mock("./hooks", async () => {
  const actual = await vi.importActual<typeof import("./hooks")>("./hooks");
  return {
    ...actual,
    useDay: (args: unknown, opts: unknown) => useDayMock(args, opts),
  };
});

import { TodayPage } from "./today";

/** Where the router is, so a test can see where a click went. */
function Where() {
  const loc = useLocation();
  return <output data-testid="where">{loc.pathname + loc.search}</output>;
}

/** The shell answering for one role; `undefined` leaves it unresolved, which
 *  offers everything (the default for the tests that are not about access). */
const accessOf = (modules: string[], actions?: Record<string, string[]>): NavAccess => ({
  modules,
  actions,
  groups: [],
  byGroup: {},
  isCeo: false,
  version: modules.join("|"),
});

const view = (access?: NavAccess) => {
  const page = (
    <MemoryRouter initialEntries={["/workspace/today"]}>
      <TodayPage />
      <Where />
    </MemoryRouter>
  );
  return render(
    <QueryClientProvider
      client={
        new QueryClient({
          defaultOptions: { queries: { retry: false, gcTime: 0, staleTime: 0 } },
        })
      }
    >
      <ToastProvider>
        {access ? (
          <ShellContext.Provider
            value={{
              access,
              ready: true,
              resolved: true,
              prefs: EMPTY_SHELL_PREFS,
              setPrefs: () => {},
              grantNotice: null,
              dismissGrantNotice: () => {},
            }}
          >
            {page}
          </ShellContext.Provider>
        ) : (
          page
        )}
      </ToastProvider>
    </QueryClientProvider>,
  );
};

const MINE = {
  approvals_awaiting_me: [
    {
      approval_task_id: "a1",
      entity_ref: "purchase_request:PR-1042",
      amount_xaf: 1250000,
      status: "PENDING",
      created_at: "2026-09-14T08:00:00Z",
    },
    {
      approval_task_id: "a2",
      entity_ref: "leave_request:LV-77",
      amount_xaf: null,
      status: "PENDING",
      created_at: "2026-09-15T08:00:00Z",
    },
  ],
  unread_notifications: [
    {
      notification_id: "n1",
      title: "Container left the yard",
      priority: "HIGH",
      event_type_key: "container.gate_out",
      created_at: "2026-09-15T17:30:00Z",
    },
    {
      notification_id: "n2",
      title: "VAT return due",
      priority: "NORMAL",
      event_type_key: "tax.vat_due",
      created_at: "2026-09-16T06:00:00Z",
    },
  ],
};

/** The `{ data, meta }` envelope `apiPaged` reassembles for the feed hook. */
const EMPTY_FEED = {
  data: [],
  total: 0,
  limit: 10,
  offset: 0,
  hasMore: false,
  meta: { window: "all_time", page: 1, page_size: 10, total: 0, has_more: false },
};

/** "Cash to Account For" (MOD-76) — one line the caller still owes a receipt on. */
const OWED = {
  count: 1,
  total_ttc: 85000,
  items: [
    {
      dossier_id: "d1",
      dossier_ref: "DOSS-9",
      costing_line_id: "c1",
      line_label: "Fuel for the Douala run",
      claimed_ttc: 85000,
    },
  ],
};

/** A healthy day timeline — the panel Today does not blank the hub for. */
const DAY_OK = {
  data: { items: [], audience: "mine", audiences: ["mine"], tasks: 0, events: 0 },
  error: null,
  isLoading: false,
  refetch: vi.fn(),
};

/** The panel failing the way it did live: a 500 from the day query. */
const DAY_FAIL = {
  data: undefined,
  error: Object.assign(new Error("Something went wrong on our side. Please try again."), { code: "INTERNAL_ERROR" }),
  isLoading: false,
  refetch: vi.fn(),
};

beforeEach(() => {
  tenant.mockReset();
  tenant.mockImplementation((p: string) => {
    if (p === "/workspace/approvals") return Promise.resolve(MINE.approvals_awaiting_me);
    if (p === "/workspace/alerts") return Promise.resolve(MINE.unread_notifications);
    if (p === "/workspace/context") return Promise.resolve({ timeZone: "Africa/Douala" });
    if (p === "/costing/reconciliations/owed") return Promise.resolve(OWED);
    return Promise.resolve({});
  });
  apiPaged.mockReset();
  apiPaged.mockResolvedValue(EMPTY_FEED);
  useDayMock.mockReset();
  useDayMock.mockReturnValue(DAY_OK);
});

describe("Today — the approvals and alerts roll-up", () => {
  it("reads approvals and alerts through focused Today endpoints", async () => {
    view();
    await screen.findByText("Purchase request PR-1042");
    expect(tenant).toHaveBeenCalledWith("/workspace/approvals");
    expect(tenant).toHaveBeenCalledWith("/workspace/alerts");
  });

  it("mounts the self-scoped Recent activity widget beside the day", async () => {
    view();
    // The reused widget renders its own heading even while its feed is empty.
    await screen.findByRole("heading", { name: "Recent Activity" });
    // It pulls the caller's own feed, not a tenant-wide log.
    expect(apiPaged).toHaveBeenCalledWith("/tenant/audit/my-feed?page=1");
    // An empty feed shows the widget's honest empty state rather than a crash.
    expect(await screen.findByText("No activity yet")).toBeTruthy();
  });

  it("shows the receipts the person still owes, with a deep link to the sheet", async () => {
    view();
    // The heading paints while the owed fetch is still in flight; wait for the
    // row itself so the assertions below run against the populated list.
    await screen.findByText("DOSS-9");
    expect(screen.getByText(/Fuel for the Douala run/)).toBeTruthy();

    // The sheet's own deep link (reconciliation.tsx reads `dossier` and
    // `line`). The old `/costing/reconciliation/d1` matched no route and
    // landed on the Control Tower.
    const upload = screen.getByRole("link", { name: /Upload/ });
    expect(upload.getAttribute("href")).toBe("/costing/reconciliation?dossier=d1&line=c1");
  });

  it("says so when nothing is owed", async () => {
    tenant.mockImplementation((p: string) => {
      if (p === "/workspace/approvals") return Promise.resolve(MINE.approvals_awaiting_me);
      if (p === "/workspace/alerts") return Promise.resolve(MINE.unread_notifications);
      if (p === "/workspace/context") return Promise.resolve({ timeZone: "Africa/Douala" });
      return Promise.resolve({ count: 0, total_ttc: 0, items: [] });
    });
    view();

    expect(await screen.findByText(/No receipts owed/)).toBeTruthy();
  });

  it("lists every approval row with a humanised ref and its amount", async () => {
    view();
    await screen.findByText("Purchase request PR-1042");

    expect(screen.getByText("Leave request LV-77")).toBeTruthy();
    // The funded row shows its amount…
    expect(screen.getByText(/1[.,]250[.,]000/)).toBeTruthy();
    // …and `money(null)` renders an em dash, so the empty row carries one
    // rather than a misleading "0.00 XAF".
    expect(screen.getAllByText("—").length).toBeGreaterThanOrEqual(1);
  });

  it("opens THAT approval on Today when its row is clicked, with the answer in its window (B-06, D10)", async () => {
    const rest = tenant.getMockImplementation()!;
    tenant.mockImplementation((p: string) => {
      const id = /^\/approvals\/([^/]+)\/review$/.exec(p)?.[1];
      if (!id) return rest(p);
      const row = MINE.approvals_awaiting_me.find((a) => a.approval_task_id === id);
      return Promise.resolve({ ...row, step_kind: "APPROVE", paper: null, paper_hidden: false, may_decide: true, changes: null, refused: null, signature: null });
    });
    const user = userEvent.setup();
    view();
    await screen.findByText("Purchase request PR-1042");
    // Nothing is decided from the row: the paper is read first.
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Reject" })).toBeNull();

    await user.click(screen.getByRole("button", { name: /Leave request LV-77/ }));
    const win = await screen.findByRole("dialog", { name: /Leave request LV-77/ });
    expect(await within(win).findByRole("button", { name: "Approve" })).toBeTruthy();
    expect(within(win).getByText("2 of 2")).toBeTruthy();
    expect(tenant).toHaveBeenCalledWith("/approvals/a2/review");
  });

  it("lists every unread alert with its priority", async () => {
    view();
    await screen.findByText("Container left the yard");

    expect(screen.getByText("VAT return due")).toBeTruthy();
    // `<Pill>` humanises a string child (`enumLabel`), so the tokens the
    // database stores arrive sentence-cased — "HIGH" reads as "High", the same
    // as on /notifications.
    expect(screen.getByText("High")).toBeTruthy();
    expect(screen.getByText("Normal")).toBeTruthy();
  });

  it("links out to the two full queues", async () => {
    view();
    await screen.findByText("Purchase request PR-1042");

    const queue = screen.getByRole("link", { name: /Open Queue/ });
    const all = screen.getByRole("link", { name: /All Notifications/ });
    expect(queue.getAttribute("href")).toBe("/control/approvals");
    expect(all.getAttribute("href")).toBe("/workspace/notifications");
  });

  it("says so when there is nothing to act on, rather than showing a blank panel", async () => {
    tenant.mockResolvedValue({
      approvals_awaiting_me: [],
      unread_notifications: [],
    });
    view();

    expect(
      await screen.findByText("Nothing awaiting your validation or approval."),
    ).toBeTruthy();
    expect(await screen.findByText("You're all caught up.")).toBeTruthy();
  });

  it("still renders when the roll-up endpoint answers nothing at all", async () => {
    // `workspace.repo.safe()` turns a failed read into an empty list, so a
    // response with neither key is a real shape and not a programming error.
    tenant.mockResolvedValue({});
    view();

    expect(
      await screen.findByText("Nothing awaiting your validation or approval."),
    ).toBeTruthy();
  });
});

/* ── the phone truncates, it does not clip ───────────────────────────────────
 *
 * `truncate` is `white-space: nowrap`, so the element wearing it has a
 * min-content width of the WHOLE string — and an element's automatic minimum
 * size is its min-content width. A title span without `min-w-0` therefore
 * cannot shrink: it widens its row, its panel, and (the panel being a grid
 * item, whose automatic minimum is likewise its min-content width) the grid
 * track they share. Both boxes in the row then run past the right edge of a
 * 390px phone, where the shell's `overflow-x-hidden` — the main scroll region
 * is `overflow-y-auto overflow-x-hidden` — clips them. That is the report this
 * pins: "Awaiting Me" and "Unread Alerts" cut off together on the right, with
 * a long alert subject the thing that triggers it.
 *
 * jsdom has no layout engine, so what is asserted here is the PAIR of classes
 * that makes shrinking possible: the mechanism, not the pixels. The pixels are
 * `e2e/layout.spec.ts`'s job — and note that its phone block's
 * `hasHorizontalScroll(page) === false` could never have caught this, because
 * the shell hides horizontal overflow: a clipped box does not scroll, it just
 * disappears. A gate for this class has to measure each box against the
 * viewport, which is what the class assertions below stand in for until then.
 */
describe("Today — a long line truncates rather than widening the boxes", () => {
  it("gives the alert title two lines at most and `min-w-0`", async () => {
    view();
    const title = await screen.findByText("Container left the yard");

    expect(title.className).toContain("line-clamp-2");
    expect(title.className).toContain("min-w-0");
  });

  it("gives the approval row's own cell a shrinkable minimum", async () => {
    view();
    const ref = await screen.findByText("Purchase request PR-1042");

    // Two lines at most: what is approved comes last, and one line cut it off.
    expect(ref.className).toContain("line-clamp-2");
    expect(ref.className).toContain("min-w-0");
  });

  it("keeps both top panels shrinkable as grid items", async () => {
    // The inner fix is the row; this is the boundary that stops the NEXT row
    // from dragging the pair out of the phone again.
    view();
    await screen.findByText("Container left the yard");

    for (const name of ["Awaiting Me", "Unread Alerts"]) {
      const card = screen.getByRole("heading", { name }).closest(".bg-card");
      expect(card, `${name} panel`).toBeTruthy();
      expect(card!.className).toContain("min-w-0");
    }
  });
});

/* A 500 from one panel must not blank the hub.
 *
 * Production on 18 September 2026: `GET /workspace/day` answered 500 while
 * every other Today panel (`/approvals`, `/alerts`, the owed-receipts read)
 * kept rendering. The screenshot showed the day panel dead and the rest fine.
 * That isolation is deliberate — the panels are independent queries, each
 * with its own error branch and retry — and the point of this test is to pin
 * it so a refactor that makes the day gate the rest of the page is caught,
 * not merged. */
describe("Today — one panel's failure stays one panel's failure", () => {
  it("shows the day panel unavailable while approvals, alerts, activity and receipts still render", async () => {
    useDayMock.mockReturnValue(DAY_FAIL);
    /* The default `beforeEach` tenant mock answers every focused read, so by
       the time this overrides only `useDay` the sibling panels have the data
       they need. The day is the one that failed; the rest answer for
       themselves — and that is the whole point. */
    view();

    expect(await screen.findByText(/Something went wrong on our side/)).toBeTruthy();
    expect(screen.getByRole("button", { name: /Retry/ })).toBeTruthy();
    expect(await screen.findByText("Purchase request PR-1042")).toBeTruthy();
    expect(screen.getByText("Container left the yard")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Recent Activity" })).toBeTruthy();
    expect(screen.getByText("DOSS-9")).toBeTruthy();

    // The hub did not crash: the header and the other panels are still on the page.
    expect(screen.getByRole("heading", { name: "Today" })).toBeTruthy();
  });
});

/* ── the audit of 08/12/2026 ──────────────────────────────────────────────── */

const TASK_ON_FILE = {
  kind: "task",
  at: "2026-12-01T16:00:00Z",
  id: "t1",
  title: "Chase the bill of lading",
  status: "TO_DO",
  priority: "HIGH",
  link_url: "/operations/files/f1",
  entity_type: "dossier",
  entity_id: "f1",
  assigned_to_name: null,
  subtask_count: 0,
  subtask_done_count: 0,
  is_overdue: false,
};
const OVERDUE_TASK = {
  ...TASK_ON_FILE,
  id: "t2",
  title: "File the customs declaration",
  at: "2026-11-28T08:00:00Z",
  link_url: null,
  entity_type: null,
  entity_id: null,
  is_overdue: true,
};
const ALL_DAY_EVENT = {
  kind: "event",
  at: "2026-11-30T23:00:00Z",
  id: "e1",
  title: "Port strike",
  event_type: "OTHER",
  location: null,
  all_day: true,
  end_at: "2026-12-01T23:00:00Z",
  link_url: null,
  entity_type: null,
  entity_id: null,
  participant_count: 0,
};
const dayWith = (items: unknown[], truncated = false) => ({
  ...DAY_OK,
  data: {
    ...DAY_OK.data,
    timezone: "Africa/Douala",
    items,
    truncated: { tasks: truncated, events: false, deadlines: false },
  },
});

describe("Today — the header is My Workspace's", () => {
  it("carries the hub crumb, as Notifications and My Security do", async () => {
    view();
    expect(await screen.findByRole("link", { name: "My Workspace" })).toHaveAttribute("href", "/workspace");
    expect(screen.getByRole("button", { name: "New Event" })).toBeTruthy();
  });
});

describe("Today — the request carries the day the page shows", () => {
  afterEach(() => vi.useRealTimers());

  it("sends the tenant-local day, not the browser's or the server's", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    // 23:30 UTC on 1 Dec is 00:30 on 2 Dec in Douala (UTC+1).
    vi.setSystemTime(new Date("2026-12-01T23:30:00Z"));
    view();
    await waitFor(() =>
      expect(useDayMock).toHaveBeenCalledWith(
        { from: "2026-12-02", to: "2026-12-03" },
        { enabled: true },
      ),
    );
  });

  it("waits for the zone before asking", () => {
    view();
    // The first render has no zone yet: the read is held rather than sent
    // with the server's own "today".
    expect(useDayMock.mock.calls[0]).toEqual([{}, { enabled: false }]);
  });
});

describe("Today — a row opens its own task or event", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-01T10:00:00Z"));
  });
  afterEach(() => vi.useRealTimers());

  it("opens the task, with the linked record beside it as its own link", async () => {
    useDayMock.mockReturnValue(dayWith([TASK_ON_FILE]));
    const user = userEvent.setup();
    view();
    const row = await screen.findByRole("button", { name: /Chase the bill of lading/ });
    const record = screen.getByRole("link", { name: /Open the linked dossier/ });
    expect(record).toHaveAttribute("href", "/operations/files/f1");
    expect(record).toHaveTextContent("Open Dossier");

    await user.click(row);
    expect(screen.getByTestId("where")).toHaveTextContent("/workspace/tasks?task=t1");
  });

  it("does not offer the record to someone who cannot open it", async () => {
    useDayMock.mockReturnValue(dayWith([TASK_ON_FILE]));
    view(accessOf(["MOD-00A"]));
    await screen.findByRole("button", { name: /Chase the bill of lading/ });
    expect(screen.queryByRole("link", { name: /Open the linked dossier/ })).toBeNull();
  });

  it("prints the time alone for today, the day for carried-in work, and All day for an all-day event", async () => {
    useDayMock.mockReturnValue(dayWith([ALL_DAY_EVENT, OVERDUE_TASK, TASK_ON_FILE]));
    view();
    const allDay = (await screen.findByText("Port strike")).closest("li")!;
    expect(within(allDay).getByText("All day")).toBeTruthy();
    expect(within(allDay).queryByText(/00:00/)).toBeNull();

    const today = screen.getByText("Chase the bill of lading").closest("li")!;
    expect(within(today).getByText("17:00")).toBeTruthy();

    const overdue = screen.getByText("File the customs declaration").closest("li")!;
    expect(within(overdue).getByText("28 Nov, 09:00")).toBeTruthy();
  });

  it("makes the cap note two links, to Tasks and to Calendar", async () => {
    useDayMock.mockReturnValue(dayWith([TASK_ON_FILE], true));
    view();
    expect(await screen.findByRole("link", { name: "Tasks" })).toHaveAttribute("href", "/workspace/tasks");
    expect(screen.getByRole("link", { name: "Calendar" })).toHaveAttribute("href", "/workspace/calendar");
  });
});

describe("Today — write buttons and panels follow the grant", () => {
  it("offers no New Task in the empty day to a role that cannot create", async () => {
    view(accessOf(["MOD-00A", "MOD-67"], { "MOD-67": ["approve"] }));
    expect(await screen.findByText("Nothing due today")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "New Task" })).toBeNull();
    expect(screen.queryByRole("button", { name: "New Event" })).toBeNull();
  });

  it("leaves Awaiting Me out for a role that cannot open the approvals queue", async () => {
    view(accessOf(["MOD-00A"]));
    await screen.findByText("Container left the yard");
    expect(screen.queryByRole("heading", { name: "Awaiting Me" })).toBeNull();
    expect(tenant).not.toHaveBeenCalledWith(expect.stringContaining("/approvals/"), expect.anything());
  });

  it("keeps Awaiting Me for a role that can", async () => {
    view(accessOf(["MOD-00A", "MOD-67"]));
    expect(await screen.findByRole("heading", { name: "Awaiting Me" })).toBeTruthy();
  });

  it("names the receipt line as text, with no Upload, for a role without the sheet", async () => {
    view(accessOf(["MOD-00A"]));
    expect(await screen.findByText("DOSS-9")).toBeTruthy();
    expect(screen.getByText("DOSS-9").closest("a")).toBeNull();
    expect(screen.queryByRole("link", { name: /Upload/ })).toBeNull();
  });
});

describe("Today — alerts and approvals say what they are", () => {
  it("prints the priority as a word and opens an alert's target, reading it on the way", async () => {
    tenant.mockImplementation((p: string) => {
      if (p === "/workspace/alerts")
        return Promise.resolve([
          { ...MINE.unread_notifications[0], link_url: "/operations/files/f1" },
          MINE.unread_notifications[1],
        ]);
      if (p === "/workspace/context") return Promise.resolve({ timeZone: "Africa/Douala" });
      return Promise.resolve([]);
    });
    const user = userEvent.setup();
    view();
    const link = (await screen.findByText("Container left the yard")).closest("a")!;
    expect(link).toHaveAttribute("href", "/operations/files/f1");
    expect(within(link).getByText("High")).toBeTruthy();

    await user.click(link);
    expect(tenant).toHaveBeenCalledWith("/notifications/n1/read", { method: "POST" });
    expect(screen.getByTestId("where")).toHaveTextContent("/operations/files/f1");
  });

  it("makes an alert with nowhere to go a button that marks it read", async () => {
    const user = userEvent.setup();
    view();
    const btn = await screen.findByRole("button", { name: "Mark read: VAT return due" });
    await user.click(btn);
    expect(tenant).toHaveBeenCalledWith("/notifications/n2/read", { method: "POST" });
  });

  it("says how many more alerts there are, with a link to the rest", async () => {
    const many = Array.from({ length: 10 }, (_, i) => ({
      notification_id: `n${i}`,
      title: `Alert ${i}`,
      priority: "NORMAL",
      created_at: "2026-09-15T17:30:00Z",
    }));
    tenant.mockImplementation((p: string) => {
      if (p === "/workspace/alerts") return Promise.resolve(many);
      if (p === "/workspace/context") return Promise.resolve({ timeZone: "Africa/Douala" });
      return Promise.resolve([]);
    });
    view();
    expect(await screen.findByRole("link", { name: "and 2 more" })).toHaveAttribute(
      "href",
      "/workspace/notifications",
    );
  });

  it("names an approval by its record's number or its person, not a UUID", async () => {
    tenant.mockImplementation((p: string) => {
      if (p === "/workspace/approvals")
        return Promise.resolve([
          {
            approval_task_id: "a9",
            entity_ref: "invoice:3fa85f64-5717-4562-b3fc-2c963f66afa6",
            entity_label: "FAC-2026-0012",
            amount_xaf: 50000,
          },
          {
            approval_task_id: "a8",
            entity_ref: "leave_allowance:8b2c1d00-0000-0000-0000-000000000000",
            leave_kind: "leave",
            leave_employee: "Awa Ndiaye",
          },
        ]);
      if (p === "/workspace/context") return Promise.resolve({ timeZone: "Africa/Douala" });
      return Promise.resolve([]);
    });
    view();
    expect(await screen.findByText("Invoice FAC-2026-0012")).toBeTruthy();
    expect(screen.getByText("Leave · Awa Ndiaye")).toBeTruthy();
    expect(screen.queryByText(/3fa85f64/)).toBeNull();
  });

  it("names an invoice by its client and its day while it has no number (INV-05)", async () => {
    tenant.mockImplementation((p: string) => {
      if (p === "/workspace/approvals")
        return Promise.resolve([
          {
            approval_task_id: "a7",
            entity_ref: "invoice:3fa85f64-5717-4562-b3fc-2c963f66afa6",
            workflow_name: "Invoice approval",
            amount_xaf: "1250000.00",
            entity_facts: { kind: "FINAL", who: "Probe SARL", file: "SLAS-OPS-2026-0001", amount: "1250000.00", currency: "XAF", on: "2026-12-24" },
          },
        ]);
      if (p === "/workspace/context") return Promise.resolve({ timeZone: "Africa/Douala" });
      return Promise.resolve([]);
    });
    view();
    expect(await screen.findByText("Invoice · Probe SARL, SLAS-OPS-2026-0001 · 24 Dec 2026")).toBeTruthy();
  });

  it("prints no count under Cash to Account For when its read failed", async () => {
    tenant.mockImplementation((p: string) => {
      if (p === "/costing/reconciliations/owed") return Promise.reject(new Error("Could not load receipts."));
      if (p === "/workspace/context") return Promise.resolve({ timeZone: "Africa/Douala" });
      return Promise.resolve([]);
    });
    view();
    expect(await screen.findByText("Could not load receipts.")).toBeTruthy();
    expect(screen.queryByText(/^0 for/)).toBeNull();
  });
});
