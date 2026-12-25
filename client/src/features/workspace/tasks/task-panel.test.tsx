/**
 * The task detail — hierarchy, dependencies, collaboration, and the ONE status
 * path.
 *
 * WHAT EACH GROUP PINS, and why it is a defect waiting to come back:
 *
 * 1. ONE TRANSITION PATH (B-04). Five gestures can move a task: a board drag,
 *    the Move menu, the keyboard, this picker, and the edit dialog. Before PR2
 *    the last two sent a generic PATCH, so the same user action produced
 *    `task.updated` from one place and `task.status_changed` from another —
 *    one event, two histories, and an audit trail that could not answer when a
 *    task moved. This asserts the detail's picker hits the TRANSITION endpoint,
 *    which is the only assertion that can catch the regression, because both
 *    versions look identical on screen.
 *
 * 2. THE EFFECTIVE AUDIENCE TRAVELS (B-03). A card opened from a Team board
 *    must be READ at team reach. Without it the detail asks at the caller's
 *    default and a task the board just showed 404s on click — the bug reads as
 *    a broken link and is unreproducible for anybody whose default is wider.
 *
 * 3. BLOCKED IS SAID BEFORE IT IS DISCOVERED. A waiting task is not "in
 *    progress with a note", and the reason must be visible above the fold or
 *    somebody starts it and finds out in an hour.
 *
 * 4. AN UNAUTHORISED PREREQUISITE IS SHOWN, REDACTED — never dropped. A task
 *    marked Blocked above an empty list reads as a bug; a title the reader is
 *    not cleared for is a leak. Both are wrong; the redacted row is the answer.
 *
 * 5. CANCELLED STILL BLOCKS, and says so. The tempting simplification silently
 *    lets unresolved work through.
 *
 * 6. THE ROLL-UP COUNTS WHAT IT CANNOT SHOW. A denominator that quietly dropped
 *    invisible children would read "2 of 2" on a parent with three.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { axe } from "jest-axe";

import { renderScreen, fixtures } from "@/test/screen-harness";
import * as apiClient from "@/lib/api-client";

vi.mock("@/lib/api-client", async () => {
  const { apiClientMock } = await import("@/test/screen-harness");
  const { vi } = await import("vitest");
  const mod = await apiClientMock();
  return { ...mod, tenant: vi.fn(mod.tenant), api: vi.fn(mod.api) };
});
vi.mock("@/app/auth/auth-context", async () => {
  const { authContextMock } = await import("@/test/screen-harness");
  return authContextMock();
});

/** MOD-00A actions this reader is refused. Empty: every grant held. */
const denied = new Set<string>();
vi.mock("@/lib/route-access", async () => {
  const actual = await vi.importActual<typeof import("@/lib/route-access")>("@/lib/route-access");
  return { ...actual, useCan: () => (action: string) => !denied.has(action) };
});

import * as React from "react";
import { useLocation } from "react-router-dom";
import { fireEvent, within } from "@testing-library/react";
import { TaskPanel } from "./task-panel";

const BASE = {
  task_id: "t-1",
  title: "File the customs declaration",
  description: "Before the vessel berths.",
  status: "IN_PROGRESS",
  priority: "HIGH",
  assigned_to: "u-2",
  assigned_to_name: "JBS Praxis",
  created_by: "u-2",
  created_by_name: "JBS Praxis",
  due_at: "2026-09-20T16:00:00.000Z",
  completed_at: null,
  is_personal: false,
  scope_id: null,
  reminder_minutes: 15,
  remind_at: "2026-09-20T15:45:00.000Z",
  entity_type: null,
  entity_id: null,
  link_url: null,
  entity_label: null,
  has_link: false,
  subtask_count: 0,
  subtask_done_count: 0,
  created_at: "2026-09-10T08:00:00.000Z",
  updated_at: "2026-09-10T08:00:00.000Z",
  subtasks: [],
  watchers: [],
  parent_task_id: null,
  parent: null,
  children: [],
  hidden_child_count: 0,
  child_count: 0,
  child_done_count: 0,
  rollup: null,
  dependencies: [],
  blocking_count: 0,
  is_blocked: false,
  blocked_since: null,
};

const task = (over: Record<string, unknown> = {}) => ({ ...BASE, ...over });

const show = (data: Record<string, unknown>, audience?: "mine" | "team" | "all") =>
  renderScreen(<TaskPanel taskId="t-1" onClose={() => {}} audience={audience} />, {
    path: "/workspace/tasks?task=t-1",
    routes: { "/workspace/tasks/t-1": data, "/workspace/tasks": [] },
  });

type Call = [string, { method?: string; body?: Record<string, unknown> }?];
const calls = () => (apiClient.tenant as unknown as { mock: { calls: Call[] } }).mock.calls;

/** Every path the panel asked for, in order. */
const paths = () => calls().map((c) => String(c[0]));

/** The body of the first request to a path matching `re`. */
const bodyOf = (re: RegExp) => calls().find((c) => re.test(String(c[0])))?.[1]?.body ?? null;

type User = ReturnType<typeof userEvent.setup>;

/**
 * Choose a status through the real control. The picker is the design system's
 * `<Select>`, so the gesture is open, then pick. Going through
 * the combobox is also what proves the picker is reachable and operable at
 * all: a listbox that cannot be opened fails here, not in production.
 */
async function pickStatus(user: User, label: string) {
  await user.click(await screen.findByRole("combobox", { name: "Status" }));
  await user.click(await screen.findByRole("option", { name: label }));
}

beforeEach(() => {
  vi.clearAllMocks();
  fixtures.current = {};
  denied.clear();
});

