/**
 * One task, in full — the detail panel beside the board or under a phone sheet.
 *
 * ── THE LINK IS THE POINT ──────────────────────────────────────────────────
 *
 * When a task is ABOUT something (`entity_type` + `entity_id`), the panel shows
 * a button that opens that record. The path is derived server-side on every
 * read by the shared entity-route map, so a task written before a route existed
 * gains its link the day the route lands, and the bell and this panel cannot
 * disagree about where the record is.
 *
 * A task with no entity is not an error and does not render a dead button: it
 * is a note, and the honest UI simply has nothing to open.
 *
 * ── SUBTASKS ARE CHECKABLE IN PLACE ────────────────────────────────────────
 *
 * Ticking a step is the most frequent thing anybody does to a task, so it is
 * one click here rather than an edit form. The count in the header (`3/5`) is
 * the progress read; the checkboxes are the write.
 */
import { useCan, useCanOpenRoute } from "@/lib/route-access";
import * as React from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { leadDoneUrl } from "../lead-step";
import { Panel } from "@/components/ui/panel";
import { Pill } from "@/components/ui/pill";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { InfoHint } from "@/components/ui/info-hint";
import { Input } from "@/components/ui/input";
import { DateField } from "@/components/ui/date-field";
import { DateTimeField } from "@/components/ui/datetime-field";
import { LoadingRow } from "@/components/ui/states";
import { Callout } from "@/components/ui/callout";
import { AssigneePicker } from "../assignee-picker";
import { assigneeLabel } from "../assignees";
import { Textarea } from "@/components/ui/textarea";
import { Select, type SelectOption } from "@/components/ui/select";
import { ScreenError } from "@/components/connection/screen-error";
import { useConfirm } from "@/components/ui/use-confirm";
import { useToast } from "@/components/ui/toast";
import { useAuth } from "@/app/auth/auth-context";
import { errMsg } from "@/lib/use-resource";
import { takeRefused, useTakeTask } from "@/lib/task-take";
import { dateTimeFmt, fmtRelative } from "@/lib/format";
import { tn, tr, trc, tv } from "@/lib/i18n";
import { tenantWallInput } from "../time";
import type { Audience, Dependency, Subtask, Task, TaskMilestone } from "../api";
import { BOARD_COLUMNS } from "../api";
import {
  useAddChildTask,
  useAddDependency,
  useAddSubtask,
  useAddWatcher,
  useDeleteSubtask,
  useDeleteTask,
  useMoveTask,
  useOverrideDependency,
  usePingTask,
  useRemoveDependency,
  useRemoveWatcher,
  useSetSubtaskDeadline,
  useTask,
  useTaskListPaged,
  useToggleSubtask,
  useWorkspaceContext,
} from "../hooks";
import { PRIORITY_LABEL, PRIORITY_TONE, STATUS_LABEL, STATUS_TONE, recordType, stageName } from "../labels";
import { usePrompt } from "@/components/ui/use-prompt";
import { workspaceTask } from "@shared";
import { TaskDialog } from "./task-dialog";
import { BlockageSection } from "./task-blockage";
import { NotesSection } from "./task-notes";
import { NoteBox } from "@/components/note-box";

/**
 * The stages a task is on, for the panel's list. The set when the read
 * carries one; 13920's single projected stage for a payload older than the
 * set, so nothing that used to show a stage stops showing it.
 */
function stagesOf(task: Task): TaskMilestone[] {
  if (task.milestones?.length) return task.milestones;
  if (task.milestone_label) {
    return [{
      milestone_instance_id: task.milestone_instance_id ?? "first",
      label: task.milestone_label,
      label_en: task.milestone_label_en ?? null,
      stage_seq: null,
      status: null,
    }];
  }
  return [];
}

/**
 * The status picker's options — the board's four columns plus the one state
 * that is not a column. Each option wears the tone the module maps to it
 * (`STATUS_TONE`), so the closed trigger, the open list and the pills row
 * above all draw one state in one colour: a status that read "In progress"
 * blue in the row and amber in the picker would be two facts, not one.
 */
const statusOptions = (): SelectOption[] =>
  [...BOARD_COLUMNS, "CANCELLED" as const].map((s) => ({
    value: s,
    text: tr(STATUS_LABEL[s]),
    label: <Pill tone={STATUS_TONE[s]}>{tr(STATUS_LABEL[s])}</Pill>,
  }));

/** Everybody by name, up to six; then how many more. */
function namesOf(names: (string | null)[]): string {
  const said = names.slice(0, 6).map((n) => n || tr("Unnamed user")).join(", ");
  return names.length > 6 ? tv("{{names}} and {{n}} more", { names: said, n: names.length - 6 }) : said;
}

