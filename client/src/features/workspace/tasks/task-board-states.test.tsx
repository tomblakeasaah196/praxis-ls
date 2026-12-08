/**
 * The board's states and its write gate: what it offers a reader, by grant.
 *
 * 1. THE MOVE IS ASKED FOR (audit item 24). Moving a card is a status change,
 *    and `POST /tasks/:id/status` is guarded with MOD-00A `edit`. A role
 *    without it used to be offered a Move menu and a drag that could only end
 *    in a refusal. It now gets a board it can read and open, and nothing that
 *    moves a card: no Move menu, no grip, no "Drop here".
 *
 * 2. AN EMPTY BOARD IS ONE EMPTY STATE (item 28). It used to be four empty
 *    columns each offering "add a task" above a fifth box saying the same,
 *    with an unstyled button in it. Now: one empty state, one real `<Button>`,
 *    and only for a role that may create.
 *
 * 3. THE BOARD SAYS HOW MUCH OF ITSELF IT IS (item 19). The cap notice counts
 *    what the windowed query matched, and the Done column says it is a window
 *    (the last N days) rather than every task ever finished.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, screen, within } from "@testing-library/react";

import { renderScreen } from "@/test/screen-harness";
import * as apiClient from "@/lib/api-client";

vi.mock("@/lib/api-client", async () => {
  const { apiClientMock } = await import("@/test/screen-harness");
  const { vi } = await import("vitest");
  const mod = await apiClientMock();
  return { ...mod, tenant: vi.fn(mod.tenant), api: vi.fn(mod.api) };
});

/** The actions this reader is refused on MOD-00A. Empty: every grant held. */
const denied = new Set<string>();
vi.mock("@/lib/route-access", async () => {
  const actual = await vi.importActual<typeof import("@/lib/route-access")>("@/lib/route-access");
  return { ...actual, useCan: () => (action: string) => !denied.has(action) };
});

import { BOARD_COLUMNS } from "../api";
import type { Task, TaskBoard as Board } from "../api";
import { COLUMN_LABEL } from "../labels";
import { TaskBoard } from "./task-board";

const TASK = {
  task_id: "t-1",
  title: "Hold the meeting with Smart LS",
  description: null,
  status: "TO_DO",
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
  dossier_id: null,
  dossier_ref: null,
  dossier_client_name: null,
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
} as unknown as Task;

const ONE: Board = { TO_DO: [TASK], IN_PROGRESS: [], IN_REVIEW: [], DONE: [] };
const NONE: Board = { TO_DO: [], IN_PROGRESS: [], IN_REVIEW: [], DONE: [] };

function show(props: Partial<React.ComponentProps<typeof TaskBoard>> = {}) {
  const onCreate = vi.fn();
  const onOpen = vi.fn();
  renderScreen(
    <TaskBoard board={ONE} loading={false} selectedId={null} onOpen={onOpen} onCreate={onCreate} {...props} />,
  );
  return { onCreate, onOpen };
}

beforeEach(() => {
  vi.clearAllMocks();
  denied.clear();
});

describe("the board's write gate (item 24)", () => {
  it("offers the Move menu and the drag grip to a role that may edit", () => {
    show();
    expect(screen.getByRole("button", { name: /^Move “Hold the meeting/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Drag “Hold the meeting/ })).toBeInTheDocument();
  });

  it("offers neither to a role without edit, and the card still opens", () => {
    denied.add("edit");
    const { onOpen } = show();
    expect(screen.queryByRole("button", { name: /^Move “/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Drag “/ })).toBeNull();
    // dnd-kit marks a live draggable with its role description; a read-only
    // card carries none, so no sensor can pick it up.
    expect(document.querySelector("[aria-roledescription='draggable']")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: /^Hold the meeting with Smart LS/ }));
    expect(onOpen).toHaveBeenCalledWith("t-1");
    expect(vi.mocked(apiClient.tenant)).not.toHaveBeenCalled();
  });

  it("does not invite a drop into an empty column for a role that cannot move", () => {
    denied.add("edit");
    show();
    const done = screen.getByRole("heading", { level: 2, name: COLUMN_LABEL.DONE }).closest("section")!;
    expect(within(done).queryByText(/Drop here/)).toBeNull();
    // It may still create, so the column still offers that, and only that.
    expect(within(done).getByRole("button", { name: "Add a Task" })).toBeInTheDocument();
  });

  it("says an empty column is empty when the reader may neither move nor create", () => {
    denied.add("edit");
    denied.add("create");
    show();
    const done = screen.getByRole("heading", { level: 2, name: COLUMN_LABEL.DONE }).closest("section")!;
    expect(within(done).getByText("Nothing here")).toBeInTheDocument();
    expect(within(done).queryByRole("button")).toBeNull();
  });

  it("keeps the drop invitation for a role that may move and create", () => {
    show();
    const done = screen.getByRole("heading", { level: 2, name: COLUMN_LABEL.DONE }).closest("section")!;
    expect(within(done).getByRole("button", { name: "Drop here, or add a task" })).toBeInTheDocument();
  });
});

