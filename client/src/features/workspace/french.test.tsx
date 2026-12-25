/**
 * My Workspace in French (WSP-02).
 *
 * Each screen is drawn in English and in French, and a text that reads the same
 * in both is a phrase left in English (`@/test/two-languages`). Everything a
 * person typed below carries a digit, so it is known for what it is.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { screen } from "@testing-library/react";

vi.mock("@/lib/api-client", async () => {
  const { apiClientMock } = await import("@/test/screen-harness");
  return apiClientMock();
});
vi.mock("@/app/auth/auth-context", async () => {
  const { authContextMock } = await import("@/test/screen-harness");
  return authContextMock();
});
vi.mock("@/lib/route-access", async () => {
  const actual = await vi.importActual<typeof import("@/lib/route-access")>("@/lib/route-access");
  return { ...actual, useCan: () => () => true };
});

import { leftInEnglish, leftInFrench, type TwoLanguageScreen } from "@/test/two-languages";
import i18n from "@/lib/i18n";
import type { CalendarEvent, Deadline, TaskBoard as Board } from "./api";
import { CalendarPage } from "./calendar/calendar-page";
import { dayMonth, dayVoice, eventCount } from "./calendar/dates";
import { DayAgenda } from "./calendar/day-agenda";
import { EventDialog } from "./calendar/event-dialog";
import { EVENT_TYPE_OPTIONS, humanizeType, recordType } from "./labels";
import { tenantDateFmt, tenantDateTimeFmt } from "./time";
import { TaskBoard } from "./tasks/task-board";
import { TaskDialog } from "./tasks/task-dialog";
import { TaskSettingsDialog } from "./tasks/task-settings";
import { TaskPanel } from "./tasks/task-panel";
import { TodayPage } from "./today";

const DAY = 86_400_000;
const at = (days: number) => new Date(Date.now() + days * DAY).toISOString();

const TASK = {
  task_id: "t-1", title: "T1", description: "N1", status: "IN_PROGRESS", priority: "URGENT",
  assigned_to: "u-2", assigned_to_name: "P2", created_by: "u-2", created_by_name: "P2",
  due_at: at(-2), completed_at: null, is_personal: false, scope_id: null, reminder_minutes: 15, remind_at: at(-3),
  entity_type: "costing_request", entity_id: "c-1", entity_label: "costing_request", link_url: "/costing-requests", has_link: true,
  dossier_id: null, dossier_ref: null, dossier_client_name: null, milestone_instance_id: null, milestone_label: null,
  subtask_count: 2, subtask_done_count: 1, created_at: at(-9), updated_at: at(-9), watchers: [{ user_id: "u-3", full_name: "P3" }],
  subtasks: [
    { task_subtask_id: "s-1", task_id: "t-1", title: "S1", is_done: true, display_order: 1, due_at: null },
    { task_subtask_id: "s-2", task_id: "t-1", title: "S2", is_done: false, display_order: 2, due_at: at(1) },
  ],
  parent_task_id: "t-9", parent: { task_id: null, title: "A task you cannot view", status: null, link_url: null },
  children: [], hidden_child_count: 1, child_count: 1, child_done_count: 0,
  rollup: { children_total: 1, children_done: 0, children_cancelled: 0, children_overdue: 1, subtasks_total: 2, subtasks_done: 1 },
  dependencies: [
    {
      task_dependency_id: "d-1", task_id: "t-1", is_visible: true, is_resolved: false, is_cancelled: true, is_overridden: false,
      overridden_at: null, override_reason: null, overridden_by_name: null, created_at: at(-4), depends_on_task_id: "t-5",
      depends_on_title: "T5", depends_on_status: "CANCELLED", depends_on_due_at: at(1), depends_on_assigned_to_name: "P2", link_url: null,
    },
    {
      task_dependency_id: "d-2", task_id: "t-1", is_visible: false, is_resolved: false, is_cancelled: false, is_overridden: true,
      overridden_at: at(-1), override_reason: "R1", overridden_by_name: "P2", created_at: at(-4), depends_on_task_id: null,
      depends_on_title: "A task you cannot view", depends_on_status: null, depends_on_due_at: null, depends_on_assigned_to_name: null, link_url: null,
    },
  ],
  blocking_count: 1, is_blocked: true, blocked_since: at(-4), blockage: null, blockages: [],
};

const BOARD = {
  TO_DO: [{ ...TASK, task_id: "t-2", title: "T2", status: "TO_DO" }], IN_PROGRESS: [TASK], IN_REVIEW: [], DONE: [],
} as unknown as Board;

const EVENT = {
  calendar_event_id: "e-1", title: "E1", event_type: "meeting", location: "L1", description: "N1",
  start_at: "2026-12-22T09:00:00.000Z", end_at: "2026-12-22T10:00:00.000Z", all_day: false,
  recurrence_rule: "FREQ=WEEKLY;BYDAY=TU", recurrence_series_id: "r-1", reminder_minutes: null, remind_at: null, reminders: [],
  created_by: "u-2", created_by_name: "P2", entity_type: null, entity_id: null, scope_id: null, link_url: null, entity_label: null,
  has_link: false, participant_count: 3, can_manage: true, can_delete: true,
  participants: [
    { calendar_participant_id: "p-1", calendar_event_id: "e-1", user_id: "u-2", user_name: "P2", email: null, external_name: null, response_status: "ACCEPTED", responded_at: null, is_organiser: true },
    { calendar_participant_id: "p-2", calendar_event_id: "e-1", user_id: "u-3", user_name: "P3", email: null, external_name: null, response_status: "TENTATIVE", responded_at: null, is_organiser: false },
    { calendar_participant_id: "p-3", calendar_event_id: "e-1", user_id: null, user_name: null, email: null, external_name: "P4", response_status: "INVITED", responded_at: null, is_organiser: false },
  ],
} as unknown as CalendarEvent;
const EVENTS = [
  EVENT,
  { ...EVENT, calendar_event_id: "e-2", title: "E2", event_type: "delivery", all_day: true },
  // Over three days: the first says when it starts, the last when it ends.
  { ...EVENT, calendar_event_id: "e-3", title: "E3", event_type: "visit", end_at: "2026-12-24T10:00:00.000Z" },
  { ...EVENT, calendar_event_id: "e-4", title: "E4" },
  { ...EVENT, calendar_event_id: "e-5", title: "E5" },
];
const DEADLINES = ["T1", "T2", "T3", "T4"].map((title, i) => ({
  kind: "task", task_id: `t-${i}`, subtask_id: null, title, task_title: null, at: "2026-12-22T15:00:00.000Z",
  status: "TO_DO", priority: "HIGH", is_done: false, is_overdue: i === 0,
})) as Deadline[];
const CALENDAR = {
  "/workspace/context": { timeZone: "Africa/Douala" },
  "/workspace/events": EVENTS,
  "/workspace/events/e-1": EVENT,
  "/workspace/deadlines": { items: DEADLINES, audience: "mine", audiences: ["mine"] },
};
const CLOCK = { "/workspace/context": { timeZone: "Africa/Douala" } };

// The tasks Praxis gives out: to the team, to nobody yet, to somebody who left, and one switched off.
const auto = (over = {}) => ({ on: true, receivers: "TEAM", people: [], priority: "HIGH", ...over });
const KINDS = {
  LEAD_NEW: auto(), ENQUIRY: auto({ receivers: "PEOPLE" }), QUOTATION_ACCEPTED: auto({ priority: "URGENT" }),
  PAYMENT_PROOF: auto({ receivers: "PEOPLE", people: [{ user_id: "u-3", name: "P3", active: false }], priority: "LOW" }),
  CLIENT_DOCUMENT: auto({ on: false, priority: "NORMAL" }),
};
const TEAM = ["u-test", "u-2", "u-3", "u-4", "u-5", "u-6", "u-7", "u-8"].map((user_id, i) => ({ user_id, name: i ? `P${i + 1}` : null }));

const SCREENS: Record<string, TwoLanguageScreen> = {
  "the board": {
    ui: <TaskBoard board={BOARD} loading={false} selectedId={null} onOpen={() => {}} onCreate={() => {}} />,
    ready: () => screen.findByText("T1"),
  },
  "a task": {
    ui: <TaskPanel taskId="t-1" onClose={() => {}} />,
    routes: { "/workspace/tasks/t-1": TASK },
    ready: () => screen.findByText("S2"),
  },
  "a task asked of a team": {
    ui: <TaskPanel taskId="t-1" onClose={() => {}} />,
    routes: { "/workspace/tasks/t-1": { ...TASK, auto_kind: "LEAD_NEW", created_by: null, created_by_name: null, assigned_to: null, assigned_to_name: null, asked: TEAM } },
    ready: () => screen.findByText(/Nobody has this task yet|Personne n'a encore cette tâche/),
  },
  "the new task window": {
    ui: <TaskDialog open onClose={() => {}} />,
    ready: () => screen.findByRole("dialog"),
  },
  "a task with notes": {
    ui: <TaskPanel taskId="t-1" onClose={() => {}} />,
    routes: { "/workspace/tasks/t-1": { ...TASK, notes: [{ task_note_id: "n-1", body: "N1", auto: false, created_at: at(-2), created_by_name: "P2" }, { task_note_id: "n-2", body: "N2", auto: true, created_at: at(-1), created_by_name: null }] } },
    ready: () => screen.findByText("N2"),
  },
  "task settings, nobody chosen": {
    ui: <TaskSettingsDialog open onClose={() => {}} />,
    routes: { "/workspace/task-settings": { senders: [], default_senders: [{ user_id: "u-2", name: "P2", active: true }], kinds: KINDS } },
    ready: () => screen.findByText(/P2/),
  },
  "task settings, nobody to fall back on": {
    ui: <TaskSettingsDialog open onClose={() => {}} />,
    routes: { "/workspace/task-settings": { senders: [], default_senders: [], kinds: KINDS } },
    ready: () => screen.findByText(/Nobody here has|Personne n'a le rôle/),
  },
  "task settings, somebody who left": {
    ui: <TaskSettingsDialog open onClose={() => {}} />,
    routes: { "/workspace/task-settings": { senders: [{ user_id: "u-2", name: "P2", active: false }], default_senders: [], kinds: KINDS } },
    ready: () => screen.findAllByText(/P2/),
  },
  "the calendar's month": {
    ui: <CalendarPage />,
    path: "/workspace/calendar?date=2026-12-22",
    routes: CALENDAR,
    ready: () => screen.findAllByText("E1"),
  },
  "a month with nothing in it": {
    ui: <CalendarPage />,
    path: "/workspace/calendar?date=2026-12-22",
    routes: { ...CALENDAR, "/workspace/events": [], "/workspace/deadlines": { items: [], audience: "mine", audiences: ["mine"] } },
    ready: () => screen.findByText(/Nothing booked this month|Rien de prévu ce mois-ci/),
  },
  "the calendar's week": {
    ui: <CalendarPage />,
    path: "/workspace/calendar?date=2026-12-22&view=week",
    routes: CALENDAR,
    ready: () => screen.findAllByText("E1"),
  },
  "a day of the calendar": {
    ui: <DayAgenda day="2026-12-22" onClose={() => {}} events={EVENTS} deadlines={DEADLINES} timeZone="Africa/Douala" onOpenEvent={() => {}} onOpenDeadline={() => {}} onNewEvent={() => {}} />,
    ready: () => screen.findByText("E1"),
  },
  "a day with nothing on it": {
    ui: <DayAgenda day="2026-12-22" onClose={() => {}} events={[]} deadlines={[]} timeZone="Africa/Douala" onOpenEvent={() => {}} onOpenDeadline={() => {}} onNewEvent={() => {}} />,
    ready: () => screen.findByRole("dialog"),
  },
  "the new event window": {
    ui: <EventDialog open onClose={() => {}} defaultDay="2026-12-22" />,
    routes: CLOCK,
    ready: () => screen.findByRole("combobox", { name: /Type/ }),
  },
  "an event its organiser changes": {
    ui: <EventDialog open onClose={() => {}} eventId="e-1" />,
    routes: CALENDAR,
    ready: () => screen.findByText("P3"),
  },
  "an event a guest reads": {
    ui: <EventDialog open onClose={() => {}} eventId="e-1" />,
    routes: { ...CALENDAR, "/workspace/events/e-1": { ...EVENT, can_manage: false, can_delete: false } },
    ready: () => screen.findByText("P3"),
  },
  today: {
    ui: <TodayPage />,
    routes: {
      "/workspace/context": { timeZone: "Africa/Douala" },
      "/workspace/approvals": [],
      "/workspace/alerts": [],
      "/costing/reconciliations/owed": { count: 1, total_ttc: 850, items: [{ dossier_id: "d1", dossier_ref: "F-9", costing_line_id: "c1", line_label: "L1", claimed_ttc: 850 }] },
      "/workspace/day": {
        audience: "mine", audiences: ["mine"], tasks: 1, events: 0,
        items: [{ kind: "task", at: at(-1), id: "t-1", title: "T1", status: "TO_DO", priority: "HIGH", link_url: null, entity_type: null, entity_id: null, assigned_to_name: "P2", subtask_count: 0, subtask_done_count: 0, is_overdue: true }],
      },
    },
    ready: () => screen.findByText("T1"),
  },
};

/** Words both languages spell the same way. */
const SAME = new Set(["Notes", "Notifications", "Type", "XAF", "Hub"]);