export function TaskPanel({
  taskId,
  onClose,
  /** The reach the list or board was rendered at — see `useTask` (B-03). */
  audience,
  /** Open a child in the same pane. Optional: the sheet on a phone has no
   *  second pane to open it into, and a missing handler simply falls back to
   *  the canonical link. */
  onOpenChild,
}: {
  taskId: string;
  onClose: () => void;
  audience?: Audience;
  onOpenChild?: (taskId: string) => void;
}) {
  const navigate = useNavigate();
  const canOpen = useCanOpenRoute();
  // The write controls ask for the action their route is guarded with
  // (workspace.routes.js): steps, watchers, holds and the status are `edit`,
  // a child task is `create`. Delete is the creator's, or `delete` (D1).
  const can = useCan("MOD-00A");
  const { user } = useAuth();
  const toast = useToast();
  const [confirm, confirmDialog] = useConfirm();
  const [prompt, promptDialog] = usePrompt();
  const timeZone = useWorkspaceContext().data?.timeZone;
  const openTask = useOpenTask(onOpenChild);
  const q = useTask(taskId, audience);
  const toggle = useToggleSubtask();
  const move = useMoveTask();
  const take = useTakeTask();
  const addStep = useAddSubtask();
  const del = useDeleteTask();
  const delStep = useDeleteSubtask();
  const setStepDeadline = useSetSubtaskDeadline();
  const [editing, setEditing] = React.useState(false);
  const [draft, setDraft] = React.useState("");
  const [draftDue, setDraftDue] = React.useState("");

  const task = q.data;

  async function removeTask() {
    if (!task) return;
    const childCount = task.rollup?.child_count ?? task.children?.length ?? 0;
    const ok = await confirm({
      title: tr("Delete this task for ever?"),
      body: [
        tv("“{{title}}” will be removed from your workspace. Its steps go with it.", { title: task.title }),
        childCount > 0
          ? tn(
              childCount,
              "Its child task stays and becomes a standalone task.",
              "Its {{n}} child tasks stay and become standalone tasks.",
            )
          : "",
      ].filter(Boolean).join(" "),
      confirmLabel: tr("Delete task"),
      cancelLabel: trc("Keep it", "task"),
      destructive: true,
    });
    if (!ok) return;
    try {
      await del.mutateAsync({ id: task.task_id, audience });
      toast.success(tr("Task deleted"));
      onClose();
    } catch (err) {
      toast.error(errMsg(err));
    }
  }

  /**
   * Move it. Finishing a task somebody else gave asks, once, what was done:
   * they read it in the message that tells them (LED-09). It may stay empty.
   */
  async function changeStatus(status: Task["status"]) {
    if (!task) return;
    const me = user?.user_id;
    // One Praxis gave out: nobody is told, and the line stays on the task for the team.
    const auto = Boolean(task.auto_kind);
    const mineToFinish = auto
      ? !task.assigned_to || task.assigned_to === me
      : task.assigned_to === me && (task.assigned_by ?? task.created_by) !== me;
    let note: string | null = null;
    // Not for one that is blocked: the server is about to refuse it.
    if (status === "DONE" && mineToFinish && !task.is_blocked) {
      note = await prompt({
        title: tr("Mark This Task as Done?"),
        label: tr("What Was Done"),
        hint: auto
          ? tr("It stays on the task, for your colleagues to read. You can leave it empty.")
          : tr("Whoever gave you the task reads this. You can leave it empty."),
        box: (box) => <NoteBox {...box} on={task.is_personal ? null : "task"} multiline rows={4} placeholder="" />,
        optional: true,
        validate: (v) => (v.trim().length > workspaceTask.NOTE_MAX ? tv("At most {{n}} characters.", { n: workspaceTask.NOTE_MAX }) : null),
        confirmLabel: tr("Mark as Done"),
      });
      if (note === null) return;
    }
    try {
      await move.mutateAsync({ id: task.task_id, status, audience, note: note || undefined });
    } catch (err) {
      // A refused move (a blocked task being marked done) must leave the picker
      // where it was, which it does: the value is the server's task, and
      // nothing local was changed.
      toast.error(errMsg(err));
    }
  }

  async function takeIt() {
    if (!task) return;
    try {
      await take.mutateAsync({ id: task.task_id, audience });
      toast.success(tr("This task is yours"));
    } catch (err) {
      toast.error(takeRefused(err));
    }
  }

  async function submitStep() {
    const title = draft.trim();
    if (!title || !task) return;
    try {
      await addStep.mutateAsync({ taskId: task.task_id, title, dueAt: draftDue || null, audience });
      setDraft("");
      setDraftDue("");
    } catch (err) {
      toast.error(errMsg(err));
    }
  }

  if (q.isLoading) {
    return (
      <Panel title={tr("Task")}>
        <LoadingRow label={tr("Loading task…")} />
      </Panel>
    );
  }

  if (q.error || !task) {
    // `message` is required and a hook's `error` is null while loading, so the
    // fallback is the thing that is actually true: the task could not be read.
    return <ScreenError message={q.error?.message ?? tr("This task could not be loaded.")} what={tr("This task")} onRetry={() => void q.refetch()} />;
  }

  const overdue =
    task.due_at && task.status !== "DONE" && task.status !== "CANCELLED" && new Date(task.due_at) < new Date();
  const mayEdit = can("edit");
  const asked = task.asked ?? [];
  const open = task.status !== "DONE" && task.status !== "CANCELLED";
  const mayTake = mayEdit && open && !task.assigned_to && asked.some((p) => p.user_id === user?.user_id);
  // D1: the creator, or a holder of MOD-00A delete. The DELETE route is
  // guarded with `edit` for both (the controller reads the delete grant
  // itself), so without edit Delete Task was offered and then refused.
  const mayDelete = mayEdit && (can("delete") || (!!user?.user_id && task.created_by === user.user_id));

  return (
    <>
      {confirmDialog}
      {promptDialog}
      <Panel
        title={task.title}
        subtitle={
          task.auto_kind
            ? tv("Added automatically {{when}}", { when: fmtRelative(task.created_at) })
            : task.created_by_name
            ? tv("Added {{when}} by {{name}}", { when: fmtRelative(task.created_at), name: task.created_by_name })
            : tv("Added {{when}}", { when: fmtRelative(task.created_at) })
        }
        action={
          <div className="flex gap-1.5">
            {mayEdit && (
              <Button size="sm" variant="outline" onClick={() => setEditing(true)}>
                {tr("Edit")}
              </Button>
            )}
            <Button size="sm" variant="ghost" onClick={onClose} aria-label={tr("Close task")}>
              {tr("Close")}
            </Button>
          </div>
        }
      >
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-1.5">
            <Pill tone={PRIORITY_TONE[task.priority]}>{tr(PRIORITY_LABEL[task.priority])}</Pill>
            {/* The module's tone map, not an inline guess: this is the same
                pill the status picker below draws when closed, and the two
                must agree about what the current state looks like. */}
            <Pill tone={STATUS_TONE[task.status]}>{tr(STATUS_LABEL[task.status])}</Pill>
            {task.is_personal && <Pill tone="mute">{tr("Personal")}</Pill>}
            {overdue && <Pill tone="bad">{tr("Overdue")}</Pill>}
            {task.is_blocked && <Pill tone="warn">{trc("Blocked", "task")}</Pill>}
          </div>

          {/* Asked of a team: the one thing to do with it is to say "I have it". */}
          {mayTake && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border px-3 py-2">
              <p className="min-w-0 text-sm">{tr("Nobody has this task yet. The first to take it has it.")}</p>
              <Button size="sm" loading={take.isPending} onClick={() => void takeIt()}>
                {tr("Take It")}
              </Button>
            </div>
          )}

          {/*
            BLOCKED IS SAID FIRST, BECAUSE IT CHANGES WHAT THE READER SHOULD DO.

            A task waiting on something else is not "in progress with a note";
            it is work that cannot finish yet, and burying that under the
            description means somebody starts it and discovers why in an hour.
          */}
          {task.is_blocked && (
            <Callout tone="warn">
              {/* A hold and a prerequisite are different remedies (resolve the
                  hold vs. chase the prerequisite), so the callout names whichever
                  is true — and both, when both are. */}
              {task.blockage &&
                tv(
                  "Blocked by a registered hold: “{{note}}”. It cannot be marked done until the hold is resolved under Blockages below. Resolving it moves the due date by the blocked time.",
                  { note: task.blockage.note },
                )}
              {task.blockage && (task.blocking_count ?? 0) > 0 && " "}
              {(task.blocking_count ?? 0) > 0 &&
                tn(
                  task.blocking_count ?? 0,
                  "Waiting on 1 task that is not finished. It cannot be marked done until it is, or the dependency is overridden below.",
                  "Waiting on {{n}} tasks that are not finished. It cannot be marked done until they are, or the dependency is overridden below.",
                )}
            </Callout>
          )}

          {/* The parent, when this task is somebody's child. A child that could
              not name its parent is a fragment: "prepare the declaration" means
              nothing without the file it belongs to. */}
          {task.parent && (
            <p className="text-sm">
              <span className="micro">{tr("Part of")} </span>
              {task.parent.task_id ? (
                <button
                  type="button"
                  className="text-primary-ink underline"
                  onClick={() => openTask(task.parent?.task_id as string)}
                >
                  {task.parent.title}
                </button>
              ) : (
                // The parent exists and is not this reader's to see. Said
                // plainly rather than hidden, so the task does not look orphaned.
                <span className="text-muted-foreground">{tr(task.parent.title)}</span>
              )}
            </p>
          )}

          {/* THE record link. Derived, so it appears for tasks written before
              the route existed and disappears for a type nothing maps yet. */}
          {task.has_link && task.link_url && canOpen(task.link_url) && (
            <Button variant="outline" onClick={() => navigate(task.link_url as string)}>
              {task.entity_label ? tv("Open {{record}}", { record: recordType(task.entity_label) }) : tr("Open the record")}
            </Button>
          )}

          {/* The operations file this work is on (13920), and the stage when it
              is narrower than the file. A separate block from the record link
              above, because they answer different questions — that one is what
              the task POINTS AT, this is the shipment the work is happening
              inside, and a task can carry both. The button goes to the file's
              own Tasks tab rather than its Details, so the reader lands where
              the rest of this file's work is. */}
          {task.dossier_id && (
            <div className="rounded-md border px-3 py-2">
              <p className="micro mb-1">{tr("Operations File")}</p>
              <p className="text-sm">
                <span className="num font-medium">{task.dossier_ref ?? tr("Linked file")}</span>
                {task.dossier_client_name && (
                  <span className="text-muted-foreground"> · {task.dossier_client_name}</span>
                )}
              </p>
              {/* Every stage the work is on, in chain order (13950) — the
                  panel has the width the card chip does not. */}
              {stagesOf(task).length > 0 && (
                <ul className="mt-1 flex flex-wrap gap-1" aria-label={tr("Milestones")}>
                  {stagesOf(task).map((m) => (
                    <li key={m.milestone_instance_id}>
                      {/* The stage in the reader's language: the chain's own name
                          is French, and the English app printed it as such
                          (QA-3, 08/12/2026). */}
                      <Pill tone={String(m.status || "").toUpperCase() === "DONE" ? "ok" : "mute"}>
                        {stageName(m.label, m.label_en)}
                      </Pill>
                    </li>
                  ))}
                </ul>
              )}
              {canOpen("/operations/files") && (
                <Button
                  variant="outline"
                  size="sm"
                  className="mt-2"
                  onClick={() => navigate(`/operations/files/${task.dossier_id}?tab=tasks`)}
                >
                  {tr("Open the file")}
                </Button>
              )}
            </div>
          )}

          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
            <dt className="micro">{tr("Status")}</dt>
            <dd>
              {/* A picker rather than a read-out: changing status is the most
                  common edit and should not need the form. */}
              {/*
                THE status path, and the same one the board drags through.

                This used to be a generic PATCH, so moving a task from here
                wrote `task.updated` while the identical move from the board
                wrote `task.status_changed` — one user action, two histories,
                and an audit trail that could not answer when a task moved
                (B-04). `useMoveTask` is the transition endpoint; the server
                also splits a status out of the edit dialog's PATCH and replays
                it here, so all five gestures now end in one place.
              */}
              <Select
                className="h-8"
                value={task.status}
                aria-label={tr("Status")}
                disabled={!mayEdit}
                options={statusOptions()}
                onValueChange={(v) => {
                  // A lead's step is completed on the lead (lead-step.ts).
                  const done = leadDoneUrl(task, v);
                  if (done) return navigate(done);
                  return void changeStatus(v as typeof task.status);
                }}
              />
            </dd>

            <dt className="micro">{tr("Due")}</dt>
            <dd className={overdue ? "text-destructive" : undefined}>
              {task.due_at ? dateTimeFmt(task.due_at, timeZone) : tr("No deadline")}
            </dd>

            <dt className="micro">{trc("Assigned", "task")}</dt>
            <dd>{task.assigned_to_name ?? trc("Nobody yet", "task")}</dd>

            {asked.length > 1 && (
              <>
                <dt className="micro">{trc("Sent To", "task")}</dt>
                <dd>{namesOf(asked.map((p) => p.name))}</dd>
              </>
            )}

            {task.remind_at && (
              <>
                <dt className="micro">{tr("Reminder")}</dt>
                <dd>{dateTimeFmt(task.remind_at, timeZone)}</dd>
              </>
            )}
          </dl>

          {task.description && (
            <p className="whitespace-pre-wrap text-sm text-muted-foreground">{task.description}</p>
          )}

          <NotesSection task={task} audience={audience} readOnly={!mayEdit} timeZone={timeZone} />

          <section aria-label={tr("Steps")}>
            <h3 className="mb-2 text-sm font-medium">
              {tr("Steps")}
              {task.subtask_count > 0 && (
                <span className="num ml-1.5 micro">
                  {task.subtask_done_count}/{task.subtask_count}
                </span>
              )}
            </h3>

            {task.subtasks && task.subtasks.length > 0 ? (
              <ul className="space-y-1.5">
                {task.subtasks.map((s) => (
                  <SubtaskRow
                    key={s.task_subtask_id}
                    subtask={s}
                    timeZone={timeZone}
                    readOnly={!mayEdit}
                    onToggle={(checked) =>
                      void toggle
                        .mutateAsync({ taskId: task.task_id, subtaskId: s.task_subtask_id, isDone: checked, audience })
                        .catch((err) => toast.error(errMsg(err)))
                    }
                    onSetDeadline={(wall) =>
                      void setStepDeadline
                        .mutateAsync({ taskId: task.task_id, subtaskId: s.task_subtask_id, dueAt: wall, audience })
                        .catch((err) => toast.error(errMsg(err)))
                    }
                    onRemove={() =>
                      void delStep
                        .mutateAsync({ taskId: task.task_id, subtaskId: s.task_subtask_id, audience })
                        .catch((err) => toast.error(errMsg(err)))
                    }
                  />
                ))}
              </ul>
            ) : (
              <p className="micro">{tr("No steps yet.")}</p>
            )}

            {/* A step can be added with its own deadline, to the minute (B-18):
                the "milestones with their own dates" the calendar then shows
                alongside the task. The value goes up as a zoneless wall time
                and the server reads it on the tenant's clock. */}
            {mayEdit && (
            <div className="mt-2 space-y-2">
              <div className="flex gap-2">
                <Input
                  value={draft}
                  placeholder={tr("Add a step")}
                  aria-label={tr("New step")}
                  onChange={(e) => setDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      void submitStep();
                    }
                    if (e.key === "Escape") {
                      setDraft("");
                      setDraftDue("");
                    }
                  }}
                />
                <Button size="sm" variant="outline" onClick={() => void submitStep()} disabled={!draft.trim()}>
                  {tr("Add")}
                </Button>
              </div>
              <div className="flex items-center gap-2">
                <span className="micro shrink-0">{tr("Due (optional)")}</span>
                <DateTimeField
                  value={draftDue}
                  onChange={setDraftDue}
                  aria-label={tr("New step deadline")}
                  className="max-w-[13rem]"
                />
              </div>
            </div>
            )}
          </section>

