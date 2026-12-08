/**
 * The event dialog, opened on a saved event (My Workspace audit, items 31,
 * 32, 33, 34 and 42).
 *
 *   - it reads the event's DETAIL, so guests and every reminder are present:
 *     an invitee gets Accept / Decline / Maybe, and a Save keeps all three
 *     reminders instead of writing one back over them;
 *   - Save, the form and Delete are offered only to whom the server allows
 *     (`can_manage`, `can_delete` on the detail read, D1);
 *   - a clash with an event the reader cannot see reads "Busy";
 *   - a refused field lands under its field as a sentence, never "end_at: …";
 *   - unticking All day gives back an ordinary hour, not 00:00 to 23:59.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ToastProvider } from "@/components/ui/toast";
import { ApiError } from "@/lib/api-client";

const tenant = vi.fn();
vi.mock("@/lib/api-client", async () => {
  const actual = await vi.importActual<typeof import("@/lib/api-client")>("@/lib/api-client");
  return { ...actual, tenant: (...a: unknown[]) => tenant(...a) };
});

const ME = "viewer-1";
vi.mock("@/app/auth/auth-context", async () => {
  const actual = await vi.importActual<typeof import("@/app/auth/auth-context")>(
    "@/app/auth/auth-context",
  );
  return {
    ...actual,
    useAuth: () => ({ user: { user_id: ME, full_name: "Viewer One" }, status: "authed" }),
  };
});

// The reader's MOD-00A grants, as the shell knows them. Empty: every action held.
const denied = new Set<string>();
vi.mock("@/lib/route-access", async () => {
  const actual = await vi.importActual<typeof import("@/lib/route-access")>("@/lib/route-access");
  return { ...actual, useCan: () => (action: string) => !denied.has(action) };
});

import type { CalendarEvent, Participant, Reminder } from "../api";
import { EventDialog } from "./event-dialog";

const TZ = "Africa/Douala";

function participant(over: Partial<Participant> = {}): Participant {
  return {
    calendar_participant_id: "p1",
    calendar_event_id: "e1",
    user_id: "u-guest",
    user_name: "Amara Guest",
    email: null,
    external_name: null,
    response_status: "INVITED",
    responded_at: null,
    is_organiser: false,
    ...over,
  };
}

function reminder(ordinal: number, minutes: number): Reminder {
  return {
    workspace_reminder_id: `r${ordinal}`,
    owner_type: "calendar_event",
    owner_id: "e1",
    reminder_minutes: minutes,
    remind_at: null,
    reminder_sent_at: null,
    ordinal,
    email: false,
    scope: "this",
    label: null,
  };
}

/** GET /workspace/events/e1, as the organiser reads it. */
function detail(over: Partial<CalendarEvent> = {}): CalendarEvent {
  return {
    calendar_event_id: "e1",
    title: "Client fitting",
    event_type: "meeting",
    location: "Board room",
    description: null,
    start_at: "2026-09-15T13:00:00.000Z", // 14:00 Douala
    end_at: "2026-09-15T14:00:00.000Z",
    all_day: false,
    recurrence_rule: null,
    recurrence_series_id: null,
    reminder_minutes: 60,
    remind_at: "2026-09-15T12:00:00.000Z",
    created_by: ME,
    created_by_name: "Viewer One",
    entity_type: null,
    entity_id: null,
    scope_id: null,
    link_url: null,
    entity_label: null,
    has_link: false,
    participant_count: 2,
    created_at: "2026-09-10T08:00:00.000Z",
    updated_at: "2026-09-10T08:00:00.000Z",
    participants: [
      participant({ calendar_participant_id: "p-org", user_id: ME, user_name: "Viewer One", is_organiser: true, response_status: "ACCEPTED" }),
      participant(),
    ],
    reminders: [reminder(1, 15), reminder(2, 60), reminder(3, 1440)],
    can_manage: true,
    can_delete: true,
    ...over,
  };
}

