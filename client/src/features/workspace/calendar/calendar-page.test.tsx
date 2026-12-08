/**
 * Calendar page: its header, its three empty agendas, and its weeks.
 *
 * My Workspace audit of 08/12/2026:
 *
 *   1.  the page carries HubCrumb "My Workspace" and <HubTabs />, so a phone
 *       (where the ribbon is not drawn) can still move between sections;
 *   36. a failed read, a filter that matches nothing and a month with nothing
 *       in it are three different facts, and the agenda says which one it is;
 *   39. the week view names its days day-first (CLAUDE.md rule two);
 *   40. weeks start on Monday (D3): month grid, week view and the phone's
 *       column letters.
 *
 * Live QA of 08/12/2026:
 *
 *   QA-5. the week view gives every event its time on the tenant's clock,
 *         "16:00 to 18:00" or "All day", in start order, and a deadline its
 *         time when somebody chose one.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ToastProvider } from "@/components/ui/toast";
import { ApiError } from "@/lib/api-client";

const tenant = vi.fn();
vi.mock("@/lib/api-client", async () => {
  const actual = await vi.importActual<typeof import("@/lib/api-client")>("@/lib/api-client");
  return {
    ...actual,
    tenant: (...a: unknown[]) => tenant(...a),
  };
});

vi.mock("@/app/auth/auth-context", async () => {
  const { authContextMock } = await import("@/test/screen-harness");
  return authContextMock();
});

// The strip itself is the hub's (tabbed-hub.test.tsx pins what it draws); what
// this page owes is to place it, so the real component is stood in for by a
// marker that can only appear if the page renders <HubTabs />.
vi.mock("@/components/tabbed-hub", async () => {
  const actual = await vi.importActual<typeof import("@/components/tabbed-hub")>(
    "@/components/tabbed-hub",
  );
  return {
    ...actual,
    HubTabs: () => <nav aria-label="My Workspace sections" data-testid="hub-tabs" />,
  };
});

import type { CalendarEvent, Deadline } from "../api";
import { CalendarPage } from "./calendar-page";

const TZ = "Africa/Douala";

function eventFixture(over: Partial<CalendarEvent> = {}): CalendarEvent {
  return {
    calendar_event_id: "e1",
    title: "Client fitting",
    event_type: "meeting",
    location: "Lekki showroom",
    description: null,
    start_at: "2026-09-15T13:00:00.000Z",
    end_at: "2026-09-15T14:00:00.000Z",
    all_day: false,
    recurrence_rule: null,
    recurrence_series_id: null,
    reminder_minutes: null,
    remind_at: null,
    created_by: "someone-else",
    created_by_name: "Creator",
    entity_type: null,
    entity_id: null,
    scope_id: null,
    link_url: null,
    entity_label: null,
    has_link: false,
    participant_count: 0,
    created_at: "2026-09-10T08:00:00.000Z",
    updated_at: "2026-09-10T08:00:00.000Z",
    ...over,
  };
}

/** The events read answers `events`, or fails when `events` is an Error. */
function answer(events: CalendarEvent[] | Error, deadlines: Deadline[] = []) {
  tenant.mockImplementation((url: string, opts?: { method?: string }) => {
    if (url.startsWith("/workspace/context")) return Promise.resolve({ timeZone: TZ });
    if (url.startsWith("/workspace/events") && !opts?.method) {
      return events instanceof Error ? Promise.reject(events) : Promise.resolve(events);
    }
    if (url.startsWith("/workspace/deadlines")) {
      return Promise.resolve({ items: deadlines, audience: "mine", audiences: ["mine"] });
    }
    return Promise.resolve({});
  });
}

function view(path = "/workspace/calendar?date=2026-09-15") {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <ToastProvider>
        <MemoryRouter initialEntries={[path]}>
          <CalendarPage />
        </MemoryRouter>
      </ToastProvider>
    </QueryClientProvider>,
  );
}

/** The agenda panel under the month grid, by its title. */
async function agenda() {
  const heading = await screen.findByRole(
    "heading",
    { name: "September Agenda", level: 2 },
    { timeout: 4000 },
  );
  // Panel: Card > header row > title block > heading. The card is the panel.
  return heading.parentElement!.parentElement!.parentElement as HTMLElement;
}

beforeEach(() => {
  tenant.mockReset();
  answer([eventFixture()]);
});

