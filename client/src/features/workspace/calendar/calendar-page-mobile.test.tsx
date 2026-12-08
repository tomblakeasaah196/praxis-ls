/**
 * Calendar — the day tap.
 *
 * Before PR 3, a tap on a busy cell opened the write form for a NEW event on
 * that day: on a phone (dots, no chips) that made opening an existing meeting
 * impossible without risking creating over it, and on the desktop the same
 * design was the keyboard trap — a role="button" cell swallowing the chip
 * buttons inside it. Both are the "accidental creation" failure the acceptance
 * criterion names, and this file is the pin:
 *
 *   1. a day tap opens the day's AGENDA, never the create dialog — even when
 *      the day is empty (creation stays one named step away, no exceptions);
 *   2. the grid's day affordance is a single button with the day's census in
 *      its label, not a nested interaction;
 *   3. the filter narrows the visible set client-side, without a request;
 *   4. the grid is axe-clean with events and deadlines in its cells.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ToastProvider } from "@/components/ui/toast";
import { axe } from "jest-axe";

const tenant = vi.fn();
vi.mock("@/lib/api-client", async () => {
  const actual = await vi.importActual<typeof import("@/lib/api-client")>("@/lib/api-client");
  return {
    ...actual,
    tenant: (...a: unknown[]) => tenant(...a),
  };
});

// Identity is not what these tests pin — the participants section reads it to
// decide which controls the organiser sees, and the dialog mounts the section
// the moment an event opens. A real AuthProvider would pull in the login
// bootstrap; the hook is the honest seam.
vi.mock("@/app/auth/auth-context", async () => {
  const actual = await vi.importActual<typeof import("@/app/auth/auth-context")>(
    "@/app/auth/auth-context",
  );
  return {
    ...actual,
    useAuth: () => ({
      user: { user_id: "viewer-1", full_name: "Viewer One" },
      status: "authed",
    }),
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
    start_at: "2026-09-15T13:00:00.000Z", // 14:00 Douala, Tuesday the 15th
    end_at: "2026-09-15T14:00:00.000Z",
    all_day: false,
    recurrence_rule: null,
    recurrence_series_id: null,
    reminder_minutes: 60,
    remind_at: "2026-09-15T12:00:00.000Z",
    created_by: "someone-else", // so the dialog stays read-only-safe if opened
    created_by_name: "Creator",
    entity_type: null,
    entity_id: null,
    scope_id: null,
    link_url: null,
    entity_label: null,
    has_link: false,
    participant_count: 2,
    created_at: "2026-09-10T08:00:00.000Z",
    updated_at: "2026-09-10T08:00:00.000Z",
    ...over,
  };
}

function deadlineFixture(over: Partial<Deadline> = {}): Deadline {
  return {
    kind: "task",
    task_id: "t1",
    subtask_id: null,
    title: "File the TVA return",
    task_title: null,
    at: "2026-09-15T17:00:00.000Z",
    status: "TO_DO",
    priority: "HIGH",
    is_done: false,
    is_overdue: false,
    ...over,
  };
}

/**
 * The workspace's own contract: `/workspace/context` answers the tenant
 * clock, the two reads answer the window. Any other URL is a failure loud
 * enough to read in the output.
 */
function answerWorkspace() {
  tenant.mockImplementation((url: string, opts?: { method?: string }) => {
    if (url.startsWith("/workspace/context")) return Promise.resolve({ timeZone: TZ });
    // The detail read the dialog opens an event from (audit item 31).
    if (/^\/workspace\/events\/[^/?]+$/.test(url) && !opts?.method) {
      return Promise.resolve(detailFixture());
    }
    if (url.startsWith("/workspace/events") && !opts?.method) {
      return Promise.resolve([eventFixture()]);
    }
    if (url.startsWith("/workspace/deadlines")) {
      return Promise.resolve({ items: [deadlineFixture()], audience: "mine", audiences: ["mine"] });
    }
    return Promise.resolve({});
  });
}

/** What GET /workspace/events/:id answers: the row plus guests, reminders
 *  and what this reader may do. Here the viewer is an invitee. */
function detailFixture(over: Partial<CalendarEvent> = {}): CalendarEvent {
  return eventFixture({
    participants: [
      {
        calendar_participant_id: "p-org", calendar_event_id: "e1", user_id: "someone-else",
        user_name: "Creator", email: null, external_name: null, response_status: "ACCEPTED",
        responded_at: null, is_organiser: true,
      },
      {
        calendar_participant_id: "p-me", calendar_event_id: "e1", user_id: "viewer-1",
        user_name: "Viewer One", email: null, external_name: null, response_status: "INVITED",
        responded_at: null, is_organiser: false,
      },
    ],
    reminders: [],
    can_manage: false,
    can_delete: false,
    ...over,
  });
}