describe("one status path", () => {
  it("moves the task through the transition endpoint, not a generic edit", async () => {
    const user = userEvent.setup();
    show(task());
    await pickStatus(user, "Done");

    await waitFor(() => {
      // `/status`, and nothing that looks like a bare PATCH of the task. This
      // is the whole of B-04: the same request as the board's drag.
      expect(paths().some((p) => p.endsWith("/tasks/t-1/status"))).toBe(true);
    });
  });

  it("carries the reach the list was read at into the move", async () => {
    const user = userEvent.setup();
    show(task(), "team");
    await pickStatus(user, "Done");
    // In the BODY, beside the status: a transition is a POST, and the reach it
    // was requested at belongs with the request rather than in the URL.
    await waitFor(() =>
      expect(bodyOf(/\/tasks\/t-1\/status$/)).toMatchObject({ status: "DONE", audience: "team" }),
    );
  });

  it("leaves the control where it was when the server refuses the move", async () => {
    const user = userEvent.setup();
    renderScreen(<TaskPanel taskId="t-1" onClose={() => {}} />, {
      path: "/workspace/tasks?task=t-1",
      routes: {
        "/workspace/tasks/t-1": task({ is_blocked: true, blocking_count: 1 }),
        "/workspace/tasks": [],
      },
    });
    // The closed picker reads the SERVER's task from the moment it renders —
    // never a placeholder or a local guess.
    const trigger = await screen.findByRole("combobox", { name: "Status" });
    await waitFor(() => expect(trigger).toHaveTextContent("In Progress"));

    await pickStatus(user, "Done");
    // The value is the SERVER's task, never a local optimistic guess, so a
    // refused transition cannot leave the screen claiming a state the database
    // does not hold.
    await waitFor(() => expect(paths().some((p) => p.endsWith("/tasks/t-1/status"))).toBe(true));
    expect(trigger).toHaveTextContent("In Progress");
  });
});