describe("Calendar: the header is My Workspace's (audit item 1)", () => {
  it("carries the hub crumb back to My Workspace and the section tabs", async () => {
    view();
    expect(await screen.findByRole("link", { name: "My Workspace" })).toHaveAttribute(
      "href",
      "/workspace",
    );
    expect(screen.getByTestId("hub-tabs")).toBeTruthy();
    // The tabs sit under the page's own title, not somewhere further down.
    const title = screen.getByRole("heading", { name: "Calendar", level: 1 });
    expect(
      title.compareDocumentPosition(screen.getByTestId("hub-tabs")) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });
});

describe("Calendar: the empty agenda says which empty it is (audit item 36)", () => {
  it("a failed read says it failed, offers Retry, and never claims an empty month", async () => {
    answer(new ApiError("INTERNAL", "The server could not answer.", 500));
    view();
    await screen.findByText(
      "Your events could not be loaded, so this list may be missing some.",
      undefined,
      { timeout: 4000 },
    );
    expect(screen.queryByText("Nothing booked this month")).toBeNull();
    expect(screen.queryByText("No events match the filter")).toBeNull();
    const panel = await agenda();
    expect(
      within(panel).getByText("Your events could not be loaded, so this list may be missing some."),
    ).toBeTruthy();
    fireEvent.click(within(panel).getByRole("button", { name: "Retry" }));
    await waitFor(() =>
      expect(
        tenant.mock.calls.filter(([url]) => String(url).startsWith("/workspace/events")).length,
      ).toBeGreaterThan(1),
    );
  });

  it("a filter that matches nothing says so, and Clear Filter brings the month back", async () => {
    view();
    // The grid's chip and the agenda's row both name it.
    await screen.findAllByRole("button", { name: /Client fitting/ }, { timeout: 4000 });
    fireEvent.change(screen.getByLabelText("Filter by title, notes, file or client"), {
      target: { value: "nothing-like-this" },
    });
    await screen.findByText("No events match the filter", undefined, { timeout: 4000 });
    expect(screen.queryAllByRole("button", { name: /Client fitting/ })).toHaveLength(0);
    expect(screen.queryByText("Nothing booked this month")).toBeNull();
    expect(
      screen.queryByText("Your events could not be loaded, so this list may be missing some."),
    ).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Clear Filter" }));
    await screen.findAllByRole("button", { name: /Client fitting/ }, { timeout: 4000 });
    expect(screen.queryByText("No events match the filter")).toBeNull();
  });

  it("a month with nothing in it says Nothing booked this month, filter or not", async () => {
    // The only event is in the grid's spill-over week from October: the window
    // has an event, the month has none, and the filter is not the reason.
    answer([
      eventFixture({
        start_at: "2026-10-02T09:00:00.000Z",
        end_at: "2026-10-02T10:00:00.000Z",
      }),
    ]);
    view();
    await screen.findByText("Nothing booked this month", undefined, { timeout: 4000 });
    expect(screen.queryByText("No events match the filter")).toBeNull();
    fireEvent.change(screen.getByLabelText("Filter by title, notes, file or client"), {
      target: { value: "nothing-like-this" },
    });
    await screen.findByText(/0 events, 0 deadlines match/, undefined, { timeout: 4000 });
    expect(screen.getByText("Nothing booked this month")).toBeTruthy();
    expect(screen.queryByText("No events match the filter")).toBeNull();
  });

  it("an empty month with no read error and no filter is the genuine empty", async () => {
    answer([]);
    view();
    await screen.findByText("Nothing booked this month", undefined, { timeout: 4000 });
    expect(screen.queryByRole("button", { name: "Clear Filter" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
  });
});

describe("Calendar: the week view is day-first and starts on Monday (items 39, 40)", () => {
  it("names each day day-first, Monday to Sunday", async () => {
    view("/workspace/calendar?view=week&date=2026-09-17");
    const first = await screen.findByRole(
      "button",
      { name: /^Open the agenda for Monday,? 14 September 2026$/ },
      { timeout: 4000 },
    );
    const days = screen.getAllByRole("button", { name: /^Open the agenda for / });
    expect(days).toHaveLength(7);
    expect(days[0]).toBe(first);
    expect(days[6].getAttribute("aria-label")).toMatch(
      /^Open the agenda for Sunday,? 20 September 2026$/,
    );
    // Never the runtime's month-first "Mon Sep 14 2026" or "September 14".
    for (const d of days) {
      expect(d.getAttribute("aria-label")).not.toMatch(
        /(January|February|March|April|May|June|July|August|September|October|November|December) \d{1,2}(?!\d)/,
      );
      expect(d.getAttribute("aria-label")).not.toMatch(/\b[A-Z][a-z]{2} [A-Z][a-z]{2} \d/);
    }
    // The visible label runs Monday to Sunday too.
    expect(screen.getByRole("heading", { name: "14 Sep to 20 Sep 2026", level: 2 })).toBeTruthy();
  });

  it("snaps a Sunday to the week it ends, not the one it would start", async () => {
    view("/workspace/calendar?view=week&date=2026-09-20");
    const days = await screen.findAllByRole(
      "button",
      { name: /^Open the agenda for / },
      { timeout: 4000 },
    );
    expect(days[0].getAttribute("aria-label")).toMatch(/Monday,? 14 September 2026$/);
    expect(days[6].getAttribute("aria-label")).toMatch(/Sunday,? 20 September 2026$/);
  });

  it("heads the month grid Mon to Sun, and a phone reads M T W T F S S", async () => {
    const { container } = view();
    await screen.findByRole("button", { name: /15 September 2026/ }, { timeout: 4000 });
    // The column heads are the grid's first row (aria-hidden: each cell's
    // button already names its weekday).
    const heads = Array.from(
      container.querySelectorAll<HTMLElement>(".grid.grid-cols-7.border-b > div"),
    );
    expect(heads.map((h) => h.querySelector(".hidden.sm\\:inline")?.textContent)).toEqual([
      "Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun",
    ]);
    expect(heads.map((h) => h.querySelector(".sm\\:hidden")?.textContent)).toEqual([
      "M", "T", "W", "T", "F", "S", "S",
    ]);
  });
});

describe("Calendar: the week view says when each thing is (QA-5)", () => {
  const due = (over: Partial<Deadline>): Deadline => ({
    kind: "task",
    task_id: "t-1",
    subtask_id: null,
    title: "Lodge the manifest",
    task_title: null,
    at: "2026-09-17T13:30:00.000Z",
    status: "TO_DO",
    priority: "NORMAL",
    is_done: false,
    is_overdue: false,
    ...over,
  });

  /** Thursday 17 September 2026's row of the week. */
  async function thursday() {
    const day = await screen.findByRole(
      "button",
      { name: /^Open the agenda for Thursday,? 17 September 2026$/ },
      { timeout: 4000 },
    );
    return day.parentElement as HTMLElement;
  }

  it("prints each event's span on the tenant's clock, in start order", async () => {
    // Served out of order, as the read may: the row sorts them by start.
    answer([
      eventFixture({
        calendar_event_id: "e-late",
        title: "Board review",
        location: null,
        start_at: "2026-09-17T15:00:00.000Z",
        end_at: "2026-09-17T17:00:00.000Z",
      }),
      eventFixture({
        calendar_event_id: "e-early",
        title: "Morning call",
        location: null,
        start_at: "2026-09-17T07:00:00.000Z",
        end_at: "2026-09-17T08:00:00.000Z",
      }),
      eventFixture({
        calendar_event_id: "e-allday",
        title: "Port holiday",
        location: null,
        all_day: true,
        start_at: "2026-09-16T23:00:00.000Z",
        end_at: "2026-09-17T22:59:00.000Z",
      }),
    ]);
    view("/workspace/calendar?view=week&date=2026-09-17");
    const row = await thursday();
    await within(row).findByRole("button", { name: /Board review/ }, { timeout: 4000 });
    // Douala is UTC+1: 15:00Z is 16:00 on the tenant's clock, never the laptop's.
    expect(within(row).getByRole("button", { name: /Board review/ })).toHaveTextContent(
      "16:00 to 18:00",
    );
    expect(within(row).getByRole("button", { name: /Morning call/ })).toHaveTextContent(
      "08:00 to 09:00",
    );
    expect(within(row).getByRole("button", { name: /Port holiday/ })).toHaveTextContent("All day");
    expect(within(row).getByRole("button", { name: /Port holiday/ })).not.toHaveTextContent(
      "00:00",
    );
    const order = within(row)
      .getAllByRole("button", { name: /Board review|Morning call|Port holiday/ })
      .map((b) => b.textContent);
    expect(order.map((t) => t?.match(/Board review|Morning call|Port holiday/)?.[0])).toEqual([
      "Port holiday",
      "Morning call",
      "Board review",
    ]);
    // The day-first aria-label of the day itself is untouched (item 39).
    expect(
      screen.getAllByRole("button", { name: /^Open the agenda for / }),
    ).toHaveLength(7);
  });

  it("gives a deadline its time when one was chosen, and none for the day's default", async () => {
    answer(
      [],
      [
        due({ task_id: "t-chosen", title: "Lodge the manifest", at: "2026-09-17T13:30:00.000Z" }),
        // A date-only due lands at 17:00 on the tenant's clock: no time to say.
        due({ task_id: "t-default", title: "Pay the duty", at: "2026-09-17T16:00:00.000Z" }),
      ],
    );
    view("/workspace/calendar?view=week&date=2026-09-17");
    const row = await thursday();
    const chosen = await within(row).findByRole(
      "button",
      { name: /Lodge the manifest/ },
      { timeout: 4000 },
    );
    expect(chosen).toHaveTextContent("14:30");
    const fallback = within(row).getByRole("button", { name: /Pay the duty/ });
    expect(fallback).not.toHaveTextContent(/\d{2}:\d{2}/);
  });
});

describe("Calendar: the month agenda prints an all-day event as All day", () => {
  it("names the day and says All day, never 00:00", async () => {
    answer([
      eventFixture({
        title: "Customs holiday",
        all_day: true,
        start_at: "2026-09-14T23:00:00.000Z", // 00:00 Douala on the 15th
        end_at: "2026-09-15T22:59:00.000Z", // 23:59
      }),
      eventFixture({ calendar_event_id: "e2", title: "Client fitting" }),
    ]);
    view();
    const panel = await agenda();
    const allDay = await within(panel).findByRole("button", { name: /Customs holiday/ }, { timeout: 4000 });
    expect(allDay).toHaveTextContent(/^15 Sept? 2026, All day/);
    expect(allDay).not.toHaveTextContent("00:00");
    // A timed event keeps its hour on the tenant clock.
    expect(within(panel).getByRole("button", { name: /Client fitting/ })).toHaveTextContent(
      /^15 Sept? 2026, 14:00/,
    );
  });
});