{/* ── children ─────────────────────────────────────────────────── */}
          {!task.parent_task_id && (
            <ChildTasksSection task={task} audience={audience} onOpenChild={openTask} timeZone={timeZone} />
          )}

          {/* ── blockages (13975) ──────────────────────────────────────────
              Beside the dependency section, not inside it: a hold on the work
              ("customs' network is down") is not an edge in the task graph,
              and hiding it under "dependencies" would teach people to look
              for a prerequisite task that does not exist. */}
          <BlockageSection task={task} audience={audience} readOnly={!mayEdit} timeZone={timeZone} />

          {/* ── dependencies ─────────────────────────────────────────────── */}
          <DependenciesSection task={task} audience={audience} readOnly={!mayEdit} onOpenTask={openTask} />

          {/* ── watchers and pings ───────────────────────────────────────── */}
          <CollaborationSection task={task} audience={audience} readOnly={!mayEdit} />

          {/* The creator may delete their own task; anyone else needs the
              delete grant (D1). The server asks the same question. */}
          {mayDelete && (
            <div className="border-t pt-3">
              <Button size="sm" variant="destructive" onClick={() => void removeTask()}>
                {tr("Delete Task")}
              </Button>
            </div>
          )}
        </div>
      </Panel>

      <TaskDialog open={editing} onClose={() => setEditing(false)} task={task} audience={audience} />
    </>
  );
}

