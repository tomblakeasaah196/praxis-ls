/**
 * My Workspace in French (WSP-02).
 *
 * `i18n-coverage.test.ts` holds that every phrase handed to `tr` HAS its
 * French. This holds what that cannot see: a phrase nobody handed to `tr`. Each
 * screen is drawn in English and in French, and a text that reads the same in
 * both is a phrase left in English. Everything a person typed below carries a
 * digit, so it is known for what it is.
 */
import * as React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, screen } from "@testing-library/react";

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

import { renderScreen } from "@/test/screen-harness";
import i18n from "@/lib/i18n";
import type { TaskBoard as Board } from "./api";
import { EVENT_TYPE_OPTIONS, humanizeType, recordType } from "./labels";
import { tenantDateFmt, tenantDateTimeFmt } from "./time";
import { TaskBoard } from "./tasks/task-board";
import { TaskDialog } from "./tasks/task-dialog";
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

const SCREENS: Record<string, { ui: React.ReactElement; routes?: Record<string, unknown>; ready: () => Promise<unknown> }> = {
  "the board": {
    ui: <TaskBoard board={BOARD} loading={false} selectedId={null} onOpen={() => {}} onCreate={() => {}} />,
    ready: () => screen.findByText("T1"),
  },
  "a task": {
    ui: <TaskPanel taskId="t-1" onClose={() => {}} />,
    routes: { "/workspace/tasks/t-1": TASK },
    ready: () => screen.findByText("S2"),
  },
  "the new task window": {
    ui: <TaskDialog open onClose={() => {}} />,
    ready: () => screen.findByRole("dialog"),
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
const SAME = new Set(["Notes", "Notifications", "XAF", "Hub"]);
const words = (s: string) => (s.replace(/\S*\d\S*/g, " ").match(/\p{L}{2,}/gu) ?? []).filter((w) => !SAME.has(w));

/** What a reader reads or hears: the text, and the names and hints of the controls. */
function said(): string[] {
  const out: string[] = [];
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (walk.nextNode()) {
    const parent = walk.currentNode.parentElement;
    if (!parent?.closest("style,script")) out.push(walk.currentNode.textContent ?? "");
  }
  for (const el of document.body.querySelectorAll("*")) {
    for (const name of ["aria-label", "aria-roledescription", "aria-description", "placeholder", "title", "alt"]) out.push(el.getAttribute(name) ?? "");
  }
  return [...new Set(out.map((s) => s.trim()))].filter((s) => words(s).length > 0);
}

async function drawn(name: string, language: string) {
  await act(async () => {
    await i18n.changeLanguage(language);
  });
  const { ui, routes, ready } = SCREENS[name];
  renderScreen(ui, { routes });
  await ready();
  const out = said();
  cleanup();
  return out;
}

beforeEach(() => {
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: false, media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }));
});
afterEach(async () => {
  vi.unstubAllGlobals();
  await i18n.changeLanguage("en");
});

describe("the screens, in French", () => {
  it.each(Object.keys(SCREENS))("%s", async (name) => {
    const en = new Set(await drawn(name, "en"));
    const fr = await drawn(name, "fr");
    expect(en.size).toBeGreaterThan(5);
    expect(fr.filter((s) => en.has(s))).toEqual([]);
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

  it("a date is written the French way", async () => {
    const when = "2026-12-28T16:00:00.000Z";
    await i18n.changeLanguage("fr");
    expect(tenantDateFmt(when, "Africa/Douala")).toMatch(/28 déc\. 2026/);
    expect(tenantDateTimeFmt(when, "Africa/Douala")).toMatch(/28 déc\. 2026.*17:00/);
  });
});
