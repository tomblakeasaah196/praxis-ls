/**
 * The List view — the board's cap-proof twin (13840).
 *
 * ── WHY THIS EXISTS BESIDE THE KANBAN ──────────────────────────────────────
 *
 * The board endpoint is hard-capped at 200 open rows with no indication anything
 * is missing; past that, four columns of the wrong rows read as the whole truth.
 * The list is the honest shape for "over a hundred tasks": it reads the paginated
 * endpoint, which returns the pre-LIMIT total, and it can be searched, filtered
 * and sorted — the things a board deliberately cannot do.
 *
 * Moving a task here is the same Move menu the board offers, and the row opens
 * the very pane the board opens, so the two views never teach two gestures for
 * one action.
 *
 * ── THE TITLE IS TWO LINES, WITH A DOOR ────────────────────────────────────
 *
 * A row is read, not scanned, so a long title earns TWO lines before it is
 * clamped. Whether it is clamped is MEASURED (scroll vs client height), not
 * guessed from word counts — eight short words fit, six long ones do not, and
 * the answer changes with the width and the tenant's typeface. When it IS
 * clamped, the dots beside the title are a real button: it expands the row in
 * place to the full title, and the same dots collapse it again, without
 * opening the task. Opening the task stays the title's own tap; the dots are a
 * SIBLING of that button, never a child, because a button may not hold a
 * button.
 *
 * The clamped flag is set while collapsed and then KEPT through the cycle:
 * expanded, the span is unclamped, so measuring it would report "not clamped"
 * and the only way back out would vanish with the button.
 *
 * ── THE PILLS SHARE ONE WRAP ROW, AND THE NARROW ROW IS THE ONE THAT WARDS ──
 *
 * Recurrence, priority and status — plus the Move menu — sit in ONE flex-wrap
 * container. The pills are `white-space: nowrap` and cannot shrink, so on a
 * 360px row a "Repeats every day until 20 Sept 2026" beside the title used to
 * overflow the title zone and land on top of the priority and status pills.
 * One wrap row has nothing to overflow into: below `md` the container takes
 * the whole row (title / meta / pills, top to bottom, all of them visible),
 * and at `md` and up the SAME container is the right-hand cluster the row
 * always had. One DOM, one layout, a breakpoint for width only.
 *
 * Day-first: every date renders through `dateFmt`, and a search box is a
 * `<SearchField>`, not a date control, so the day-first gate has nothing to catch.
 */
import * as React from "react";
import { cn } from "@/lib/cn";
import { NativeSelect } from "@/components/ui/select";
import { Button } from "@/components/ui/button";
import { Pill } from "@/components/ui/pill";
import { tr, trc, tv } from "@/lib/i18n";
import { stageSummary } from "../file-link";
import { SearchField } from "../search-field";
import { DropdownMenu, DropdownItem } from "@/components/ui/dropdown-menu";
import { EmptyState, LoadingRow } from "@/components/ui/states";
import { ScreenError } from "@/components/connection/screen-error";
import { useToast } from "@/components/ui/toast";
import { errMsg } from "@/lib/use-resource";
import { dateDmy, dateFmt } from "@/lib/format";
import { OperationsFilePicker } from "@/components/operations/file-picker";
import { useCan, useCanOpenRoute } from "@/lib/route-access";
import { BOARD_COLUMNS, TASK_PRIORITIES, TASK_STATUSES } from "../api";
import type { Audience, Task, TaskListState, TaskPriority, TaskSort, TaskStatus } from "../api";
import { useMoveTask, useTaskListPaged, useWorkspaceContext } from "../hooks";
import { tenantDay } from "../time";
import { leadDoneUrl } from "../lead-step";
import { useNavigate } from "react-router-dom";
import { PRIORITY_LABEL, PRIORITY_TONE, STATUS_LABEL, STATUS_TONE } from "../labels";
import { describeRule } from "../repeat";

const PAGE = 50;

/** The list's own filters: what it shows, in what order, and what an
 *  Analytics figure narrowed it to. */