/**
 * Open another task (a child, the parent, a prerequisite) without losing the
 * reader's place. The page's own handler swaps the panel in place; without
 * one, the link keeps the current view, search and audience in the URL rather
 * than resetting them to a fresh board (audit item 23).
 */
function useOpenTask(onOpen?: (taskId: string) => void) {
  const navigate = useNavigate();
  const location = useLocation();
  return React.useCallback(
    (taskId: string) => {
      if (!taskId) return;
      if (onOpen) return onOpen(taskId);
      const next = new URLSearchParams(location.pathname === "/workspace/tasks" ? location.search : "");
      next.set("task", taskId);
      navigate(`/workspace/tasks?${next.toString()}`);
    },
    [onOpen, navigate, location.pathname, location.search],
  );
}

/* ── children ─────────────────────────────────────────────────────────────── */

/**
 * A parent's separately-assigned child tasks, and the two ways to add one.
 *
 * ── WHY BOTH AN INLINE ROW AND THE FULL FORM ───────────────────────────────
 *
 * Splitting a file's work is a burst activity: a manager sits down and writes
 * six children in a minute. A dialog per child turns that into six open-fill-
 * save cycles and the sixth never gets written. So the common case — a title,
 * an owner, a date — is one row that stays focused after it saves.
 *
 * The full form still exists beside it, because a child that needs notes, a
 * priority, a reminder or its own checklist is a real case and the inline row
 * would have to grow into the dialog to serve it. Two entry points, ONE
 * endpoint underneath, so they cannot drift.
 *
 * ── WHAT A CHILD INHERITS ──────────────────────────────────────────────────
 *
 * The parent's operations-file link, by default — that is the whole point of
 * breaking a file's work up, and re-picking the same dossier six times is how
 * half the children end up unlinked. Not the assignee (a child exists to be
 * given to somebody else), not the status, and not the recurrence rule.
 */