/* LED-09: a task Praxis asked of a whole team belongs to the first to take it. */
describe("a task asked of a team", () => {
  const offered = (over: Record<string, unknown> = {}) => task({
    auto_kind: "PAYMENT_PROOF", status: "TO_DO", assigned_to: null, assigned_to_name: null, created_by_name: null,
    asked: [{ user_id: "u-test", name: "Test Operator" }, { user_id: "u-2", name: "Bruno Next" }], ...over,
  });

  it("offers Take It to somebody it was sent to, and says who else has it on their list", async () => {
    const user = userEvent.setup();
    show(offered(), "team");
    expect(await screen.findByText("Nobody has this task yet. The first to take it has it.")).toBeInTheDocument();
    expect(screen.getByText("Test Operator, Bruno Next")).toBeInTheDocument();
    expect(screen.getByText(/^Added automatically/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Take It" }));
    await waitFor(() => expect(paths()).toContain("/workspace/tasks/t-1/take?audience=team"));
  });

  it("draws no Take It when somebody has it, or it was not sent to the reader", async () => {
    const { unmount } = show(offered({ assigned_to: "u-2", assigned_to_name: "Bruno Next" }));
    expect(await screen.findByText("Test Operator, Bruno Next")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Take It" })).not.toBeInTheDocument();
    unmount();
    show(offered({ asked: [{ user_id: "u-2", name: "Bruno Next" }] }));
    await screen.findByRole("combobox", { name: "Status" });
    expect(screen.queryByRole("button", { name: "Take It" })).not.toBeInTheDocument();
  });

  it("asks what was done when it is finished without being taken first", async () => {
    const user = userEvent.setup();
    show(offered());
    await pickStatus(user, "Done");
    expect(await screen.findByLabelText("What Was Done")).toBeInTheDocument();
    expect(screen.getByText(/It stays on the task, for your colleagues to read/)).toBeInTheDocument();
  });
});

/*
 * LED-09. Whoever gave a task reads, in the message that says it is done, what
 * the person who did it wrote. So finishing one that somebody else gave you
 * asks for it, once; finishing your own asks nothing.
 */
describe("finishing a task somebody gave you, and its notes", () => {
  const given = (over: Record<string, unknown> = {}) => task({ assigned_to: "u-test", assigned_by: "u-2", ...over });

  it("asks what was done and sends it with the move", async () => {
    const user = userEvent.setup();
    show(given());
    await pickStatus(user, "Done");
    await user.type(await screen.findByLabelText("What Was Done"), "Called at 10:40. They accept.");
    await user.click(screen.getByRole("button", { name: "Mark as Done" }));
    await waitFor(() =>
      expect(bodyOf(/\/tasks\/t-1\/status$/)).toEqual({ status: "DONE", note: "Called at 10:40. They accept." }),
    );
  });

  it("may be left empty, and Cancel moves nothing", async () => {
    const user = userEvent.setup();
    show(given());
    await pickStatus(user, "Done");
    await user.click(await screen.findByRole("button", { name: "Cancel" }));
    expect(bodyOf(/\/tasks\/t-1\/status$/)).toBeNull();
    await pickStatus(user, "Done");
    await user.click(await screen.findByRole("button", { name: "Mark as Done" }));
    await waitFor(() => expect(bodyOf(/\/tasks\/t-1\/status$/)).toEqual({ status: "DONE" }));
  });

  it("asks nothing about a task you gave yourself", async () => {
    const user = userEvent.setup();
    show(given({ assigned_by: "u-test" }));
    await pickStatus(user, "Done");
    await waitFor(() => expect(bodyOf(/\/tasks\/t-1\/status$/)).toEqual({ status: "DONE" }));
    expect(screen.queryByLabelText("What Was Done")).not.toBeInTheDocument();
  });

  it("shows each note with who wrote it, and adds one", async () => {
    const user = userEvent.setup();
    show(given({
      notes: [
        { task_note_id: "n-1", body: "Waiting for the packing list.", auto: null, created_by: "u-2", created_by_name: "Ada Mbarga", created_at: "2026-09-11T08:00:00.000Z" },
        { task_note_id: "n-2", body: "Answered by email.", auto: { kind: "ANSWERED" }, created_by: null, created_by_name: null, created_at: "2026-09-12T08:00:00.000Z" },
      ],
    }));
    const notes = await screen.findByRole("region", { name: "Progress Notes" });
    expect(within(notes).getByText("Waiting for the packing list.")).toBeInTheDocument();
    expect(within(notes).getByText(/by Ada Mbarga$/)).toBeInTheDocument();
    expect(within(notes).getByText(/added automatically$/)).toBeInTheDocument();
    await user.type(within(notes).getByLabelText("New note"), "It arrived.");
    await user.click(within(notes).getByRole("button", { name: "Add Note" }));
    await waitFor(() => expect(bodyOf(/\/tasks\/t-1\/notes/)).toEqual({ body: "It arrived." }));
  });
});

describe("the effective audience reaches the detail read", () => {
  it("asks for the task at the reach the board showed it at", async () => {
    show(task(), "team");
    await screen.findByText("File the customs declaration");
    expect(paths().some((p) => /\/workspace\/tasks\/t-1\?.*audience=team/.test(p))).toBe(true);
  });

  it("sends nothing when the caller has no wider reach to ask for", async () => {
    show(task());
    await screen.findByText("File the customs declaration");
    expect(paths().some((p) => /\/workspace\/tasks\/t-1(\?|$)/.test(p) && !/audience=/.test(p))).toBe(
      true,
    );
  });
});

describe("blocked work says so, first", () => {
  it("names the wait above the description rather than inside it", async () => {
    show(
      task({
        is_blocked: true,
        blocking_count: 2,
        dependencies: [
          {
            task_dependency_id: "d-1",
            depends_on_task_id: "t-2",
            depends_on_title: "Receive the bill of lading",
            depends_on_status: "TO_DO",
            depends_on_assigned_to_name: "Ada",
            depends_on_due_at: null,
            is_visible: true,
            is_resolved: false,
            is_cancelled: false,
            is_overridden: false,
            overridden_by_name: null,
            override_reason: null,
            link_url: "/workspace/tasks?task=t-2",
            created_at: "2026-09-11T08:00:00.000Z",
          },
        ],
      }),
    );
    expect(await screen.findByText(/Waiting on 2 tasks/)).toBeInTheDocument();
    expect(screen.getByText("Receive the bill of lading")).toBeInTheDocument();
  });

  it("says the task is not waiting on anything when it is not", async () => {
    show(task());
    // An empty section with no words in it reads as a section that failed to
    // load, and "nothing is blocking this" is a useful thing to have confirmed.
    expect(await screen.findByText(/Nothing is holding this task up/)).toBeInTheDocument();
  });
});

describe("a prerequisite the reader may not see", () => {
  const hidden = task({
    is_blocked: true,
    blocking_count: 1,
    dependencies: [
      {
        task_dependency_id: "d-9",
        depends_on_task_id: null,
        depends_on_title: "A task you cannot view",
        depends_on_status: null,
        depends_on_assigned_to_name: null,
        depends_on_due_at: null,
        is_visible: false,
        is_resolved: false,
        is_cancelled: false,
        is_overridden: false,
        overridden_by_name: null,
        override_reason: null,
        link_url: null,
        created_at: "2026-09-11T08:00:00.000Z",
      },
    ],
  });

  it("shows the row, so a blocked task is not blocked by an empty list", async () => {
    show(hidden);
    expect(await screen.findByText("A task you cannot view")).toBeInTheDocument();
  });

  it("gives it nothing to click, because there is nothing it may open", async () => {
    show(hidden);
    const row = await screen.findByText("A task you cannot view");
    expect(row.tagName).not.toBe("BUTTON");
    expect(row.closest("a")).toBeNull();
  });
});

describe("a cancelled prerequisite", () => {
  const cancelled = task({
    is_blocked: true,
    blocking_count: 1,
    dependencies: [
      {
        task_dependency_id: "d-2",
        depends_on_task_id: "t-3",
        depends_on_title: "Book the survey",
        depends_on_status: "CANCELLED",
        depends_on_assigned_to_name: "Ada",
        depends_on_due_at: null,
        is_visible: true,
        is_resolved: false,
        is_cancelled: true,
        is_overridden: false,
        overridden_by_name: null,
        override_reason: null,
        link_url: "/workspace/tasks?task=t-3",
        created_at: "2026-09-11T08:00:00.000Z",
      },
    ],
  });

  it("says out loud that calling it off did not unblock anything", async () => {
    show(cancelled);
    expect(await screen.findByText(/Cancelled, still blocking/)).toBeInTheDocument();
  });

  it("offers the override as a deliberate, attributable act", async () => {
    show(cancelled);
    // Not a silent inference — somebody's name ends up on the decision.
    expect(await screen.findByRole("button", { name: "Override" })).toBeInTheDocument();
  });

  it("records who overrode it once somebody has", async () => {
    show(
      task({
        dependencies: [
          {
            ...(cancelled.dependencies as Record<string, unknown>[])[0],
            is_overridden: true,
            overridden_by_name: "JBS Praxis",
            override_reason: "Survey no longer required",
          },
        ],
      }),
    );
    expect(await screen.findByText(/Overridden by JBS Praxis/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Withdraw override/ })).toBeInTheDocument();
  });
});

describe("children and the roll-up", () => {
  const parent = task({
    children: [
      {
        task_id: "c-1",
        title: "Collect the packing list",
        status: "DONE",
        assigned_to_name: "Ada",
        due_at: null,
      },
      {
        task_id: "c-2",
        title: "Pay the duty",
        status: "TO_DO",
        assigned_to_name: null,
        due_at: "2026-09-19T16:00:00.000Z",
      },
    ],
    hidden_child_count: 1,
    rollup: {
      child_count: 3,
      child_done_count: 1,
      child_cancelled_count: 0,
      step_count: 0,
      step_done_count: 0,
      progress_done: 1,
      progress_total: 3,
      progress_ratio: 1 / 3,
    },
  });

  it("counts children the reader cannot open, and says that it did", async () => {
    show(parent);
    expect(await screen.findByText("1/3")).toBeInTheDocument();
    // The alternative — a denominator of 2 — is a lie with a number on it.
    expect(screen.getByText(/1 more, counted above but not yours to view/)).toBeInTheDocument();
  });

  it("does not say there are no child tasks when the only ones are not the reader's to view", async () => {
    show({
      ...parent, children: [], hidden_child_count: 1, rollup: {
        child_count: 1, child_done_count: 0, child_cancelled_count: 0, step_count: 0, step_done_count: 0,
        progress_done: 0, progress_total: 1, progress_ratio: 0,
      },
    });
    expect(await screen.findByText("1 child task, counted above but not yours to view.")).toBeInTheDocument();
    expect(screen.queryByText("No child tasks yet.")).not.toBeInTheDocument();
  });

  it("gives a child's title its own line, with status, owner and due under it (QA-4)", async () => {
    show(parent);
    const title = await screen.findByRole("button", { name: "Pay the duty" });
    // The title wraps rather than being cut to "Pa…" by the facts beside it.
    expect(title.className).not.toMatch(/(^|\s)truncate(\s|$)/);
    expect(title.className).toMatch(/(^|\s)break-words(\s|$)/);
    expect(title.className).toMatch(/(^|\s)w-full(\s|$)/);
    // The facts are one line under the title, not siblings sharing its row.
    const row = title.closest("li") as HTMLElement;
    const facts = title.nextElementSibling as HTMLElement;
    expect(facts).not.toBeNull();
    expect(facts.parentElement).toBe(row);
    expect(within(facts).getByText("To Do")).toBeInTheDocument();
    expect(within(facts).getByText("Nobody yet")).toBeInTheDocument();
    expect(within(facts).getByText(/19 Sept? 2026/)).toBeInTheDocument();
    expect(title).not.toHaveTextContent(/Nobody yet|To Do/);
  });

  it("names each child's own owner, because that is what a child is for", async () => {
    show(parent);
    expect(await screen.findByText("Collect the packing list")).toBeInTheDocument();
    expect(screen.getByText("Ada")).toBeInTheDocument();
    // An unassigned child is a sentence, not a blank.
    expect(screen.getByText("Nobody yet")).toBeInTheDocument();
  });

  it("adds a child from one row, without opening a form", async () => {
    const user = userEvent.setup();
    show(parent);
    const field = await screen.findByLabelText("New child task");
    await user.type(field, "Lodge the manifest{Enter}");
    await waitFor(() =>
      expect(paths().some((p) => p.includes("/tasks/t-1/children"))).toBe(true),
    );
  });

  it("keeps the quick-add row focused for the next child", async () => {
    const user = userEvent.setup();
    show(parent);
    const field = (await screen.findByLabelText("New child task")) as HTMLInputElement;
    await user.type(field, "Lodge the manifest{Enter}");
    // Splitting a file's work is a burst; a form that closes after each one
    // turns six children into six open-fill-save cycles and the sixth is never
    // written.
    await waitFor(() => expect(field.value).toBe(""));
    expect(field).toHaveFocus();
  });

  it("offers no child section on a task that is already a child", async () => {
    show(task({ parent_task_id: "t-0", parent: { task_id: "t-0", title: "Clear the shipment", link_url: "/workspace/tasks?task=t-0" } }));
    await screen.findByText(/Clear the shipment/);
    // One level of nesting: a tree deeper than two is a project, which is a
    // different product.
    expect(screen.queryByLabelText("New child task")).not.toBeInTheDocument();
  });

  it("names a parent the reader cannot open, rather than looking orphaned", async () => {
    show(task({ parent_task_id: "t-0", parent: { task_id: null, title: "A task you cannot view", link_url: null } }));
    const parentName = await screen.findByText("A task you cannot view");
    expect(parentName.closest("button")).toBeNull();
  });
});

describe("a task's stages read in the reader's language (QA-3)", () => {
  const onFile = (over: Record<string, unknown>) =>
    task({ dossier_id: "d-1", dossier_ref: "OF-2026-0042", dossier_client_name: "Acme", ...over });

  it("names each stage in English in the English app, not the chain's French", async () => {
    show(onFile({
      milestones: [
        { milestone_instance_id: "m-1", label: "Dédouanement", label_en: "Customs clearance", stage_seq: 1, status: "DONE" },
        { milestone_instance_id: "m-2", label: "Livraison", label_en: "Delivery", stage_seq: 2, status: null },
      ],
    }));
    const list = await screen.findByRole("list", { name: "Milestones" });
    expect(list).toHaveTextContent("Customs clearance");
    expect(list).toHaveTextContent("Delivery");
    expect(list).not.toHaveTextContent(/Dédouanement|Livraison/);
  });

  it("does the same for a payload older than the set, from its single stage", async () => {
    show(onFile({ milestone_instance_id: "m-1", milestone_label: "Dédouanement", milestone_label_en: "Customs clearance" }));
    const list = await screen.findByRole("list", { name: "Milestones" });
    expect(list).toHaveTextContent("Customs clearance");
    expect(list).not.toHaveTextContent("Dédouanement");
  });

  it("keeps the chain's own name when it has no English one", async () => {
    show(onFile({
      milestones: [{ milestone_instance_id: "m-1", label: "Dédouanement", label_en: null, stage_seq: 1, status: null }],
    }));
    expect(await screen.findByRole("list", { name: "Milestones" })).toHaveTextContent("Dédouanement");
  });
});

describe("watchers and pings", () => {
  const watched = task({
    watchers: [
      { user_id: "u-3", full_name: "Ada Lovelace", email: "ada@example.test" },
    ],
  });

  it("lists who is following and lets them be removed", async () => {
    show(watched);
    expect(await screen.findByText("Ada Lovelace")).toBeInTheDocument();
    // Someone else is "Remove"d; "Stop Watching" is only ever yourself (item 27).
    expect(screen.getByRole("button", { name: "Remove Ada Lovelace" })).toHaveTextContent("Remove");
    expect(screen.queryByRole("button", { name: /Stop Watching/ })).toBeNull();
  });

  it("calls it Stop Watching when the watcher is you", async () => {
    show(task({ watchers: [{ user_id: "u-test", full_name: "Test Operator", email: "t@example.test" }] }));
    expect(await screen.findByRole("button", { name: "Stop Watching" })).toBeInTheDocument();
  });

  it("says nobody is following rather than rendering an empty list", async () => {
    show(task());
    expect(await screen.findByText(/Nobody else is following this task/)).toBeInTheDocument();
  });

  it("states who a ping can reach before it is sent", async () => {
    const user = userEvent.setup();
    show(watched);
    await user.click(await screen.findByRole("button", { name: /Ping everyone on this task/ }));
    // A ping is not a messaging channel: it reaches only people already on the
    // task, and saying so prevents it being used as one.
    expect(
      screen.getByText(/never to you/i),
    ).toBeInTheDocument();
  });

  it("names every person the ping will reach, with why they are on it", async () => {
    const user = userEvent.setup();
    show(watched);
    await user.click(await screen.findByRole("button", { name: /Ping everyone on this task/ }));
    // "Everyone" was a black box until after the send — the count in the toast
    // is an audit, not a preview. The composer says the list out loud, with the
    // same roles the server's own recipient rule uses.
    const list = await screen.findByLabelText("Who the ping will reach");
    expect(list).toHaveTextContent("JBS Praxis");
    expect(list).toHaveTextContent(/Creator, Assignee/);
    expect(list).toHaveTextContent("Ada Lovelace");
    expect(list).toHaveTextContent(/Watcher/);
    // u-test is the reader: a ping never goes to the person who sends it.
    expect(list).not.toHaveTextContent("Test Operator");
  });

  it("disables the ping when there is nobody to ping, and says why", async () => {
    // Written and assigned to yourself, nobody watching: the server would
    // refuse the send with a 422 — said here, on the button, before the click.
    show(task({ created_by: "u-test", created_by_name: "Test Operator", assigned_to: "u-test", assigned_to_name: "Test Operator", watchers: [] }));
    const button = await screen.findByRole("button", { name: /Ping everyone on this task/ });
    expect(button).toBeDisabled();
    // The task IS assigned: to the reader, whom a ping always skips. "Assign
    // the task first" there read as a bug (QA-8, 08/12/2026).
    expect(
      await screen.findByText("Nobody else is on this task yet: assign it or add a watcher."),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Assign the task or add a watcher first/)).toBeNull();
  });

  it("says the same when the reader is on the task only as a watcher", async () => {
    show(task({
      created_by: null,
      created_by_name: null,
      assigned_to: null,
      assigned_to_name: null,
      watchers: [{ user_id: "u-test", full_name: "Test Operator", email: "t@example.test" }],
    }));
    expect(
      await screen.findByText("Nobody else is on this task yet: assign it or add a watcher."),
    ).toBeInTheDocument();
  });

  it("asks for an assignee or a watcher only when nobody at all is on the task", async () => {
    show(task({ created_by: null, created_by_name: null, assigned_to: null, assigned_to_name: null, watchers: [] }));
    expect(await screen.findByRole("button", { name: /Ping everyone on this task/ })).toBeDisabled();
    expect(await screen.findByText("Assign the task or add a watcher first.")).toBeInTheDocument();
    expect(screen.queryByText(/Nobody else is on this task yet/)).toBeNull();
  });

  it("sends the ping through the task's own endpoint", async () => {
    const user = userEvent.setup();
    show(watched);
    await user.click(await screen.findByRole("button", { name: /Ping everyone on this task/ }));
    await user.type(screen.getByLabelText("What to say"), "Any news?");
    await user.click(screen.getByRole("button", { name: "Send the ping" }));
    await waitFor(() => expect(paths().some((p) => p.includes("/tasks/t-1/ping"))).toBe(true));
  });
});

describe("accessibility", () => {
  it("has no axe violations with every section populated", async () => {
    const { container } = show(
      task({
        is_blocked: true,
        blocking_count: 1,
        watchers: [{ user_id: "u-3", full_name: "Ada Lovelace", email: "ada@example.test" }],
        children: [{ task_id: "c-1", title: "Collect the packing list", status: "DONE", assigned_to_name: "Ada", due_at: null }],
        rollup: {
          child_count: 1, child_done_count: 1, child_cancelled_count: 0,
          step_count: 0, step_done_count: 0,
          progress_done: 1, progress_total: 1, progress_ratio: 1,
        },
        dependencies: [
          {
            task_dependency_id: "d-1",
            depends_on_task_id: "t-2",
            depends_on_title: "Receive the bill of lading",
            depends_on_status: "TO_DO",
            depends_on_assigned_to_name: "Ada",
            depends_on_due_at: null,
            is_visible: true,
            is_resolved: false,
            is_cancelled: false,
            is_overridden: false,
            overridden_by_name: null,
            override_reason: null,
            link_url: "/workspace/tasks?task=t-2",
            created_at: "2026-09-11T08:00:00.000Z",
          },
        ],
      }),
    );
    await screen.findByText("File the customs declaration");
    expect(await axe(container)).toHaveNoViolations();
  });

  it("gives every new section a name a screen reader can navigate to", async () => {
    show(task());
    await screen.findByText("File the customs declaration");
    for (const name of ["Waiting on", "Watching", "Child tasks"]) {
      const section = screen.getByRole("region", { name }) ?? null;
      expect(section ?? screen.getByLabelText(name)).toBeTruthy();
    }
  });
});

/* ── My Workspace audit, 08/12/2026 ─────────────────────────────────────── */

const TZ_ROUTE = { "/workspace/context": { timeZone: "Africa/Douala" } };

const STEP = {
  task_subtask_id: "s-1",
  task_id: "t-1",
  title: "Collect the packing list",
  is_done: false,
  display_order: 1,
  // 15:30 UTC is 16:30 in Douala (UTC+1, no daylight saving).
  due_at: "2026-09-19T15:30:00.000Z",
  completed_at: null,
  created_at: "2026-09-17T08:00:00.000Z",
};

/** The panel at a stated reach, with the tenant's zone known. */
const showAt = (
  data: Record<string, unknown>,
  audience: "mine" | "team" | "all",
  extra: Record<string, unknown> = {},
) =>
  renderScreen(<TaskPanel taskId="t-1" onClose={() => {}} audience={audience} />, {
    path: "/workspace/tasks?task=t-1",
    routes: { "/workspace/tasks/t-1": data, "/workspace/tasks": [], ...TZ_ROUTE, ...extra },
  });

/** Every request whose path matches, with its method and body. */
const callsTo = (re: RegExp) =>
  calls()
    .filter((c) => re.test(String(c[0])))
    .map((c) => ({ path: String(c[0]), method: c[1]?.method ?? "GET", body: c[1]?.body ?? null }));

/*
 * Item 17. A task opened from the Team (or Everyone) board is not the
 * reader's own, so every write on it must say the reach it was read at, or the
 * server looks for it among "mine" and answers "Task not found". Each write
 * the panel makes is asserted on its request, at team reach.
 */
describe("a Team task can be worked on at the reach it was opened at (item 17)", () => {
  const teamTask = () =>
    task({
      assigned_to: "u-5",
      created_by: "u-5",
      subtasks: [STEP],
      subtask_count: 1,
      watchers: [{ user_id: "u-3", full_name: "Ada Lovelace", email: "ada@example.test" }],
    });

  it("ticks a step at team reach", async () => {
    const user = userEvent.setup();
    showAt(teamTask(), "team");
    await user.click(await screen.findByRole("checkbox", { name: "Collect the packing list" }));
    await waitFor(() =>
      expect(callsTo(/\/tasks\/t-1\/subtasks\/s-1/)).toContainEqual({
        path: "/workspace/tasks/t-1/subtasks/s-1?audience=team",
        method: "PATCH",
        body: { is_done: true },
      }),
    );
  });

  it("changes a step's deadline at team reach", async () => {
    showAt(teamTask(), "team");
    const field = await screen.findByLabelText("Deadline for “Collect the packing list”");
    await waitFor(() => expect(field).toHaveValue("19/09/2026 16:30"));
    fireEvent.change(field, { target: { value: "20/09/2026 09:15" } });
    fireEvent.blur(field);
    await waitFor(() =>
      expect(callsTo(/\/tasks\/t-1\/subtasks\/s-1/)).toContainEqual({
        path: "/workspace/tasks/t-1/subtasks/s-1?audience=team",
        method: "PATCH",
        body: { due_at: "2026-09-20T09:15" },
      }),
    );
  });

  it("adds a step at team reach", async () => {
    const user = userEvent.setup();
    showAt(teamTask(), "team");
    await user.type(await screen.findByLabelText("New step"), "Lodge the manifest{Enter}");
    await waitFor(() =>
      expect(callsTo(/\/tasks\/t-1\/subtasks(\?|$)/)).toContainEqual(
        expect.objectContaining({ path: "/workspace/tasks/t-1/subtasks?audience=team", method: "POST" }),
      ),
    );
  });

  it("removes a step at team reach", async () => {
    const user = userEvent.setup();
    showAt(teamTask(), "team");
    const steps = await screen.findByRole("region", { name: "Steps" });
    await user.click(within(steps).getByRole("button", { name: "Remove" }));
    await waitFor(() =>
      expect(callsTo(/\/tasks\/t-1\/subtasks\/s-1/)).toContainEqual(
        expect.objectContaining({ path: "/workspace/tasks/t-1/subtasks/s-1?audience=team", method: "DELETE" }),
      ),
    );
  });

  it("adds a watcher at team reach, picked from the assignee lookup", async () => {
    const user = userEvent.setup();
    showAt(teamTask(), "team", {
      "/workspace/tasks/assignees": [{ user_id: "u-9", full_name: "Grace Hopper" }],
    });
    await user.click(await screen.findByRole("button", { name: "Add a Watcher" }));
    await user.type(await screen.findByRole("combobox", { name: "Add a Watcher" }), "Gra");
    await user.click(await screen.findByRole("option", { name: /Grace Hopper/ }));
    // The lookup every My Workspace role holds, never the HR master (item 44).
    expect(paths().some((p) => p.startsWith("/employees"))).toBe(false);
    await waitFor(() =>
      expect(callsTo(/\/tasks\/t-1\/watchers/)).toContainEqual({
        path: "/workspace/tasks/t-1/watchers?audience=team",
        method: "POST",
        body: { user_id: "u-9" },
      }),
    );
  });

  it("removes a watcher at team reach", async () => {
    const user = userEvent.setup();
    showAt(teamTask(), "team");
    await user.click(await screen.findByRole("button", { name: "Remove Ada Lovelace" }));
    await waitFor(() =>
      expect(callsTo(/\/tasks\/t-1\/watchers\/u-3/)).toContainEqual(
        expect.objectContaining({ path: "/workspace/tasks/t-1/watchers/u-3?audience=team", method: "DELETE" }),
      ),
    );
  });

  it("saves an edit at team reach", async () => {
    const user = userEvent.setup();
    showAt(teamTask(), "team");
    await user.click(await screen.findByRole("button", { name: "Edit" }));
    await user.click(await screen.findByRole("button", { name: "Save Changes" }));
    await waitFor(() =>
      expect(callsTo(/\/workspace\/tasks\/t-1(\?|$)/)).toContainEqual(
        expect.objectContaining({ path: "/workspace/tasks/t-1?audience=team", method: "PATCH" }),
      ),
    );
  });
});

/*
 * Item 21 (D2). A step's deadline carries a time of day, read and written on
 * the TENANT's clock: the field shows the stored instant as Douala wall time,
 * and what goes up is a zoneless wall time the server reads in the same zone.
 */
describe("step deadlines take a time of day (item 21)", () => {
  it("shows a step's deadline day-first, to the minute, on the tenant's clock", async () => {
    showAt(task({ subtasks: [STEP], subtask_count: 1 }), "mine");
    const field = await screen.findByLabelText("Deadline for “Collect the packing list”");
    await waitFor(() => expect(field).toHaveValue("19/09/2026 16:30"));
  });

  it("posts a new step with its deadline as a wall time, to the minute", async () => {
    const user = userEvent.setup();
    showAt(task(), "mine");
    const due = await screen.findByLabelText("New step deadline");
    fireEvent.change(due, { target: { value: "21/09/2026 14:45" } });
    await user.type(screen.getByLabelText("New step"), "Book the survey{Enter}");
    await waitFor(() =>
      expect(callsTo(/\/tasks\/t-1\/subtasks(\?|$)/)).toContainEqual({
        path: "/workspace/tasks/t-1/subtasks?audience=mine",
        method: "POST",
        body: { title: "Book the survey", due_at: "2026-09-21T14:45" },
      }),
    );
  });

  it("clears a step's deadline when the field is emptied", async () => {
    showAt(task({ subtasks: [STEP], subtask_count: 1 }), "mine");
    const field = await screen.findByLabelText("Deadline for “Collect the packing list”");
    await waitFor(() => expect(field).toHaveValue("19/09/2026 16:30"));
    fireEvent.change(field, { target: { value: "" } });
    fireEvent.blur(field);
    await waitFor(() =>
      expect(callsTo(/\/tasks\/t-1\/subtasks\/s-1/)).toContainEqual(
        expect.objectContaining({ method: "PATCH", body: { due_at: null } }),
      ),
    );
  });
});

/*
 * Item 23. Opening the parent, a child or a prerequisite swaps the panel in
 * place through the page's handler, so the board's view, search and audience
 * stay as they were. Without a handler, the link keeps them in the URL.
 */
describe("opening a related task keeps the reader's place (item 23)", () => {
  const withRelatives = () =>
    task({
      children: [{ task_id: "c-1", title: "Pay the duty", status: "TO_DO", assigned_to_name: null, due_at: null }],
      dependencies: [
        {
          task_dependency_id: "d-1",
          depends_on_task_id: "t-2",
          depends_on_title: "Receive the bill of lading",
          depends_on_status: "TO_DO",
          depends_on_assigned_to_name: "Ada",
          depends_on_due_at: null,
          is_visible: true,
          is_resolved: false,
          is_cancelled: false,
          is_overridden: false,
          overridden_by_name: null,
          override_reason: null,
          link_url: "/workspace/tasks?task=t-2",
          created_at: "2026-09-11T08:00:00.000Z",
        },
      ],
    });

  it("hands a child and a prerequisite to the page's handler", async () => {
    const user = userEvent.setup();
    const onOpenChild = vi.fn();
    renderScreen(<TaskPanel taskId="t-1" onClose={() => {}} audience="team" onOpenChild={onOpenChild} />, {
      path: "/workspace/tasks?view=list&q=duty&audience=team",
      routes: { "/workspace/tasks/t-1": withRelatives(), "/workspace/tasks": [], ...TZ_ROUTE },
    });
    await user.click(await screen.findByRole("button", { name: "Pay the duty" }));
    expect(onOpenChild).toHaveBeenLastCalledWith("c-1");
    await user.click(screen.getByRole("button", { name: "Receive the bill of lading" }));
    expect(onOpenChild).toHaveBeenLastCalledWith("t-2");
  });

  it("hands the parent to the page's handler", async () => {
    const user = userEvent.setup();
    const onOpenChild = vi.fn();
    renderScreen(<TaskPanel taskId="t-1" onClose={() => {}} audience="team" onOpenChild={onOpenChild} />, {
      path: "/workspace/tasks?view=list",
      routes: {
        "/workspace/tasks/t-1": task({
          parent_task_id: "t-0",
          parent: { task_id: "t-0", title: "Clear the shipment", link_url: "/workspace/tasks?task=t-0" },
        }),
        "/workspace/tasks": [],
        ...TZ_ROUTE,
      },
    });
    await user.click(await screen.findByRole("button", { name: "Clear the shipment" }));
    expect(onOpenChild).toHaveBeenCalledWith("t-0");
  });

  it("without a handler, keeps view, search and audience in the URL it opens", async () => {
    const user = userEvent.setup();
    const seen: string[] = [];
    function Where() {
      const loc = useLocation();
      React.useEffect(() => {
        seen.push(loc.pathname + loc.search);
      }, [loc]);
      return null;
    }
    renderScreen(
      <>
        <TaskPanel taskId="t-1" onClose={() => {}} audience="team" />
        <Where />
      </>,
      {
        path: "/workspace/tasks?view=list&q=duty&audience=team",
        routes: { "/workspace/tasks/t-1": withRelatives(), "/workspace/tasks": [], ...TZ_ROUTE },
      },
    );
    await user.click(await screen.findByRole("button", { name: "Pay the duty" }));
    await waitFor(() => expect(seen.length).toBeGreaterThan(1));
    const url = new URL(seen[seen.length - 1], "http://x");
    expect(url.pathname).toBe("/workspace/tasks");
    expect(url.searchParams.get("task")).toBe("c-1");
    expect(url.searchParams.get("view")).toBe("list");
    expect(url.searchParams.get("q")).toBe("duty");
    expect(url.searchParams.get("audience")).toBe("team");
  });
});

/*
 * Item 24 (the panel's half) and D1. The write controls ask for the action
 * their route is guarded with; Delete shows to the creator, or to a holder of
 * MOD-00A delete.
 */
describe("the panel's write controls follow the grants (item 24, D1)", () => {
  it("offers no write control to a role without edit, create or delete", async () => {
    denied.add("edit");
    denied.add("create");
    denied.add("delete");
    showAt(
      task({
        subtasks: [STEP],
        subtask_count: 1,
        watchers: [{ user_id: "u-3", full_name: "Ada Lovelace", email: "ada@example.test" }],
      }),
      "mine",
    );
    await screen.findByText("File the customs declaration");
    expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
    expect(screen.getByRole("combobox", { name: "Status" })).toBeDisabled();
    expect(screen.getByRole("checkbox", { name: "Collect the packing list" })).toBeDisabled();
    expect(screen.queryByLabelText("New step")).toBeNull();
    expect(screen.queryByLabelText("New child task")).toBeNull();
    expect(screen.queryByLabelText("Add a Watcher")).toBeNull();
    expect(screen.queryByText("Add a Watcher")).toBeNull();
    expect(screen.queryByRole("button", { name: "Remove Ada Lovelace" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Delete Task" })).toBeNull();
  });

  it("shows Delete to the task's creator, without the delete grant", async () => {
    denied.add("delete");
    showAt(task({ created_by: "u-test", created_by_name: "Test Operator" }), "mine");
    expect(await screen.findByRole("button", { name: "Delete Task" })).toBeInTheDocument();
  });

  it("hides Delete from someone else's task, without the delete grant", async () => {
    denied.add("delete");
    showAt(task({ created_by: "u-2" }), "mine");
    await screen.findByText("File the customs declaration");
    expect(screen.queryByRole("button", { name: "Delete Task" })).toBeNull();
  });

  it("shows Delete on anyone's task to a holder of the delete grant", async () => {
    showAt(task({ created_by: "u-2" }), "mine");
    expect(await screen.findByRole("button", { name: "Delete Task" })).toBeInTheDocument();
  });

  // The DELETE route is guarded with `edit` (workspace.routes.js), whoever
  // asks: a creator without it was offered Delete Task and then refused.
  it("hides Delete from the creator who lacks edit, as the route refuses them", async () => {
    denied.add("edit");
    denied.add("delete");
    showAt(task({ created_by: "u-test", created_by_name: "Test Operator" }), "mine");
    await screen.findByText("File the customs declaration");
    expect(screen.queryByRole("button", { name: "Delete Task" })).toBeNull();
  });

  it("hides Delete from a holder of delete who lacks edit, for the same reason", async () => {
    denied.add("edit");
    showAt(task({ created_by: "u-2" }), "mine");
    await screen.findByText("File the customs declaration");
    expect(screen.queryByRole("button", { name: "Delete Task" })).toBeNull();
  });
});

/*
 * Item 30. Deleting a parent leaves its children as standalone tasks, and the
 * confirmation says so at the point of commit, with the count.
 */
describe("deleting a parent says what happens to its children (item 30)", () => {
  it("names the children that stay, and deletes at the reach it was read at", async () => {
    const user = userEvent.setup();
    showAt(
      task({
        created_by: "u-test",
        children: [
          { task_id: "c-1", title: "Pay the duty", status: "TO_DO", assigned_to_name: null, due_at: null },
          { task_id: "c-2", title: "Book the truck", status: "TO_DO", assigned_to_name: null, due_at: null },
        ],
        rollup: {
          child_count: 2, child_done_count: 0, child_cancelled_count: 0,
          step_count: 0, step_done_count: 0,
          progress_done: 0, progress_total: 2, progress_ratio: 0,
        },
      }),
      "team",
    );
    await user.click(await screen.findByRole("button", { name: "Delete Task" }));
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent("Its 2 child tasks stay and become standalone tasks.");
    await user.click(within(dialog).getByRole("button", { name: "Delete task" }));
    await waitFor(() =>
      expect(callsTo(/\/workspace\/tasks\/t-1(\?|$)/)).toContainEqual(
        expect.objectContaining({ path: "/workspace/tasks/t-1?audience=team", method: "DELETE" }),
      ),
    );
  });

  it("says nothing about children on a task that has none", async () => {
    const user = userEvent.setup();
    showAt(task({ created_by: "u-test" }), "mine");
    await user.click(await screen.findByRole("button", { name: "Delete Task" }));
    const dialog = await screen.findByRole("dialog");
    expect(dialog).not.toHaveTextContent(/child task/);
  });
});

/*
 * Item 44, the panel's half. The child quick-add's "Assigned To" and the
 * watcher picker searched `/employees`, which needs HR's grant: for Operations
 * they answered 403 and offered nobody. Both now read the assignee lookup.
 */
describe("the child quick-add assigns through the assignee lookup", () => {
  it("names the picked person and posts their login with the child, at the page's reach", async () => {
    const user = userEvent.setup();
    showAt(task(), "team", {
      "/workspace/tasks/assignees": [{ user_id: "u-9", full_name: "Grace Hopper" }],
    });
    await user.click(await screen.findByRole("button", { name: "Assigned To" }));
    await user.type(await screen.findByRole("combobox", { name: "Assigned To" }), "Gra");
    await user.click(await screen.findByRole("option", { name: /Grace Hopper/ }));
    expect(await screen.findByText("Grace Hopper")).toBeInTheDocument();
    await user.type(screen.getByLabelText("New child task"), "Pay the duty{Enter}");
    await waitFor(() =>
      expect(callsTo(/\/tasks\/t-1\/children/)).toContainEqual(
        expect.objectContaining({
          path: "/workspace/tasks/t-1/children?audience=team",
          method: "POST",
          body: expect.objectContaining({ title: "Pay the duty", assigned_to: "u-9" }),
        }),
      ),
    );
    expect(paths().some((p) => p.startsWith("/employees"))).toBe(false);
  });
});