function view() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <ToastProvider>
        <MemoryRouter initialEntries={["/workspace/calendar?date=2026-09-15"]}>
          <CalendarPage />
        </MemoryRouter>
      </ToastProvider>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  tenant.mockReset();
  answerWorkspace();
});

describe("Calendar — the day tap is an agenda, never an accident", () => {
  it("opens the day's agenda for a busy cell", async () => {
    view();
    // The grid cell for the 15th — the day-number button with the census.
    const day = await screen.findByRole(
      "button",
      { name: /15 September 2026: 1 event, 1 deadline/ },
      { timeout: 4000 },
    );
    fireEvent.click(day);
    // The agenda opened: its title IS the day, and the row names the meeting.
    await screen.findByRole("button", { name: "New Event on This Day" }, { timeout: 4000 });
    // What must NOT have happened: the write form.
    expect(screen.queryByRole("button", { name: "Add Event" })).toBeNull();
  });

  it("opens the agenda even for an empty day — creation stays exactly one step away", async () => {
    view();
    const day = await screen.findByRole(
      "button",
      { name: /16 September 2026: 0 events/ },
      { timeout: 4000 },
    );
    fireEvent.click(day);
    await screen.findByText("Nothing on this day yet", undefined, { timeout: 4000 });
    expect(screen.queryByRole("button", { name: "Add Event" })).toBeNull();
    // …and the one named step is right there.
    expect(screen.getByRole("button", { name: "New Event on This Day" })).toBeTruthy();
  });

  it("opens the event itself from the agenda, not a second new-event dialog", async () => {
    view();
    const day = await screen.findByRole(
      "button",
      { name: /15 September 2026: 1 event, 1 deadline/ },
      { timeout: 4000 },
    );
    fireEvent.click(day);
    const row = await screen.findByRole("button", { name: /Client fitting/ }, { timeout: 4000 });
    fireEvent.click(row);
    // The event dialog for THAT row, read from its detail: this viewer is an
    // invitee, so they read it and answer, and are not handed a form.
    await screen.findByRole("button", { name: "Accept" }, { timeout: 4000 });
    expect(within(screen.getByRole("dialog")).getByText("Client fitting")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Save Changes" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Delete" })).toBeNull();
    expect(tenant.mock.calls.some(([url]) => url === "/workspace/events/e1")).toBe(true);
  });

  it("opens a deep-linked event with its guests, wherever the grid is", async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <ToastProvider>
          <MemoryRouter initialEntries={["/workspace/calendar?date=2026-01-10&event=e1"]}>
            <CalendarPage />
          </MemoryRouter>
        </ToastProvider>
      </QueryClientProvider>,
    );
    await screen.findByRole("button", { name: "Decline" }, { timeout: 4000 });
    expect(screen.getByRole("button", { name: "Maybe" })).toBeTruthy();
    expect(screen.getByText("Viewer One")).toBeTruthy();
  });

  it("starts the week on Monday (D3)", async () => {
    view();
    // September 2026 starts on a Tuesday, so the grid opens on Monday the 31st
    // of August, and the 14th is the first cell of its row.
    const first = await screen.findByRole("button", { name: /^Open Monday,? 31 August 2026/ }, { timeout: 4000 });
    const cells = screen.getAllByRole("button", { name: /^Open \w+day,? \d+ \w+ 2026:/ });
    expect(cells[0]).toBe(first);
    expect(cells[7].getAttribute("aria-label")).toMatch(/^Open Monday,? 7 September 2026/);
  });

  it("filters the visible set in the client, with no request", async () => {
    tenant.mockClear();
    view();
    await screen.findByRole("button", { name: /15 September 2026: 1 event, 1 deadline/ }, { timeout: 4000 });
    const baseLine = tenant.mock.calls.length;
    fireEvent.change(screen.getByLabelText("Filter by title, notes, file or client"), {
      target: { value: "TVA" },
    });
    await waitFor(() => {
      expect(screen.getByText(/1 event, 1 deadline match|0 events, 1 deadline match/)).toBeTruthy();
    });
    expect(tenant.mock.calls.length).toBe(baseLine);
  });

  it("finds a deadline by the file's client, the notes or a stage — not only its title", async () => {
    tenant.mockImplementation((url: string, opts?: { method?: string }) => {
      if (url.startsWith("/workspace/context")) return Promise.resolve({ timeZone: TZ });
      if (url.startsWith("/workspace/events") && !opts?.method) {
        return Promise.resolve([eventFixture({ description: "Bring the signed BL" })]);
      }
      if (url.startsWith("/workspace/deadlines")) {
        return Promise.resolve({
          items: [
            deadlineFixture({
              description: "Call the carrier before the scanner slot",
              dossier_ref: "SL3213P44RG55ZSM",
              dossier_client_name: "Brasseries du Cameroun",
              milestone_labels: ["Pré-alerte et ordre de travail", "Déclaration en douane déposée"],
            }),
          ],
          audience: "mine",
          audiences: ["mine"],
        });
      }
      return Promise.resolve({});
    });
    view();
    await screen.findByRole("button", { name: /15 September 2026: 1 event, 1 deadline/ }, { timeout: 4000 });
    const box = screen.getByLabelText("Filter by title, notes, file or client");
    const expectMatch = async (needle: string, text: RegExp) => {
      fireEvent.change(box, { target: { value: needle } });
      await waitFor(() => expect(screen.getByText(text)).toBeTruthy());
    };
    // The client's name, the file reference, the notes and a stage each find
    // the deadline; the event's notes find the event.
    await expectMatch("brasseries", /0 events, 1 deadline match/);
    await expectMatch("SL3213", /0 events, 1 deadline match/);
    await expectMatch("scanner", /0 events, 1 deadline match/);
    await expectMatch("douane", /0 events, 1 deadline match/);
    await expectMatch("signed bl", /1 event, 0 deadlines match/);
    await expectMatch("nothing-like-this", /0 events, 0 deadlines match/);
  });

  it("on a phone the whole cell is the day's tap target, with nothing else in it to hit (item 41)", async () => {
    view();
    const day = await screen.findByRole(
      "button",
      { name: /15 September 2026: 1 event, 1 deadline/ },
      { timeout: 4000 },
    );
    const cell = day.parentElement as HTMLElement;
    // jsdom draws no pseudo-elements, so this pins the contract the browser
    // honours: below `sm` the button's ::after is stretched over the cell
    // (absolute, inset 0) and the cell is its containing block. The button
    // itself must NOT be positioned, or the ::after would shrink to the
    // 28px day number again.
    const cls = day.className.split(/\s+/);
    expect(cls).toEqual(
      expect.arrayContaining(["after:absolute", "after:inset-0", "after:content-['']", "sm:after:hidden"]),
    );
    expect(cls).not.toContain("relative");
    expect(cell.className.split(/\s+/)).toContain("relative");
    // The cell stays one control on a phone: every chip button inside it sits
    // in a row hidden below `sm`, and only the dots (not controls) show.
    const others = within(cell)
      .getAllByRole("button")
      .filter((b) => b !== day);
    expect(others.length).toBeGreaterThan(0);
    for (const b of others) {
      expect(b.closest("li")?.className.split(/\s+/)).toEqual(
        expect.arrayContaining(["hidden", "sm:block"]),
      );
    }
    // A tap on the cell (what the stretched ::after receives) opens the day.
    fireEvent.click(day);
    await screen.findByRole("button", { name: "New Event on This Day" }, { timeout: 4000 });
  });

  it("keeps the toolbar inside a phone's width (item 41)", async () => {
    view();
    const prev = await screen.findByRole("button", { name: "Previous month" }, { timeout: 4000 });
    // The navigation row takes the full width below `sm`, and its label is
    // the part that gives way (shrinks and truncates) rather than the row.
    const nav = prev.parentElement as HTMLElement;
    expect(nav.className.split(/\s+/)).toEqual(
      expect.arrayContaining(["w-full", "min-w-0", "sm:w-auto"]),
    );
    const label = within(nav).getByRole("heading", { level: 2 });
    expect(label.className.split(/\s+/)).toEqual(
      expect.arrayContaining(["min-w-0", "flex-1", "truncate", "sm:min-w-[11rem]"]),
    );
    // The 11rem floor applies only from `sm` up: a bare min-w-[11rem] is
    // what pushed the row past 390px.
    expect(label.className.split(/\s+/)).not.toContain("min-w-[11rem]");
    // The toolbar wraps, and so does the filter group, so the match count
    // drops under the box instead of out of the screen.
    const toolbar = nav.parentElement as HTMLElement;
    expect(toolbar.className.split(/\s+/)).toContain("flex-wrap");
    const box = screen.getByLabelText("Filter by title, notes, file or client");
    const filterGroup = Array.from(toolbar.children).find((c) => c.contains(box)) as HTMLElement;
    expect(filterGroup.className.split(/\s+/)).toEqual(
      expect.arrayContaining(["flex-wrap", "min-w-0"]),
    );
    fireEvent.change(box, { target: { value: "TVA" } });
    const count = await screen.findByText(/deadlines? match/, undefined, { timeout: 4000 });
    expect(filterGroup.contains(count)).toBe(true);
  });

  it("is axe-clean with a busy month on screen", async () => {
    const { container } = view();
    await screen.findByRole("button", { name: /15 September 2026: 1 event, 1 deadline/ }, { timeout: 4000 });
    expect(await axe(container)).toHaveNoViolations();
  });
});