export type TaskListFilters = {
  status: "" | TaskStatus;
  priority: "" | TaskPriority;
  sort: TaskSort;
  /** Open, overdue, blocked or completed: the figure a drill-down came from. */
  state: "" | TaskListState;
  /** Completed inside this window, as the instants the figure counted. */
  completedFrom: string | null;
  completedTo: string | null;
  /** Linked to any operations file (Work by Operations File). */
  hasFile: boolean;
};

export const NO_FILTERS: TaskListFilters = {
  status: "",
  priority: "",
  sort: "due_asc",
  state: "",
  completedFrom: null,
  completedTo: null,
  hasFile: false,
};

/**
 * The Analytics narrowing in words: "Completed 09/11/2026 to 08/12/2026",
 * "Open, linked to a file". The window's end is exclusive, so the last day
 * named is the one the instant before it falls on, on the tenant's clock.
 */
function narrowingLabel(
  f: Pick<TaskListFilters, "state" | "hasFile" | "completedFrom" | "completedTo">,
  timeZone?: string,
): string {
  const day = (at: Date) => dateDmy(timeZone ? tenantDay(at, timeZone) : at);
  const parts: string[] = [];
  if (f.state) parts.push(trc(STATE_LABEL[f.state], "state"));
  if (f.completedFrom || f.completedTo) {
    const from = f.completedFrom ? day(new Date(f.completedFrom)) : null;
    const to = f.completedTo ? day(new Date(new Date(f.completedTo).getTime() - 1)) : null;
    parts.push(
      from && to
        ? tv("{{from}} to {{to}}", { from, to })
        : from
          ? tv("from {{date}}", { date: from })
          : tv("until {{date}}", { date: to ?? "" }),
    );
  }
  const head = parts.join(" ");
  if (!f.hasFile) return head;
  return head ? tv("{{what}}, linked to a file", { what: head }) : tr("Linked to a file");
}

/** The narrowing an Analytics figure arrived with, as the chip names it. */
const STATE_LABEL: Record<TaskListState, string> = {
  open: "Open",
  overdue: "Overdue",
  blocked: "Blocked",
  completed: "Completed",
};

const SORT_OPTIONS: Array<{ value: TaskSort; label: string }> = [
  { value: "due_asc", label: "Soonest Due First" },
  { value: "due_desc", label: "Latest Due First" },
  { value: "priority_desc", label: "Most Urgent First" },
  { value: "created_desc", label: "Newest First" },
];