/** An invitee's reading of the same event. */
const asInvitee = () =>
  detail({
    created_by: "u-boss",
    created_by_name: "The Boss",
    participants: [
      participant({ calendar_participant_id: "p-org", user_id: "u-boss", user_name: "The Boss", is_organiser: true }),
      participant({ calendar_participant_id: "p-me", user_id: ME, user_name: "Viewer One" }),
    ],
    can_manage: false,
    can_delete: false,
  });

function answer(event: CalendarEvent, patch?: (body: unknown) => unknown) {
  tenant.mockImplementation((path: unknown, opts?: { method?: string; body?: unknown }) => {
    const url = typeof path === "string" ? path : "";
    if (url.startsWith("/workspace/context")) return Promise.resolve({ timeZone: TZ });
    if (url === "/workspace/events/e1" && !opts?.method) return Promise.resolve(event);
    if (url === "/workspace/events/e1" && opts?.method === "PATCH") {
      return patch ? Promise.resolve().then(() => patch(opts.body)) : Promise.resolve(event);
    }
    return Promise.resolve({});
  });
}

function view() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const onClose = vi.fn();
  render(
    <QueryClientProvider client={qc}>
      <ToastProvider>
        <EventDialog open onClose={onClose} eventId="e1" />
      </ToastProvider>
    </QueryClientProvider>,
  );
  return { onClose };
}

const patches = () =>
  tenant.mock.calls.filter(([url, init]) => url === "/workspace/events/e1" && init?.method === "PATCH");

beforeEach(() => {
  tenant.mockReset();
  denied.clear();
});