function ChildTasksSection({
  task,
  audience,
  onOpenChild,
  timeZone,
}: {
  task: Task;
  audience?: Audience;
  onOpenChild: (taskId: string) => void;
  timeZone?: string;
}) {
  const can = useCan("MOD-00A");
  const toast = useToast();
  const addChild = useAddChildTask();
  const [title, setTitle] = React.useState("");
  const [dueAt, setDueAt] = React.useState("");
  const [assignedTo, setAssignedTo] = React.useState<string | null>(null);
  const [assignedName, setAssignedName] = React.useState<string | null>(null);
  const [fullFormOpen, setFullFormOpen] = React.useState(false);

  const rollup = task.rollup;
  const children = task.children ?? [];

  async function submit() {
    const trimmed = title.trim();
    if (!trimmed) return;
    try {
      await addChild.mutateAsync({
        parentId: task.task_id,
        input: { title: trimmed, due_at: dueAt || null, assigned_to: assignedTo },
        audience,
      });
      // Only the fields a NEXT child would differ on are cleared. The owner
      // usually stays the same across a burst, and clearing them would make
      // the fast path slower than the dialog it exists to avoid.
      setTitle("");
      setDueAt("");
    } catch (err) {
      toast.error(errMsg(err));
    }
  }

  const hidden = task.hidden_child_count ?? 0;
  return (
    <section aria-label={tr("Child tasks")}>
      <h3 className="mb-2 text-sm font-medium">
        {tr("Child Tasks")}
        {rollup && rollup.child_count > 0 && (
          <span className="num ml-1.5 micro">
            {rollup.child_done_count}/{rollup.child_count}
            {rollup.child_cancelled_count > 0 && `, ${tn(rollup.child_cancelled_count, "1 cancelled", "{{n}} cancelled", "task")}`}
          </span>
        )}
      </h3>

      {children.length > 0 ? (
        // The title owns the first line and wraps; the status, owner and due
        // date sit on the line under it. Sharing one row, those three took the
        // narrow panel's whole width and cut the title to "QA…" (QA-4,
        // 08/12/2026), and the title is the one thing that says which child.
        <ul className="space-y-2">
          {children.map((c) => (
            <li key={c.task_id} className="text-sm">
              <button
                type="button"
                className="block w-full break-words text-left text-primary-ink underline"
                onClick={() => onOpenChild(c.task_id)}
              >
                {c.title}
              </button>
              <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1">
                <Pill tone={c.status === "DONE" ? "ok" : c.status === "CANCELLED" ? "bad" : "blue"}>
                  {tr(STATUS_LABEL[c.status])}
                </Pill>
                <span className="micro">{c.assigned_to_name ?? trc("Nobody yet", "task")}</span>
                {c.due_at && <span className="num text-xs text-muted-foreground">{dateTimeFmt(c.due_at, timeZone)}</span>}
              </div>
            </li>
          ))}
        </ul>
      ) : hidden > 0 ? null : (
        <p className="micro">{tr("No child tasks yet.")}</p>
      )}

      {/* The denominator counts children this reader cannot open too — a
          roll-up that quietly dropped them would read "2 of 2" on a parent
          with three children, which is a lie with a number on it. With none
          the reader CAN open, "No child tasks yet." above it was the same lie
          in words (seen filming My Workspace, 08/12/2026), so it says what there is. */}
      {hidden > 0 && (
        <p className="micro mt-1">
          {children.length > 0
            ? tn(
                hidden,
                "1 more, counted above but not yours to view.",
                "{{n}} more, counted above but not yours to view.",
              )
            : tn(
                hidden,
                "1 child task, counted above but not yours to view.",
                "{{n}} child tasks, counted above but not yours to view.",
              )}
        </p>
      )}

      {can("create") && (
      <div className="mt-2 space-y-2">
        <div className="flex gap-2">
          <Input
            value={title}
            placeholder={tr("Add a child task")}
            aria-label={tr("New child task")}
            onChange={(e) => setTitle(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                void submit();
              }
              if (e.key === "Escape") setTitle("");
            }}
          />
          <Button size="sm" variant="outline" onClick={() => void submit()} disabled={!title.trim()}>
            {tr("Add")}
          </Button>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="micro shrink-0">{tr("Due (optional)")}</span>
          <DateField value={dueAt} onChange={setDueAt} aria-label={tr("New child task deadline")} className="max-w-[10rem]" />
          {assignedTo ? (
            <span className="flex items-center gap-1.5 text-sm">
              <span className="min-w-0 truncate">{assignedName ?? tr("Selected employee")}</span>
              <button
                type="button"
                className="micro text-muted-foreground hover:text-destructive"
                onClick={() => {
                  setAssignedTo(null);
                  setAssignedName(null);
                }}
              >
                {tr("Clear")}
              </button>
            </span>
          ) : (
            <div className="min-w-[12rem] flex-1">
              <AssigneePicker
                id="child-task-assignee"
                label={trc("Assigned To", "task")}
                placeholder={tr("Search staff…")}
                onPick={(a) => {
                  setAssignedTo(a.user_id);
                  setAssignedName(assigneeLabel(a));
                }}
              />
            </div>
          )}
        </div>
        <Button size="sm" variant="ghost" onClick={() => setFullFormOpen(true)}>
          {tr("Add With Notes or Priority")}
        </Button>
      </div>
      )}

      {/* The full form, seeded with the parent so the dialog's own POST carries
          the relationship. One endpoint, two entry points. */}
      <TaskDialog
        open={fullFormOpen}
        onClose={() => setFullFormOpen(false)}
        parent={task}
        audience={audience}
      />
    </section>
  );
}

/* ── dependencies ─────────────────────────────────────────────────────────── */

/**
 * What this task is waiting for.
 *
 * ── AN UNAUTHORISED PREREQUISITE IS SHOWN, NOT HIDDEN ──────────────────────
 *
 * The server sends the edge with its identity replaced: "A task you cannot
 * view", no id, no owner, no link — but it DOES say whether that task is
 * finished, because whether you are blocked is the thing you need and it
 * discloses nothing about what is blocking you. Hiding the row entirely would
 * leave a reader looking at a task marked Blocked with an empty list under it,
 * which reads as a bug and provokes a support ticket.
 *
 * ── CANCELLED STILL BLOCKS ─────────────────────────────────────────────────
 *
 * A prerequisite that was called off did not happen, so it keeps blocking
 * until somebody says "proceed anyway" — a recorded, attributed, reversible
 * act rather than an inference. The row says so and offers the override.
 */