export function TaskList({
  audience,
  selectedId,
  onOpen,
  onCreate,
  search,
  milestoneInstanceId,
  milestoneLabel,
  onMilestoneClear,
  assignedTo,
  assigneeName,
  onAssigneeClear,
  /** Pre-narrowed to one operations file — what an Analytics drill-down
   *  carries in, and what the file's own 360 renders the tab with (13920). */
  dossierId,
  onDossierChange,
  filters,
  onFiltersChange,
}: {
  audience: Audience;
  selectedId: string | null;
  onOpen: (id: string) => void;
  /** Left out where no task can be added: a closed file. */
  onCreate?: () => void;
  /** A search owned by the caller (the Tasks page's one box for both views).
   *  When given — even empty — the list renders no search box of its own and
   *  uses this; absent, the list keeps its own (the file's Tasks tab). */
  search?: string;
  dossierId?: string | null;
  /** One stage of the picked file's chain. Set by the Analytics drill-down;
   *  it has no picker of its own here because a stage is only meaningful
   *  inside a file, and the file filter beside it already says which. */
  milestoneInstanceId?: string | null;
  milestoneLabel?: string | null;
  /** One person's work — a uuid, or the literal "me". Carried in by an
   *  Analytics drill-down, whose promise is that a figure opens exactly the
   *  rows it counted; a list that ignored it would show a different set under
   *  the number that sent the reader here. */
  assignedTo?: string | null;
  assigneeName?: string | null;
  onAssigneeClear?: () => void;
  /** Drops the stage narrowing, keeping the file. */
  onMilestoneClear?: () => void;
  /** Absent means the filter is fixed by the caller and no picker is offered. */
  onDossierChange?: (file: { dossier_id: string; ref: string } | null) => void;
  /**
   * Status, priority, sort and the Analytics narrowing, held by the CALLER
   * (the Tasks page keeps them in the URL, so a drill-down lands on them and a
   * pasted link reproduces them). Absent, the list keeps its own (the file's
   * Tasks tab, whose URL belongs to the 360 around it).
   */
  filters?: TaskListFilters;
  onFiltersChange?: (patch: Partial<TaskListFilters>) => void;
}) {
  const toast = useToast();
  // The file filter searches the operations register (MOD-29): offered only
  // to a role that may open it (audit item 24).
  const canOpenRoute = useCanOpenRoute();
  const can = useCan("MOD-00A");
  const move = useMoveTask();
  const navigate = useNavigate();
  const ownSearch = search === undefined;
  const [ownQ, setOwnQ] = React.useState("");
  const q = (ownSearch ? ownQ : search).trim();
  const [own, setOwn] = React.useState<TaskListFilters>(NO_FILTERS);
  const held = filters !== undefined && onFiltersChange !== undefined;
  const current = held ? filters : own;
  const change = (patch: Partial<TaskListFilters>) =>
    held ? onFiltersChange(patch) : setOwn((prev) => ({ ...prev, ...patch }));
  const { status, priority, sort, state, completedFrom, completedTo, hasFile } = current;
  const timeZone = useWorkspaceContext().data?.timeZone;
  const setStatus = (next: "" | TaskStatus) => change({ status: next });
  const setPriority = (next: "" | TaskPriority) => change({ priority: next });
  const setSort = (next: TaskSort) => change({ sort: next });
  const [offset, setOffset] = React.useState(0);

  // Any filter change — the search included — returns to the first page.
  React.useEffect(() => {
    setOffset(0);
  }, [q, status, priority, sort, audience, dossierId, milestoneInstanceId, assignedTo, state, completedFrom, completedTo, hasFile]);

  const query = useTaskListPaged({
    audience,
    q: q || undefined,
    status: status || undefined,
    priority: priority || undefined,
    dossier_id: dossierId || undefined,
    milestone_instance_id: milestoneInstanceId || undefined,
    assigned_to: assignedTo || undefined,
    state: state || undefined,
    completed_from: completedFrom || undefined,
    completed_to: completedTo || undefined,
    has_file: hasFile || undefined,
    sort,
    limit: PAGE,
    offset,
  });

  const rows = query.data?.data ?? [];
  const total = query.data?.total ?? rows.length;
  const from = total === 0 ? 0 : offset + 1;
  const to = Math.min(offset + PAGE, total);

  async function moveTo(task: Task, next: TaskStatus) {
    // A lead's step is completed on the lead (lead-step.ts).
    const done = leadDoneUrl(task, next);
    if (done) {
      navigate(done);
      return;
    }
    try {
      // The reach the rows were listed at travels with the move, exactly as it
      // does from the board (B-03). Without it the server re-reads the task as
      // "mine", so moving a colleague's task from a Team/All list — or from a
      // file's Tasks tab, which always lists at "all" — answered "Task not
      // found" for a row the same server had just rendered.
      await move.mutateAsync({ id: task.task_id, status: next, audience });
    } catch (err) {
      toast.error(errMsg(err));
    }
  }

  // A file the CALLER fixed (the file's own 360) is the page, not a filter:
  // there is no picker to clear it with, so the empty state must not say
  // "clear a filter or two" about it, nor hide the button that adds work here.
  const fileFixed = Boolean(dossierId) && !onDossierChange;
  const filtered = Boolean(
    q || status || priority || (dossierId && !fileFixed) || milestoneInstanceId || assignedTo || state || hasFile,
  );

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-3">
        {ownSearch && (
          <div className="min-w-[12rem] flex-1">
            <label className="micro mb-1 block" htmlFor="task-list-search">
              {tr("Search")}
            </label>
            {/* The same search the Tasks page offers: title, notes, the linked
                file's reference and client, and step titles. */}
            <SearchField
              id="task-list-search"
              value={ownQ}
              onChange={setOwnQ}
              label={tr("Search tasks")}
              placeholder={tr("Search title, notes, file or client…")}
              className="min-w-0"
            />
          </div>
        )}
        <div>
          <label className="micro mb-1 block" htmlFor="task-list-status">
            {tr("Status")}
          </label>
          <NativeSelect
            id="task-list-status"
            value={status}
            onChange={(e) => setStatus(e.target.value as "" | TaskStatus)}
          >
            <option value="">{tr("All statuses")}</option>
            {TASK_STATUSES.map((s) => (
              <option key={s} value={s}>
                {tr(STATUS_LABEL[s])}
              </option>
            ))}
          </NativeSelect>
        </div>
        <div>
          <label className="micro mb-1 block" htmlFor="task-list-priority">
            {tr("Priority")}
          </label>
          <NativeSelect
            id="task-list-priority"
            value={priority}
            onChange={(e) => setPriority(e.target.value as "" | TaskPriority)}
          >
            <option value="">{tr("All priorities")}</option>
            {TASK_PRIORITIES.map((p) => (
              <option key={p} value={p}>
                {tr(PRIORITY_LABEL[p])}
              </option>
            ))}
          </NativeSelect>
        </div>
        {/* The operations-file filter (13920). Rendered only when the caller
            can act on a change — the file's own 360 fixes the file, and a
            picker there would offer to navigate away from the very file whose
            tab the user is reading. */}
        {onDossierChange && canOpenRoute("/operations") && (
          <div className="min-w-[14rem]">
            <OperationsFilePicker
              id="task-list-file"
              label={tr("Operations File")}
              labelClassName="micro -mb-0.5 block"
              placeholder={tr("Any file: search ref, client, B/L…")}
              value={dossierId}
              onSelect={(file) => onDossierChange({ dossier_id: file.dossier_id, ref: file.ref })}
              onClear={() => onDossierChange(null)}
            />
          </div>
        )}
        {/* Whose work, when a drill-down named somebody. Named and droppable for
            the same reason the stage is: a filter the reader cannot see is a
            list that looks wrong. */}
        {assignedTo && onAssigneeClear && (
          <div className="min-w-[12rem]">
            <label className="micro mb-1 block" htmlFor="task-list-assignee">
              {tr("Assigned To")}
            </label>
            <div
              id="task-list-assignee"
              className="flex items-center justify-between gap-2 rounded-md border px-3 py-2 text-sm"
            >
              <span className="min-w-0 truncate">
                {assignedTo === "me" ? tr("Me") : assigneeName || tr("Selected employee")}
              </span>
              <Button type="button" variant="ghost" size="sm" onClick={onAssigneeClear}>
                {tr("Clear")}
              </Button>
            </div>
          </div>
        )}
        {/* The stage narrowing an Analytics drill-down arrives with. Named and
            droppable, because a filter the reader cannot see is a list that
            looks wrong — and it drops the STAGE only, keeping the file, which
            is the widening a reader asks for next. */}
        {milestoneInstanceId && onMilestoneClear && (
          <div className="min-w-[12rem]">
            <label className="micro mb-1 block" htmlFor="task-list-milestone">
              {tr("Milestone")}
            </label>
            <div
              id="task-list-milestone"
              className="flex items-center justify-between gap-2 rounded-md border px-3 py-2 text-sm"
            >
              <span className="min-w-0 truncate">{milestoneLabel || tr("Selected milestone")}</span>
              <Button type="button" variant="ghost" size="sm" onClick={onMilestoneClear}>
                {tr("Clear")}
              </Button>
            </div>
          </div>
        )}
        {/* What an Analytics figure counted: open, overdue, blocked, or
            completed inside its period, and linked to a file. Named and
            droppable like the others, so the list never narrows by something
            the reader cannot see. */}
        {(state || hasFile || completedFrom || completedTo) && (
          <div className="min-w-[12rem]">
            <label className="micro mb-1 block" htmlFor="task-list-state">
              {tr("Showing")}
            </label>
            <div
              id="task-list-state"
              className="flex items-center justify-between gap-2 rounded-md border px-3 py-2 text-sm"
            >
              <span className="min-w-0 truncate">
                {narrowingLabel({ state, hasFile, completedFrom, completedTo }, timeZone)}
              </span>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() =>
                  change({ state: "", completedFrom: null, completedTo: null, hasFile: false })
                }
              >
                {tr("Clear")}
              </Button>
            </div>
          </div>
        )}
        <div>
          <label className="micro mb-1 block" htmlFor="task-list-sort">
            {tr("Sort")}
          </label>
          <NativeSelect id="task-list-sort" value={sort} onChange={(e) => setSort(e.target.value as TaskSort)}>
            {SORT_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {tr(o.label)}
              </option>
            ))}
          </NativeSelect>
        </div>
      </div>

      {query.isLoading ? (
        <LoadingRow label={tr("Loading tasks…")} />
      ) : query.error ? (
        /* A failed read is not an empty list. Falling through to the empty
           state told the reader "Nothing on your list" — on a file's tab,
           "nothing outstanding on this shipment" — when the truth was that
           nobody knows yet. */
        <ScreenError
          message={errMsg(query.error)}
          what="Tasks"
          onRetry={() => void query.refetch()}
        />
      ) : rows.length === 0 ? (
        <EmptyState
          title={
            q
              ? tr("No tasks match “{q}”").replace("{q}", q)
              : filtered
                ? tr("Nothing matches those filters")
                : fileFixed
                  ? tr("No tasks on this file yet")
                  : audience === "mine"
                    ? tr("Nothing on your list")
                    : audience === "team"
                      ? tr("Nothing on your team's list")
                      : tr("No tasks yet")
          }
          hint={
            q
              ? tr("Try another word. The search covers titles, notes, the linked file's reference, its client and step titles.")
              : filtered
                ? tr("Clear a filter or two and it will come back.")
                : fileFixed
                  ? tr("Work people take on for this shipment, such as chasing a document or calling the client, shows here.")
                  : undefined
          }
          action={
            !filtered && onCreate && can("create") ? (
              <Button type="button" onClick={onCreate}>
                {tr("Add the First Task")}
              </Button>
            ) : undefined
          }
        />
      ) : (
        <ul className="divide-y rounded-lg border bg-card">
          {rows.map((task) => (
            <li key={task.task_id}>
              <TaskRow
                task={task}
                selected={task.task_id === selectedId}
                onOpen={() => onOpen(task.task_id)}
                // The same gate as the board's Move menu: a status change is
                // `edit` on its route (audit item 24).
                onMove={can("edit") ? (next) => moveTo(task, next) : undefined}
              />
            </li>
          ))}
        </ul>
      )}

      {/* No pager under an error, a spinner or an empty list: "0-0 of 0"
          beneath "could not load" reads as a second, contradicting answer.
          A plain hyphen, "1-25 of 60": no dash a tenant reads (CLAUDE.md). */}
      {!query.isLoading && !query.error && rows.length > 0 && (
      <div className="flex items-center justify-between gap-3">
        <span className="micro num text-muted-foreground">
          {tv("{{from}}-{{to}} of {{total}}", { from, to, total })}
        </span>
        <div className="flex gap-2">
          <Button
            size="sm"
            variant="outline"
            disabled={offset === 0 || query.isFetching}
            onClick={() => setOffset((o) => Math.max(0, o - PAGE))}
          >
            {tr("Previous")}
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={to >= total || query.isFetching}
            onClick={() => setOffset((o) => o + PAGE)}
          >
            {tr("Next")}
          </Button>
        </div>
      </div>
      )}
    </div>
  );
}