describe("an empty board (item 28)", () => {
  it("is ONE empty state with one real button, not four empty columns", () => {
    const { onCreate } = show({ board: NONE });
    expect(screen.getAllByText("Nothing on the board")).toHaveLength(1);
    for (const c of BOARD_COLUMNS) {
      expect(screen.queryByRole("heading", { level: 2, name: COLUMN_LABEL[c] })).toBeNull();
    }
    expect(screen.queryByText(/Drop here/)).toBeNull();
    const buttons = screen.getAllByRole("button");
    expect(buttons).toHaveLength(1);
    const add = screen.getByRole("button", { name: "Add the First Task" });
    // The design system's Button, not a bare element with browser styling.
    expect(add.className).toMatch(/\S/);
    expect(add.className).toMatch(/inline-flex|rounded/);
    fireEvent.click(add);
    expect(onCreate).toHaveBeenCalledTimes(1);
  });

  it("offers no create button to a role that may not create", () => {
    denied.add("create");
    show({ board: NONE });
    expect(screen.getByText("Nothing on the board")).toBeInTheDocument();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("says nothing matches a search, and offers to clear it", () => {
    const onClearQuery = vi.fn();
    show({ board: NONE, query: "brasseries", onClearQuery });
    expect(screen.getByText("No tasks match “brasseries”")).toBeInTheDocument();
    expect(screen.queryByText("Nothing on the board")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Show All Tasks" }));
    expect(onClearQuery).toHaveBeenCalledTimes(1);
  });
});

describe("how much of itself the board is (item 19)", () => {
  it("says the board is capped, with the windowed total, and opens the List", () => {
    const onShowList = vi.fn();
    show({
      completeness: { total: 230, shown: 200, limit: 200, truncated: true, done_window_days: 14 },
      onShowList,
    });
    const notice = screen.getByText(/tasks fit on the/).closest("div")!;
    expect(notice).toHaveTextContent("200 of 230 tasks fit on the board.");
    // Tasks, not "open tasks": finished cards in the window are in the count,
    // and the notice does not call them open.
    expect(notice).not.toHaveTextContent(/open tasks/i);
    fireEvent.click(screen.getByRole("button", { name: "Open the List view" }));
    expect(onShowList).toHaveBeenCalledTimes(1);
  });

  it("says nothing about a cap the board did not reach", () => {
    show({ completeness: { total: 1, shown: 1, limit: 200, truncated: false, done_window_days: 14 } });
    expect(screen.queryByText(/tasks fit on the/)).toBeNull();
  });

  it("explains the Done column as the last N days, beside its heading", () => {
    show({ completeness: { total: 1, shown: 1, limit: 200, truncated: false, done_window_days: 14 } });
    const about = screen.getByRole("button", { name: "About the Done column" });
    // A sibling of the heading, never inside it (rule five).
    expect(screen.getByRole("heading", { level: 2, name: COLUMN_LABEL.DONE })).not.toContainElement(about);
    expect(document.body).toHaveTextContent("Tasks finished in the last 14 days.");
  });
});

describe("a card's child count reads as words (item 29)", () => {
  it("says \"1 of 1 child task done\", not \"1/1 child tasks\"", () => {
    show({ board: { ...NONE, TO_DO: [{ ...TASK, child_count: 1, child_done_count: 1 } as Task] } });
    expect(screen.getByText("1 of 1 child task done")).toBeInTheDocument();
    expect(screen.queryByText(/\d\/\d child/)).toBeNull();
  });

  it("pluralises the count past one", () => {
    show({ board: { ...NONE, TO_DO: [{ ...TASK, child_count: 3, child_done_count: 1 } as Task] } });
    expect(screen.getByText("1 of 3 child tasks done")).toBeInTheDocument();
  });
});