function DependenciesSection({
  task,
  audience,
  readOnly,
  onOpenTask,
}: {
  task: Task;
  audience?: Audience;
  readOnly?: boolean;
  onOpenTask: (taskId: string) => void;
}) {
  const toast = useToast();
  const [confirm, confirmDialog] = useConfirm();
  const add = useAddDependency();
  const remove = useRemoveDependency();
  const override = useOverrideDependency();
  const [picking, setPicking] = React.useState(false);
  const [search, setSearch] = React.useState("");
  const searchRef = React.useRef<HTMLInputElement>(null);

  // Focus moved deliberately rather than with `autoFocus`: the prop fires on
  // mount whatever else is happening, which steals focus from a screen-reader
  // user mid-sentence. Here the field appears BECAUSE the reader asked for it,
  // so following their action with the caret is what they expect.
  React.useEffect(() => {
    if (picking) searchRef.current?.focus();
  }, [picking]);
  const [q, setQ] = React.useState("");

  React.useEffect(() => {
    const t = setTimeout(() => setQ(search.trim()), 250);
    return () => clearTimeout(t);
  }, [search]);

  // Searched through the SAME authorised list endpoint the Tasks list uses, so
  // the picker can only offer prerequisites the caller may already open — the
  // client half of the intersection rule the server enforces anyway.
  const candidates = useTaskListPaged({ q: q || undefined, audience, limit: 10, offset: 0 });
  const deps = task.dependencies ?? [];

  async function addDep(dependsOnTaskId: string) {
    try {
      await add.mutateAsync({ taskId: task.task_id, dependsOnTaskId, audience });
      setPicking(false);
      setSearch("");
    } catch (err) {
      // Cycles, duplicates and self-reference all arrive here as a sentence
      // from the server rather than as a constraint name.
      toast.error(errMsg(err));
    }
  }

  async function toggleOverride(dep: Dependency) {
    if (dep.is_overridden) {
      try {
        await override.mutateAsync({
          taskId: task.task_id,
          dependencyId: dep.task_dependency_id,
          overridden: false,
          audience,
        });
      } catch (err) {
        toast.error(errMsg(err));
      }
      return;
    }
    const ok = await confirm({
      title: tr("Let this task proceed anyway?"),
      body: tv(
        "“{{title}}” has not finished. Overriding records that you decided this work may go ahead regardless, and your name is kept against that decision.",
        { title: prerequisite(dep) },
      ),
      confirmLabel: tr("Override it"),
      cancelLabel: tr("Keep waiting"),
    });
    if (!ok) return;
    try {
      await override.mutateAsync({
        taskId: task.task_id,
        dependencyId: dep.task_dependency_id,
        overridden: true,
        audience,
      });
    } catch (err) {
      toast.error(errMsg(err));
    }
  }

  return (
    <section aria-label={tr("Waiting on")}>
      {confirmDialog}
      <h3 className="mb-2 text-sm font-medium">
        {tr("Waiting On")}
        {task.blocking_count ? <span className="num ml-1.5 micro">{tn(task.blocking_count, "1 unresolved", "{{n}} unresolved")}</span> : null}
      </h3>

      {deps.length > 0 ? (
        <ul className="space-y-1.5">
          {deps.map((d) => (
            <DependencyRow
              key={d.task_dependency_id}
              dependency={d}
              readOnly={readOnly}
              onOpen={onOpenTask}
              onOverride={() => void toggleOverride(d)}
              onRemove={() =>
                void remove
                  .mutateAsync({ taskId: task.task_id, dependencyId: d.task_dependency_id, audience })
                  .catch((err) => toast.error(errMsg(err)))
              }
            />
          ))}
        </ul>
      ) : (
        <p className="micro">{tr("Nothing is holding this task up.")}</p>
      )}

      {readOnly ? null : picking ? (
        <div className="mt-2 space-y-2">
          <Input
            ref={searchRef}
            type="search"
            value={search}
            placeholder={tr("Search a task this one must wait for…")}
            aria-label={tr("Search a task to wait for")}
            onChange={(e) => setSearch(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                setPicking(false);
                setSearch("");
              }
            }}
          />
          <ul className="max-h-48 space-y-1 overflow-y-auto">
            {(candidates.data?.data ?? [])
              // A task cannot wait for itself, and offering the option only to
              // refuse it is a control that exists to fail.
              .filter((c) => c.task_id !== task.task_id)
              .filter((c) => !deps.some((d) => d.depends_on_task_id === c.task_id))
              .map((c) => (
                <li key={c.task_id}>
                  <button
                    type="button"
                    className="w-full truncate rounded-md border px-2 py-1 text-left text-sm hover:border-primary"
                    onClick={() => void addDep(c.task_id)}
                  >
                    {c.title}
                    <span className="micro ml-1.5">{tr(STATUS_LABEL[c.status])}</span>
                  </button>
                </li>
              ))}
            {q && (candidates.data?.data ?? []).length === 0 && (
              <li className="micro">{tr("No task matches that.")}</li>
            )}
          </ul>
          <Button size="sm" variant="ghost" onClick={() => setPicking(false)}>
            {tr("Cancel")}
          </Button>
        </div>
      ) : (
        <Button size="sm" variant="outline" className="mt-2" onClick={() => setPicking(true)}>
          {tr("Add a dependency")}
        </Button>
      )}
    </section>
  );
}

/** What the task waits for. One the reader may not open comes from the server as
 *  a sentence, "A task you cannot view", which is said in their language. */
const prerequisite = (d: Dependency) => (d.is_visible ? d.depends_on_title : tr(d.depends_on_title));