/**
 * One row: the title (two lines, expandable in place), the meta line, and the
 * shared pill row. A component because the clamp is a measurement with state —
 * a `useEffect` per row — and hooks do not live in a `.map()`.
 */
function TaskRow({
  task,
  selected,
  onOpen,
  onMove,
}: {
  task: Task;
  selected: boolean;
  onOpen: () => void;
  /** Absent for a role that may not move a task: no Move menu on the row. */
  onMove?: (next: TaskStatus) => Promise<void>;
}) {
  const titleRef = React.useRef<HTMLSpanElement>(null);
  // True while the title overflows the two-line clamp, and kept through the
  // expand/collapse cycle (see the file header for why it must survive).
  const [clamped, setClamped] = React.useState(false);
  const [expanded, setExpanded] = React.useState(false);

  React.useEffect(() => {
    const el = titleRef.current;
    // Expanded, the span is unclamped and its scroll height says nothing about
    // the clamp — measuring it would clear the flag and take the dots away,
    // leaving the expanded row with no way back. So the flag is only ever
    // written while collapsed, and re-written on the way back down.
    if (!el || expanded) return;
    const measure = () => setClamped(el.scrollHeight > el.clientHeight);
    measure();
    // The clamp box's BORDER size never changes (two lines either way), so a
    // typeface arriving over the fallback after mount can change the scroll
    // height without the observer ever firing. Measure again when the fonts
    // settle, and on every size change for rotation and zoom.
    const ro =
      typeof ResizeObserver !== "undefined" ? new ResizeObserver(measure) : null;
    ro?.observe(el);
    let alive = true;
    document.fonts?.ready.then(() => {
      if (alive) measure();
    });
    return () => {
      alive = false;
      ro?.disconnect();
    };
  }, [task.title, expanded]);

  const titleId = `task-list-title-${task.task_id}`;

  return (
    <div className="flex w-full flex-wrap items-start gap-x-3 gap-y-1.5 px-3 py-2 text-left">
      {/*
        The open target. Title AND meta stay one button, so "tap the row" keeps
        meaning "open the task" exactly as before — the dots are beside it,
        never inside it.
      */}
      <div className="flex min-w-0 flex-1 items-start gap-2">
        <button
          type="button"
          onClick={onOpen}
          className="min-w-0 flex-1 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          aria-current={selected ? "true" : undefined}
        >
          <span
            ref={titleRef}
            id={titleId}
            className={cn("text-sm font-medium", expanded ? "block" : "line-clamp-2")}
          >
            {task.title}
          </span>
          <span className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            {task.due_at && <span className="num">{dateFmt(task.due_at)}</span>}
            {task.assigned_to_name && <span>{task.assigned_to_name}</span>}
            {/* The file, and the stage when there is one (13920). On this
                meta line with the date and the owner rather than beside the
                title: it is context for the work, not part of what the work
                is — and the title above it is clamped to two lines, so
                anything put up there competes with the sentence the row
                exists to show. */}
            {task.dossier_ref && (
              <span className="num">
                {task.dossier_ref}
                {stageSummary(task) ? ` · ${stageSummary(task)}` : ""}
              </span>
            )}
          </span>
        </button>
        {clamped && (
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            aria-expanded={expanded}
            aria-controls={titleId}
            aria-label={expanded ? tr("Collapse title") : tr("Show full title")}
            className="-mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full border text-xs font-medium leading-none text-muted-foreground transition-colors hover:border-primary hover:text-primary-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            …
          </button>
        )}
      </div>

      {/*
        ONE wrap row for the pills and the Move menu — see the file header for
        the overlap it ends. `max-md:w-full` is the whole breakpoint: below it
        the row becomes title / meta / pills, and above it this is the
        right-hand cluster, in the same DOM.
      */}
      <div className="flex flex-wrap items-center gap-1.5 max-md:w-full">
        {task.recurrence_rule && (
          <Pill tone="blue">{describeRule(task.recurrence_rule)}</Pill>
        )}
        <Pill tone={PRIORITY_TONE[task.priority]}>{tr(PRIORITY_LABEL[task.priority])}</Pill>
        <Pill tone={STATUS_TONE[task.status]}>{tr(STATUS_LABEL[task.status])}</Pill>
        {onMove && (
          <DropdownMenu
            align="end"
            trigger={
              <Button
                size="sm"
                variant="outline"
                aria-label={tv("Move “{{title}}” to another column", { title: task.title })}
              >
                {tr("Move")}
              </Button>
            }
          >
            {BOARD_COLUMNS.filter((c) => c !== task.status).map((c) => (
              <DropdownItem key={c} onSelect={() => void onMove(c)}>
                {tr(STATUS_LABEL[c])}
              </DropdownItem>
            ))}
          </DropdownMenu>
        )}
      </div>
    </div>
  );
}