beforeEach(() => {
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: false, media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }));
});
afterEach(async () => {
  vi.unstubAllGlobals();
  await i18n.changeLanguage("en");
});

describe("the screens, in French", () => {
  it.each(Object.keys(SCREENS))("%s", async (name) => {
    const { read, left } = await leftInEnglish(SCREENS[name], SAME);
    expect(read).toBeGreaterThan(5);
    expect(left.join("\n")).toBe("");
  });

  it.each(Object.keys(SCREENS))("%s follows the language button", async (name) => {
    expect((await leftInFrench(SCREENS[name], SAME)).join("\n")).toBe("");
  });
});

describe("the words the screens share", () => {
  it("a kind of entry and a kind of record are named in the reader's language", async () => {
    await i18n.changeLanguage("fr");
    expect(humanizeType("pickup")).toBe("Enlèvement");
    expect(humanizeType("review")).toBe("Revue");
    expect(recordType("costing_request")).toBe("Demande de chiffrage");
    expect(recordType("lead")).toBe("Prospect");
    await i18n.changeLanguage("en");
    expect(humanizeType("pickup")).toBe("Pickup");
    expect(recordType("costing_request")).toBe("Costing Request");
  });

  it("no kind of entry is left in English", async () => {
    const en = EVENT_TYPE_OPTIONS.map(humanizeType);
    await i18n.changeLanguage("fr");
    expect(EVENT_TYPE_OPTIONS.map(humanizeType).filter((w, i) => w === en[i])).toEqual([]);
  });

  it("a date is written the French way, and the English one stays as it was", async () => {
    const when = "2026-12-28T16:00:00.000Z";
    const day = new Date(2026, 8, 15);
    expect(dayVoice(day)).toMatch(/^Tuesday,? 15 September 2026$/);
    expect(dayMonth(day)).toBe("15 Sep");
    expect(eventCount(0)).toBe("0 events");
    await i18n.changeLanguage("fr");
    expect(dayVoice(day)).toBe("mardi 15 septembre 2026");
    expect(dayMonth(day)).toBe("15 sept.");
    // The first of a month is counted, and zero is singular.
    expect(dayVoice(new Date(2027, 0, 1))).toBe("vendredi 1er janvier 2027");
    expect(dayVoice(new Date(2027, 0, 11))).toBe("lundi 11 janvier 2027");
    expect(dayMonth(new Date(2027, 0, 1))).toBe("1er janv.");
    expect([0, 1, 2].map(eventCount)).toEqual(["0 événement", "1 événement", "2 événements"]);
    expect(tenantDateFmt(when, "Africa/Douala")).toMatch(/28 déc\. 2026/);
    expect(tenantDateTimeFmt(when, "Africa/Douala")).toMatch(/28 déc\. 2026.*17:00/);
  });
});