function DependencyRow({
  dependency,
  readOnly,
  onOpen,
  onOverride,
  onRemove,
}: {
  dependency: Dependency;
  readOnly?: boolean;
  onOpen: (taskId: string) => void;
  onOverride: () => void;
  onRemove: () => void;
}) {
  const blocking = !dependency.is_resolved && !dependency.is_overridden;
  return (
    <li className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
      {/* On a line of its own: beside its state and its two actions, three letters of it were left. */}
      {dependency.is_visible && dependency.depends_on_task_id ? (
        <button
          type="button"
          className="w-full min-w-0 truncate text-left text-primary-ink underline"
          onClick={() => onOpen(dependency.depends_on_task_id as string)}
        >
          {prerequisite(dependency)}
        </button>
      ) : (
        // No link, no id, no owner — and said as a sentence rather than left
        // as a blank row that reads as a loading failure.
        <span className="w-full min-w-0 truncate text-muted-foreground">
          {prerequisite(dependency)}
        </span>
      )}

      {dependency.is_resolved ? (
        <Pill tone="ok">{tr("Done")}</Pill>
      ) : dependency.is_overridden ? (
        <Pill tone="mute">{trc("Overridden", "dependency")}</Pill>
      ) : dependency.is_cancelled ? (
        // The one case worth its own words: cancelled is not finished, and a
        // reader who sees "Cancelled" beside a blocked task needs to know that
        // is why they are still waiting.
        <Pill tone="bad">{tr("Cancelled, still blocking")}</Pill>
      ) : (
        <Pill tone="warn">{tr(dependency.depends_on_status ? STATUS_LABEL[dependency.depends_on_status] : "Not finished")}</Pill>
      )}

      {!readOnly && (
      <div className="ml-auto flex shrink-0 items-center gap-2">
        {(blocking || dependency.is_overridden) && (
          <button type="button" className="micro text-muted-foreground hover:text-primary-ink" onClick={onOverride}>
            {dependency.is_overridden ? tr("Withdraw override") : trc("Override", "dependency")}
          </button>
        )}
        <button type="button" className="micro text-muted-foreground hover:text-destructive" onClick={onRemove}>
          {trc("Remove", "list")}
        </button>
      </div>
      )}

      {dependency.is_overridden && (
        <p className="micro w-full">
          {dependency.overridden_by_name
            ? tv("Overridden by {{name}}", { name: dependency.overridden_by_name })
            : trc("Overridden", "dependency")}
          {dependency.override_reason ? `: ${dependency.override_reason}` : ""}.
        </p>
      )}
    </li>
  );
}

/* ── watchers and pings ───────────────────────────────────────────────────── */

/**
 * Who else hears about this task, and how to nudge them.
 *
 * ── A PING IS NOT A MESSAGE CHANNEL ────────────────────────────────────────
 *
 * It can only reach people already connected to the task — its assignee, its
 * creator, or a watcher. Widening it to "any user" would bolt an unaudited
 * messaging surface onto a to-do list and route around Smart Comms entirely.
 * Bringing somebody new into the conversation is therefore an explicit act
 * (add them as a watcher), which is visible on the task rather than invisible
 * in a delivery log. The server enforces this; the UI simply does not offer
 * the alternative.
 */
/**
 * Who a ping from here would reach — the same set the server's `recipientsOf`
 * allows: the task's author, its assignee and its watchers, deduplicated,
 * minus the person about to click. Never anyone else, never the sender.
 *
 * Computed on the client ONLY to say it before the click; the server recomputes
 * the set from the database and remains the enforcer, so a stale name here can
 * never widen who a ping actually reaches.
 */
function pingRecipientsOf(task: Task, me: string | null | undefined) {
  const byId = new Map<string, { user_id: string; name: string; roles: string[] }>();
  const add = (userId: string | null | undefined, name: string | null, role: string) => {
    if (!userId || userId === me) return;
    const existing = byId.get(userId);
    if (existing) {
      if (!existing.roles.includes(role)) existing.roles.push(role);
    } else {
      byId.set(userId, { user_id: userId, name: name?.trim() || tr("A colleague"), roles: [role] });
    }
  };
  add(task.created_by, task.created_by_name, "Creator");
  add(task.assigned_to, task.assigned_to_name, "Assignee");
  for (const w of task.watchers ?? []) add(w.user_id, w.full_name || w.email, "Watcher");
  return [...byId.values()];
}

/** True when the reader is the author, the assignee or a watcher. With no ping
 *  recipients, that means the task has somebody on it and it is the one person
 *  a ping always skips. */
function readerIsOnIt(task: Task, me: string | null | undefined): boolean {
  if (!me) return false;
  return (
    task.created_by === me ||
    task.assigned_to === me ||
    (task.watchers ?? []).some((w) => w.user_id === me)
  );
}