describe("EventDialog: an invitee", () => {
  it("sees Accept, Decline and Maybe on their own row, and no form", async () => {
    answer(asInvitee());
    view();
    await screen.findByRole("button", { name: "Accept" }, { timeout: 4000 });
    expect(screen.getByRole("button", { name: "Decline" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Maybe" })).toBeTruthy();
    // Read, not edit: no title box, no Save, no Delete, no invite controls.
    expect(screen.queryByLabelText(/^Title/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Save Changes" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Delete" })).toBeNull();
    expect(screen.queryByPlaceholderText(/outside the company/)).toBeNull();
    expect(screen.getByText("The Boss", { selector: "dd" })).toBeTruthy();
    // The footer names leaving as Close, not Cancel: there is nothing to cancel.
    expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull();
  });
});

describe("EventDialog: an invitee who holds edit and delete (owner decision, 08/12/2026)", () => {
  // On a workspace with no organigramme scopes every reader is "tenant-wide",
  // so the server's can_manage is what keeps the organiser's event theirs.
  it("still reads the event and answers, with no Edit, Save, Invite or Remove", async () => {
    answer(asInvitee());
    view();
    await screen.findByRole("button", { name: "Accept" }, { timeout: 4000 });
    expect(screen.queryByRole("dialog", { name: "Edit Event" })).toBeNull();
    expect(screen.getByRole("dialog", { name: "Event" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Save Changes" })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Invite/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Remove/ })).toBeNull();
  });
});

describe("EventDialog: the organiser", () => {
  it("keeps all three reminders on Save", async () => {
    answer(detail());
    view();
    const save = await screen.findByRole("button", { name: "Save Changes" }, { timeout: 4000 });
    await waitFor(() => expect(screen.getByDisplayValue("Client fitting")).toBeTruthy());
    fireEvent.click(save);
    await waitFor(() => expect(patches()).toHaveLength(1));
    const body = patches()[0][1].body as { reminders: { reminder_minutes: number }[] };
    expect(body.reminders.map((r) => r.reminder_minutes)).toEqual([15, 60, 1440]);
  });

  it("is offered Delete when the server says they may", async () => {
    answer(detail());
    view();
    expect(await screen.findByRole("button", { name: "Delete" }, { timeout: 4000 })).toBeTruthy();
  });

  it("a manager the server allows (delete AND tenant-wide reach) gets Save and Delete", async () => {
    answer(detail({ created_by: "u-boss", participants: [], can_manage: true, can_delete: true }));
    view();
    await screen.findByRole("button", { name: "Save Changes" }, { timeout: 4000 });
    expect(screen.getByRole("button", { name: "Delete" })).toBeTruthy();
  });

  it("is given no form and no Delete without MOD-00A edit, as the routes refuse", async () => {
    denied.add("edit");
    answer(detail());
    view();
    await screen.findByRole("button", { name: "Close" }, { timeout: 4000 });
    expect(screen.queryByRole("button", { name: "Save Changes" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Delete" })).toBeNull();
    expect(screen.queryByLabelText(/^Title/)).toBeNull();
  });

  it("shows a clash it cannot see as Busy, and the button the copy names", async () => {
    answer(detail(), () => {
      throw new ApiError(
        "CLASH_DETECTED",
        "1 event is already booked at Board room during this time. Choose “Book it anyway” to keep both.",
        409,
        {
          clashes: [
            { calendar_event_id: null, title: null, start_at: "2026-09-15T13:30:00.000Z", end_at: "2026-09-15T14:30:00.000Z", location: "Board room", busy: true },
          ] as unknown as string[],
        },
      );
    });
    view();
    const save = await screen.findByRole("button", { name: "Save Changes" }, { timeout: 4000 });
    await waitFor(() => expect(screen.getByDisplayValue("Client fitting")).toBeTruthy());
    fireEvent.click(save);
    expect(await screen.findByText("Busy")).toBeTruthy();
    expect(screen.getByText(/Book it anyway” to keep both/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Book it anyway" })).toBeTruthy();
  });

  it("puts a refused field under its field, as a sentence", async () => {
    answer(detail(), () => {
      throw new ApiError("INVALID_VALUE", "The event must end after it starts", 422, {
        end_at: ["must be at or after the start"],
      });
    });
    view();
    const save = await screen.findByRole("button", { name: "Save Changes" }, { timeout: 4000 });
    await waitFor(() => expect(screen.getByDisplayValue("Client fitting")).toBeTruthy());
    fireEvent.click(save);
    expect(await screen.findByText("Must be at or after the start.")).toBeTruthy();
    expect(screen.queryByText(/end_at/)).toBeNull();
  });

  it("gives back an ordinary hour when All day is unticked", async () => {
    answer(
      detail({
        all_day: true,
        start_at: "2026-09-14T23:00:00.000Z", // 00:00 Douala on the 15th
        end_at: "2026-09-15T22:59:00.000Z", // 23:59
      }),
    );
    view();
    const save = await screen.findByRole("button", { name: "Save Changes" }, { timeout: 4000 });
    await waitFor(() => expect(screen.getByDisplayValue("Client fitting")).toBeTruthy());
    fireEvent.click(screen.getByRole("checkbox", { name: "All day" }));
    fireEvent.click(save);
    await waitFor(() => expect(patches()).toHaveLength(1));
    const body = patches()[0][1].body as { start_at: string; end_at: string; all_day: boolean };
    expect(body).toMatchObject({ start_at: "2026-09-15T09:00", end_at: "2026-09-15T10:00", all_day: false });
  });
});

describe("EventDialog: deleting names the event (QA-6)", () => {
  it("says which event goes, as a task's delete names the task", async () => {
    answer(detail());
    view();
    fireEvent.click(await screen.findByRole("button", { name: "Delete" }, { timeout: 4000 }));
    const dialog = await screen.findByRole("dialog", { name: "Delete this event?" });
    expect(dialog).toHaveTextContent(
      "“Client fitting” will be removed from the calendar. This cannot be undone from here.",
    );
    expect(within(dialog).getByRole("button", { name: "Delete Event" })).toBeTruthy();
  });

  it("names an occurrence of a series too, and says the rest of the series stays", async () => {
    answer(detail({ recurrence_series_id: "s-1" }));
    view();
    fireEvent.click(await screen.findByRole("button", { name: "Delete" }, { timeout: 4000 }));
    const dialog = await screen.findByRole("dialog", { name: "Delete this event?" });
    expect(dialog).toHaveTextContent(
      "“Client fitting” will be removed from the calendar. Occurrences already spawned stay in the history of their series.",
    );
  });
});