function CollaborationSection({
  task,
  audience,
  readOnly,
}: {
  task: Task;
  audience?: Audience;
  readOnly?: boolean;
}) {
  const toast = useToast();
  const { user } = useAuth();
  const addWatcher = useAddWatcher();
  const removeWatcher = useRemoveWatcher();
  const ping = usePingTask();
  const [message, setMessage] = React.useState("");
  const [composing, setComposing] = React.useState(false);

  const watchers = task.watchers ?? [];
  const recipients = React.useMemo(
    () => pingRecipientsOf(task, user?.user_id),
    [task, user?.user_id],
  );

  async function send() {
    try {
      const result = await ping.mutateAsync({
        taskId: task.task_id,
        message: message.trim() || null,
        audience,
      });
      toast.success(
        tn(result.pinged, "Pinged 1 person", "Pinged {{n}} people"),
      );
      setMessage("");
      setComposing(false);
    } catch (err) {
      toast.error(errMsg(err));
    }
  }

  return (
    <section aria-label={tr("Watching")}>
      <h3 className="mb-2 text-sm font-medium">{tr("Watching")}</h3>
      {watchers.length > 0 ? (
        <ul className="space-y-1">
          {watchers.map((w) => (
            <li key={w.user_id} className="flex items-center gap-2 text-sm">
              <span className="min-w-0 flex-1 truncate">{w.full_name || w.email}</span>
              {/* Removing someone else is "Remove"; taking yourself off is
                  "Stop Watching". The same request, said as what it does. */}
              {!readOnly && (
                <button
                  type="button"
                  className="micro shrink-0 text-muted-foreground hover:text-destructive"
                  aria-label={
                    w.user_id === user?.user_id
                      ? undefined
                      : tv("Remove {{name}}", { name: w.full_name || w.email || tr("watcher") })
                  }
                  onClick={() =>
                    void removeWatcher
                      .mutateAsync({ taskId: task.task_id, userId: w.user_id, audience })
                      .catch((err) => toast.error(errMsg(err)))
                  }
                >
                  {w.user_id === user?.user_id ? tr("Stop Watching") : trc("Remove", "list")}
                </button>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="micro">{tr("Nobody else is following this task.")}</p>
      )}

      {!readOnly && (
      <div className="mt-2">
        {/* The assignee lookup, not `/employees`: that read needs HR's grant,
            so for Operations this box answered 403 and offered nobody (the
            item 44 defect, here as well as in the dialog). A watcher is a
            login, which is exactly what the lookup returns. */}
        <AssigneePicker
          id="task-watcher"
          label={tr("Add a Watcher")}
          placeholder={tr("Search staff…")}
          onPick={(a) => {
            if (watchers.some((w) => w.user_id === a.user_id)) return;
            void addWatcher
              .mutateAsync({ taskId: task.task_id, userId: a.user_id, audience })
              .catch((err) => toast.error(errMsg(err)));
          }}
        />
      </div>
      )}

      {readOnly ? null : composing && recipients.length > 0 ? (
        <div className="mt-2 space-y-2">
          {/* WHO before WHEN: "everyone" was a black box until after the send,
              and the count in the toast is an audit, not a preview. The list
              is the server's own recipient rule, said out loud. */}
          <div>
            <p className="micro">{tr("The ping goes to")}</p>
            <ul className="mt-1 space-y-0.5" aria-label={tr("Who the ping will reach")}>
              {recipients.map((r) => (
                <li key={r.user_id} className="flex items-baseline gap-1.5 text-sm">
                  <span className="min-w-0 truncate">{r.name}</span>
                  <span className="micro shrink-0 text-muted-foreground">
                    {r.roles.map((role) => tr(role)).join(", ")}
                  </span>
                </li>
              ))}
            </ul>
          </div>
          <Textarea
            value={message}
            rows={2}
            maxLength={500}
            aria-label={tr("What to say")}
            placeholder={tr("Any news on this? (optional)")}
            onChange={(e) => setMessage(e.target.value)}
          />
          <div className="flex items-center gap-2">
            <Button size="sm" onClick={() => void send()} disabled={ping.isPending}>
              {tr("Send the ping")}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setComposing(false)}>
              {tr("Cancel")}
            </Button>
            <InfoHint label={tr("About who gets the ping")}>
              {tr("Goes to the assignee, the author and anyone watching. Never to you.")}
            </InfoHint>
          </div>
        </div>
      ) : recipients.length > 0 ? (
        <Button size="sm" variant="outline" className="mt-2" onClick={() => setComposing(true)}>
          {tr("Ping everyone on this task")}
        </Button>
      ) : (
        /* The server refuses this send with a 422 ("nobody to ping"); saying it
           here, on the button, turns an error toast into an explanation. */
        <div className="mt-2">
          <Button size="sm" variant="outline" disabled>
            {tr("Ping everyone on this task")}
          </Button>
          {/* Said as what is true. A task assigned to the reader, or one they
              wrote, HAS somebody on it: them, and a ping skips its sender.
              "Assign the task first" on a task assigned to you read as a bug
              (QA-8, 08/12/2026). */}
          <p className="micro mt-1">
            {readerIsOnIt(task, user?.user_id)
              ? tr("Nobody else is on this task yet: assign it or add a watcher.")
              : tr("Assign the task or add a watcher first.")}
          </p>
        </div>
      )}
    </section>
  );
}

/**
 * One step row: tick it done, see and change its own deadline, remove it.
 *
 * The deadline carries a time of day (B-18) and commits on BLUR rather than
 * on every keystroke: `DateTimeField` emits "" while a value is half-typed, and firing a save on that would clear
 * the step's date the moment the operator started editing it. A local draft
 * held here, re-synced when the stored value changes from a save, keeps the
 * field responsive while only writing a finished value.
 */
function SubtaskRow({
  subtask,
  timeZone,
  readOnly,
  onToggle,
  onSetDeadline,
  onRemove,
}: {
  subtask: Subtask;
  timeZone?: string;
  readOnly?: boolean;
  onToggle: (checked: boolean) => void;
  /** A zoneless `YYYY-MM-DDTHH:mm` on the tenant's wall, or null to clear. */
  onSetDeadline: (wall: string | null) => void;
  onRemove: () => void;
}) {
  // The stored instant shown on the TENANT's wall, not the laptop's, so the
  // value posted back on blur is the same wall time the server reads (B-18).
  const stored = wallInput(subtask.due_at, timeZone);
  const [due, setDue] = React.useState(stored);
  React.useEffect(() => setDue(stored), [stored]);
  const fieldRef = React.useRef<HTMLInputElement>(null);

  const overdue =
    !subtask.is_done && Boolean(subtask.due_at) && new Date(subtask.due_at as string) < new Date();

  return (
    <li className="flex flex-wrap items-center gap-x-2 gap-y-1">
      <Checkbox
        checked={subtask.is_done}
        label={subtask.title}
        onCheckedChange={onToggle}
        disabled={readOnly}
      />
      <div className="ml-auto flex items-center gap-1.5" data-saved-in-place>
        <DateTimeField
          ref={fieldRef}
          value={due}
          disabled={readOnly}
          onChange={(next) => {
            setDue(next);
            // A pick from the calendar does not pass through the text box, so
            // it never blurs it: commit it now. Typing commits on blur.
            if (next && next !== stored && document.activeElement !== fieldRef.current) {
              onSetDeadline(next);
            }
          }}
          onBlur={() => {
            if (due !== stored) onSetDeadline(due || null);
          }}
          aria-label={tv("Deadline for “{{title}}”", { title: subtask.title })}
          className="max-w-[13rem]"
        />
        {overdue && <span className="shrink-0 text-xs text-destructive">{tr("Overdue")}</span>}
        {!readOnly && (
          <button
            type="button"
            className="micro shrink-0 text-muted-foreground hover:text-destructive"
            onClick={onRemove}
          >
            {trc("Remove", "list")}
          </button>
        )}
      </div>
    </li>
  );
}

/** A stored instant back to the field's `YYYY-MM-DDTHH:mm` on the tenant's
 *  clock. Before the zone is known the field stays empty rather than guessing
 *  with the browser's. */
function wallInput(iso: string | null, timeZone?: string): string {
  if (!iso || !timeZone) return "";
  return tenantWallInput(iso, timeZone);
}

/*
 * There is no `TaskPanelEmpty`. There used to be — an `<EmptyState>` for the
 * reserved half of the split — and the reserved half is gone: the detail column
 * exists only while a task is open, so the board has the width rather than a
 * panel explaining that it has nothing to say (tasks-page.tsx).
 */
