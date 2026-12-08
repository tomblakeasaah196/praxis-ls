/**
 * Analytics — the fourth Workspace section, and the one that reports on the
 * other three.
 *
 * ── THE PROMISE THIS SCREEN MAKES ──────────────────────────────────────────
 *
 * Every figure here is the count of rows the reader could have paged through
 * themselves on the Tasks list. The server produces all of them from the SAME
 * visibility predicate the list and the board filter on, so "17 overdue" and a
 * list of seventeen rows are one statement rather than two that happen to
 * agree today. That is the acceptance criterion, not a nicety: a dashboard
 * which disagrees with the screen underneath it is worse than no dashboard,
 * because it is believed.
 *
 * The drill-downs are the proof. Each one navigates to `/workspace/tasks` with
 * the very filters the metric was computed under, so a reader who doubts a
 * number can open it. A metric with no drill-down would be an assertion.
 *
 * ── WHAT "PERFORMANCE" MEANS HERE, AND WHAT IT DOES NOT ────────────────────
 *
 * Work moving through a process: how much, how late, how long, how stuck. It
 * is NOT an appraisal score, not a compensation input and not an employee KPI
 * rating — those live in Empower HR behind their own module, their own grants
 * and their own retention rules. "Workload by assignee" says how much work is
 * open on somebody's desk. It does not say whether they are good at their job,
 * and the copy on this screen is careful never to imply that it does.
 *
 * ── EVERY CHART HAS A TABLE ────────────────────────────────────────────────
 *
 * An SVG of bars is no more self-explanatory to a screen reader than a canvas
 * is. Each figure is drawn once as a chart and once as a real `<table>` with
 * scoped headers; the table is not a fallback that appears when something
 * fails, it is always in the DOM and toggled by a control the user can reach.
 * Both are rendered from the same array, so they cannot disagree.
 *
 * ── ONE READ, ONE WINDOW, ONE INSTANT ──────────────────────────────────────
 *
 * The whole dashboard is a single request. Six requests resolving "now" six
 * times can show a summary saying 42 open beside a workload table adding to
 * 43, and the reader has no way to know which is right.
 */
import * as React from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { pageShell } from "@/lib/layout";
import { PageHeader } from "@/components/data-list";
import { HubCrumb, HubTabs } from "@/components/tabbed-hub";
import { Panel } from "@/components/ui/panel";
import { Pill } from "@/components/ui/pill";
import { Button } from "@/components/ui/button";
import { Segmented } from "@/components/ui/segmented";
import { NativeSelect } from "@/components/ui/select";
import { Field } from "@/components/ui/modal";
import { Callout } from "@/components/ui/callout";
import { InfoHint } from "@/components/ui/info-hint";
import { Dialog } from "@/components/ui/dialog";
import { Popover } from "@/components/ui/popover";
import { ArrowLeftIcon, ArrowRightIcon, InfoIcon } from "@/components/ui/icons";
import { EmptyState, LoadingRow } from "@/components/ui/states";
import { ScreenError } from "@/components/connection/screen-error";
import { Chart, SeriesBars, Trend } from "@/components/ui/chart";
import type { BarsPoint, BarsSeries, TrendPoint } from "@/components/ui/chart";
import { EmployeePicker } from "@/components/employee-picker";
import { OperationsFilePicker } from "@/components/operations/file-picker";
import { TASK_PRIORITIES, TASK_STATUSES } from "../api";
import type { Audience, AnalyticsResponse, TaskPriority, TaskStatus } from "../api";
import { useWorkspaceAnalytics, useWorkspaceContext } from "../hooks";
import { AUDIENCE_LABEL, PRIORITY_LABEL, STATUS_LABEL } from "../labels";
import { tenantDateTimeFmt, tenantToday, tenantDay, addTenantDays } from "../time";
import { dateDmy, zoneCity } from "@/lib/format";
import { useCanOpenRoute } from "@/lib/route-access";
import { cn } from "@/lib/cn";
import { tr, trc, tv } from "@/lib/i18n";
import { useIsDesktop, useMediaQuery } from "@/lib/use-media-query";

/**
 * The windows the screen offers.
 *
 * Presets rather than two date inputs, because the question this screen
 * answers is nearly always "recently" at one of three zooms, and a free range
 * is the fastest way to ask for an aggregate over four years of history. The
 * server clamps anything wider than a year regardless and says when it did.
 */
const RANGES = [
  { value: "7", label: "Last 7 Days" },
  { value: "30", label: "Last 30 Days" },
  { value: "90", label: "Last 90 Days" },
  { value: "365", label: "Last 12 Months" },
] as const;

type RangeValue = (typeof RANGES)[number]["value"];

/** Chart or table, for every figure on the page. See `FigureWithTable`. */
type FigureMode = "chart" | "table";

/** A useful explanation, not a restatement of the chart title. */
type ChartHelp = {
  title: string;
  shows: string;
  matters: string;
  use: string;
};

/**
 * ── THE SUBTITLES LIVE HERE NOW ─────────────────────────────────────────────
 *
 * Every panel carried a paragraph `subtitle` AND an ⓘ holding three more
 * paragraphs, so the same chart was explained twice: once on the page, where
 * nobody had asked, and once behind a control built for exactly that. Eight
 * panels times a paragraph is the page of explanation around the numbers.
 *
 * The qualifications that were doing real work are folded into `shows` —
 * which files are excluded, why the bands are not an average, that the
 * typical figure is a median, that workload is not a rating. Nothing was
 * dropped except the sentences restating a title ("Tasks completed each day in
 * this period.", under a heading reading Throughput) and the one instructing
 * the reader to tap a control directly beneath it.
 *
 * Cycle time is the exception and keeps a visible subtitle, because its
 * subtitle was not explanation: the median is the panel's headline FIGURE. It
 * stays as a figure, and the sentence about why a median rather than a mean
 * came here.
 */
const CHART_HELP = {
  throughput: {
    title: "Throughput",
    shows:
      "Tasks completed on each day inside the selected period and filters.",
    matters:
      "It reveals the delivery rhythm: steady completions, bursts of closure, and days when work stopped moving.",
    use: "Look for a sustained pattern rather than one exceptional day. Switch to Table for exact daily counts and compare periods when the rhythm changes.",
  },
  overdue: {
    title: "Overdue Aging",
    shows:
      "Open overdue tasks grouped by how long their deadlines have been missed. Bands rather than an average: one task a year late and nine a day late average to nothing anybody recognises.",
    matters:
      "Older bands signal growing delivery and escalation risk. A small old backlog can need more attention than a large new one.",
    use: "Start with Over 30 Days, then 8 to 30 Days. Use Open the List to work from the oldest deadlines first.",
  },
  workload: {
    title: "Workload",
    shows: "Open, overdue, and blocked task counts on each assignee’s desk.",
    matters:
      "It helps a team rebalance work and offer support before one queue becomes a bottleneck. It says how much is on a desk; it is not a performance score, a rating or a pay input.",
    use: "Compare the mix, not only the total: overdue and blocked work needs a different response from healthy open work. Confirm exact counts in Table.",
  },
  byFile: {
    title: "Work by Operations File",
    shows:
      "Open, overdue, and blocked tasks linked to each operations file, with the most overdue files first. A personal reminder is not work on a shipment, so unlinked tasks are excluded and these counts are smaller than the headline figures.",
    matters:
      "It turns a task backlog into shipment risk, showing which live files need intervention.",
    use: "Prioritise files with overdue or blocked work, then open that file’s tasks to resolve the specific holds.",
  },
  cycle: {
    title: "Cycle Time",
    shows:
      "Completed tasks grouped by elapsed time from creation to closure. The typical figure is the median, not the mean: one task that sat open all year would drag an average past every real value.",
    matters:
      "It shows how predictably work flows. A shift into older bands can expose hand-off or process friction before the backlog grows.",
    use: "Watch the shape across periods, especially movement into 8 to 30 Days and Over 30 Days. Read it with throughput; speed alone does not measure quality.",
  },
  burndown: {
    title: "Burn-down",
    shows:
      "The number of open tasks left after each day’s new and completed work. This is volume of work, not money.",
    matters:
      "It answers whether the team is closing work faster than new work arrives. A falling line means the backlog is shrinking.",
    use: "Use Table to distinguish a truly quiet day from one where new and completed work cancelled each other out. Compare like-for-like periods and filters.",
  },
  blocked: {
    title: "Blocked Work",
    shows:
      "Blocked open tasks grouped by assignee, including dependency holds and recorded blockage notes, longest wait first.",
    matters:
      "It locates work that cannot move without help. Removing one shared dependency can release several tasks at once.",
    use: "Tap a bar or assignee button to read every full note, what each task is waiting on, and how long it has been blocked.",
  },
  milestone: {
    title: "Work by Milestone",
    shows:
      "Open and overdue tasks at each milestone of the selected operations file. Linking a task to a milestone never moves it: the chain is what was promised a client, and a to-do list does not get to advance it.",
    matters:
      "It shows where work is accumulating along this shipment’s chain.",
    use: "Start with stages carrying overdue work, then open their tasks to clear the operational hold in context.",
  },
} satisfies Record<string, ChartHelp>;

function ChartHelpContent({
  help,
  showTitle = true,
}: {
  help: ChartHelp;
  showTitle?: boolean;
}) {
  return (
    <div className="space-y-4">
      {showTitle && (
        <div className="flex items-center gap-2 border-b pb-3">
          <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-primary/10 text-primary-ink">
            <InfoIcon width={17} height={17} />
          </span>
          <h3 className="font-semibold text-foreground">
            {tv("About {{chart}}", { chart: tr(help.title) })}
          </h3>
        </div>
      )}
      <dl className="space-y-3.5">
        {[
          [tr("What it shows"), tr(help.shows)],
          [tr("Why it matters"), tr(help.matters)],
          [tr("How to use it"), tr(help.use)],
        ].map(([label, copy]) => (
          <div key={label} className="border-l-2 border-primary/30 pl-3">
            <dt className="micro font-semibold text-primary-ink">{label}</dt>
            <dd className="mt-0.5 text-sm leading-relaxed text-foreground">
              {copy}
            </dd>
          </div>
        ))}
      </dl>
      <p className="rounded-md bg-muted/60 px-3 py-2 text-xs leading-relaxed text-muted-foreground">
        {tr("Uses the current period and filters, and only work you are authorised to see.")}
      </p>
    </div>
  );
}

/** A readable popover on larger screens and a thumb-friendly sheet on phones. */
function ChartInfo({ help }: { help: ChartHelp }) {
  const [open, setOpen] = React.useState(false);
  const aboutLabel = tv("About {{chart}}", { chart: tr(help.title) });
  // Dialog's responsive shell is a bottom sheet below `sm`; from `sm` upward
  // an anchored popover preserves context and avoids a needlessly modal read.
  const canUsePopover = useMediaQuery("(min-width: 640px)", true);
  const trigger = (
    <button
      type="button"
      aria-label={aboutLabel}
      title={aboutLabel}
      onClick={canUsePopover ? undefined : () => setOpen(true)}
      className="grid h-9 w-9 place-items-center rounded-full border border-primary/20 bg-primary/5 text-primary-ink transition-colors hover:border-primary/40 hover:bg-primary/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <InfoIcon width={17} height={17} />
    </button>
  );

  if (canUsePopover) {
    return (
      <Popover
        trigger={trigger}
        label={aboutLabel}
        open={open}
        onOpenChange={setOpen}
        className="w-[min(22rem,calc(100vw-1.5rem))] p-4"
      >
        <ChartHelpContent help={help} />
      </Popover>
    );
  }

  return (
    <>
      {trigger}
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title={aboutLabel}
        description={tr("What this chart means and how to act on it.")}
        titleIcon={
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-primary/10 text-primary-ink">
            <InfoIcon width={18} height={18} />
          </span>
        }
      >
        <ChartHelpContent help={help} showTitle={false} />
      </Dialog>
    </>
  );
}

function ChartActions({
  help,
  children,
}: {
  help: ChartHelp;
  children?: React.ReactNode;
}) {
  return (
    <div className="flex items-center gap-2">
      {children}
      <ChartInfo help={help} />
    </div>
  );
}

/**
 * Mobile: exactly one full-width card, changed by explicit Previous / Next
 * controls. Desktop: the established two-column overview. There is no
 * horizontal scroller in either branch, so a chart can never grow a flex item
 * past the viewport and expose only its first bars.
 */
function AnalyticsPager({ children }: { children: React.ReactNode }) {
  const desktop = useIsDesktop();
  const [index, setIndex] = React.useState(0);
  const topRef = React.useRef<HTMLDivElement>(null);
  const items = React.Children.toArray(children);
  const count = items.length;
  const safeIndex = Math.min(index, Math.max(0, count - 1));

  React.useEffect(() => {
    if (index !== safeIndex) setIndex(safeIndex);
  }, [index, safeIndex]);

  if (desktop) {
    return (
      <div className="grid min-w-0 grid-cols-2 gap-4">
        {items.map((child, i) => (
          <div key={i} className="min-w-0 max-w-full overflow-hidden">
            {child}
          </div>
        ))}
      </div>
    );
  }

  const goTo = (next: number) => {
    const bounded = Math.max(0, Math.min(next, count - 1));
    if (bounded === safeIndex) return;
    setIndex(bounded);
    requestAnimationFrame(() =>
      topRef.current?.scrollIntoView?.({ block: "start" }),
    );
  };

  return (
    <section
      ref={topRef}
      aria-label={tr("Analytics charts")}
      className="min-w-0 max-w-full scroll-mt-4"
    >
      <div className="mb-2 flex items-center justify-between gap-3 rounded-lg border bg-card/60 px-3 py-2">
        <p className="text-sm font-medium text-foreground">
          {tv("Chart {{n}} of {{total}}", { n: safeIndex + 1, total: count })}
        </p>
        <div
          className="flex items-center gap-1.5"
          aria-label={tr("Choose an analytics chart")}
        >
          {items.map((_, i) => (
            <button
              key={i}
              type="button"
              aria-label={tv("Show chart {{n}} of {{total}}", { n: i + 1, total: count })}
              aria-current={i === safeIndex ? "true" : undefined}
              onClick={() => goTo(i)}
              className={cn(
                "h-2 rounded-full transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                i === safeIndex
                  ? "w-6 bg-primary"
                  : "w-2 bg-[rgb(var(--ink)_/_0.14)] hover:bg-[rgb(var(--ink)_/_0.28)]",
              )}
            />
          ))}
        </div>
      </div>

      <div
        className="w-full min-w-0 max-w-full overflow-hidden"
        data-testid="active-analytics-card"
      >
        {items[safeIndex]}
      </div>

      <nav
        aria-label={tr("Analytics chart pages")}
        className="mt-3 grid grid-cols-[1fr_auto_1fr] items-center gap-2"
      >
        <Button
          type="button"
          variant="outline"
          disabled={safeIndex === 0}
          onClick={() => goTo(safeIndex - 1)}
          className="justify-self-start"
        >
          <ArrowLeftIcon width={16} height={16} />
          {tr("Previous")}
        </Button>
        <span className="micro tabular-nums" aria-live="polite">
          {safeIndex + 1} / {count}
        </span>
        <Button
          type="button"
          variant="outline"
          disabled={safeIndex === count - 1}
          onClick={() => goTo(safeIndex + 1)}
          className="justify-self-end"
        >
          {tr("Next")}
          <ArrowRightIcon width={16} height={16} />
        </Button>
      </nav>
    </section>
  );
}

export function AnalyticsPage() {
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const contextQ = useWorkspaceContext();
  const timeZone = contextQ.data?.timeZone ?? "Africa/Douala";

  // Every filter lives in the URL. A dashboard someone screenshots and pastes
  // into a message has to reproduce for the person who opens it, and the back
  // button has to undo a filter rather than leave the screen.
  const range = (params.get("range") as RangeValue) || "30";
  const audienceParam = params.get("audience") as Audience | null;
  const status = (params.get("status") as TaskStatus | null) || "";
  const priority = (params.get("priority") as TaskPriority | null) || "";
  /*
   * WHOSE work, and on WHICH file.
   *
   * `assigned_to` is a uuid or the literal "me" — the same parameter the
   * Workload panel's drill-down has always carried, now also writable from a
   * picker. `assignee_name` and `dossier_ref` ride beside their ids purely so
   * the chips read as a person and a reference after a reload: the ids are the
   * filter, the names are how it is shown, and holding them in the URL keeps a
   * pasted link reproducing exactly what the sender saw.
   *
   * NOTHING here widens what the reader may see. The server applies the
   * assignee and the file ON TOP of the same visibility predicate the Tasks
   * list uses, so picking somebody outside your reach narrows to nothing
   * rather than revealing their work — which is why the picker needs no
   * permission logic of its own, and why the note below explains an empty
   * dashboard instead of the screen pretending the filter did something.
   */
  /* Chart or table, for the whole page. In the URL for the same reason every
     other control on this screen is: a dashboard somebody screenshots and
     pastes into a message has to reproduce for the person who opens it, and
     "here are the numbers" is a link, not a description of eight clicks. */
  const mode: FigureMode = params.get("figures") === "table" ? "table" : "chart";
  const assignedTo = params.get("assigned_to");
  const assigneeName = params.get("assignee_name");
  const mineOnly = assignedTo === "me";
  const dossierId = params.get("dossier_id");

  const window_ = React.useMemo(() => {
    // Computed on the TENANT's clock, not the browser's: the server reads a
    // zoneless value on the workplace timezone, and a laptop in another zone
    // must not shift which day the window starts on.
    //
    // "Last 7 Days" is seven days ENDING TODAY: today and the six before it.
    // `to` is exclusive (tomorrow at midnight), so `from` is six days back, not
    // seven; seven back counted eight days under a label promising seven.
    const today = tenantToday(timeZone);
    return {
      from: addTenantDays(today, -(Number(range) - 1)),
      to: addTenantDays(today, 1),
    };
  }, [range, timeZone]);

  const q = useWorkspaceAnalytics({
    from: window_.from,
    to: window_.to,
    audience: audienceParam || undefined,
    status: status || undefined,
    priority: priority || undefined,
    assigned_to: assignedTo || undefined,
    dossier_id: dossierId || undefined,
  });

  const data = q.data;
  const offered = data?.audiences ?? ["mine"];
  const effective = data?.audience ?? audienceParam ?? "mine";
  /*
   * WHO MAY PICK AN EMPLOYEE, AND FROM WHAT.
   *
   * Somebody who may measure only their own work has nobody else to pick, so
   * the filter is not drawn for them at all. Somebody with a wider reach gets
   * the staff search when they may read the employee master (MOD-02) it
   * searches; without that grant the search answered 403 under the box, so
   * they choose instead from the people this read already counted.
   */
  // MOD-02 read is the Employees screen's grant, and the search's route's.
  const canOpen = useCanOpenRoute();
  const mayPickEmployee = offered.length > 1;
  const canSearchStaff = canOpen("/hr/employees");
  const countedPeople = React.useMemo(
    () =>
      (data?.workload ?? [])
        .filter((r): r is typeof r & { user_id: string } => Boolean(r.user_id))
        .map((r) => ({ id: r.user_id, name: r.assignee_name }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    [data],
  );

  function setParam(key: string, value: string | null) {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: true });
  }

  /** An id and the label it is shown by, set or cleared together. Two calls to
   *  `setParam` would write the URL twice and lose the first. */
  function setLabelledParam(
    idKey: string,
    labelKey: string,
    value: { id: string; label: string } | null,
  ) {
    const next = new URLSearchParams(params);
    if (value) {
      next.set(idKey, value.id);
      next.set(labelKey, value.label);
    } else {
      next.delete(idKey);
      next.delete(labelKey);
    }
    setParams(next, { replace: true });
  }

  /**
   * Open the Tasks list filtered exactly the way this metric was counted.
   *
   * The audience travels too. A drill-down that dropped it would show a
   * manager their own work under a figure computed across their team, and the
   * two would disagree for a reason nobody could see.
   */
  /*
   * `extra` names WHICH rows the figure counted (`state` open, overdue,
   * blocked or completed, a completion window, a person, a file), and the
   * list filters on exactly that. A tile that opened `status=TO_DO` for
   * "Open" left In Progress and In Review out of a figure that counted them.
   */
  function drillDown(extra: Record<string, string> = {}) {
    const search = new URLSearchParams({ view: "list" });
    if (effective !== "mine") search.set("audience", effective);
    if (status) search.set("status", status);
    if (priority) search.set("priority", priority);
    if (assignedTo) {
      search.set("assigned_to", assignedTo);
      // The name travels with the id so the list can show whose work it is
      // narrowed to rather than a filter the reader cannot see.
      if (assigneeName) search.set("assignee_name", assigneeName);
    }
    // The file travels too. The ID alone — the list's picker resolves the
    // reference itself, so a drill-down cannot hand it a stale label.
    if (dossierId) search.set("dossier_id", dossierId);
    for (const [k, v] of Object.entries(extra)) search.set(k, v);
    navigate(`/workspace/tasks?${search.toString()}`);
  }

  return (
    <section className={pageShell.wide}>
      <PageHeader
        eyebrow={<HubCrumb area="My Workspace" to="/workspace" />}
        title={tr("Analytics")}
        description={tr("How operational work is moving: what is open, what is late, how long things take, and what is waiting on something else. Every figure is the same tasks the Tasks list shows, counted, and each one opens that list filtered the way it was counted. It is a report on work moving through a process. It is not an appraisal, a rating or a pay decision: those live in Empower HR, behind their own grants.")}
      />
      <HubTabs />

      <div className="mb-4 flex flex-wrap items-end gap-3">
        <Field label={tr("Period")} htmlFor="analytics-range">
          <NativeSelect
            id="analytics-range"
            value={range}
            onChange={(e) => setParam("range", e.target.value === "30" ? null : e.target.value)}
          >
            {RANGES.map((r) => (
              <option key={r.value} value={r.value}>
                {tr(r.label)}
              </option>
            ))}
          </NativeSelect>
        </Field>

        <Field label={tr("Status")} htmlFor="analytics-status">
          <NativeSelect
            id="analytics-status"
            value={status}
            onChange={(e) => setParam("status", e.target.value || null)}
          >
            <option value="">{tr("Every Status")}</option>
            {TASK_STATUSES.map((s) => (
              <option key={s} value={s}>
                {tr(STATUS_LABEL[s])}
              </option>
            ))}
          </NativeSelect>
        </Field>

        <Field label={tr("Priority")} htmlFor="analytics-priority">
          <NativeSelect
            id="analytics-priority"
            value={priority}
            onChange={(e) => setParam("priority", e.target.value || null)}
          >
            <option value="">{tr("Every Priority")}</option>
            {TASK_PRIORITIES.map((p) => (
              <option key={p} value={p}>
                {tr(PRIORITY_LABEL[p])}
              </option>
            ))}
          </NativeSelect>
        </Field>

        {/* The switch offers only what the server said it would honour: the
            same contract the Tasks board uses. Showing "Everyone" to somebody
            the server narrows is a control that appears to work and does not. */}
        {offered.length > 1 && (
          <Segmented
            label={tr("Whose work to measure")}
            value={effective}
            onChange={(v) => setParam("audience", v === "mine" ? null : v)}
            options={offered.map((a) => ({ value: a, label: tr(AUDIENCE_LABEL[a]) }))}
          />
        )}

        {/* ONE of these, for the page. There were eight, one above every
            figure. See the note on `FigureWithTable`. */}
        <Segmented
          label={tr("How to show the figures")}
          value={mode}
          onChange={(v) => setParam("figures", v === "table" ? "table" : null)}
          className="ml-auto"
          options={[
            { value: "chart", label: tr("Charts") },
            { value: "table", label: tr("Tables") },
          ]}
        />
      </div>

      {/* WHOSE work, and on WHICH file. Both narrow every figure below rather
          than one panel each — a filter honoured by one chart and ignored by
          the other seven is the disagreement this screen exists not to ship. */}
      <div className="mb-4 flex flex-wrap items-end gap-3">
        {(assignedTo || mayPickEmployee) && (
        <div className="min-w-[15rem]">
          {assignedTo ? (
            <Field label={tr("Employee")} htmlFor="analytics-employee">
              <div
                id="analytics-employee"
                className="flex items-center justify-between gap-2 rounded-md border px-3 py-2 text-sm"
              >
                <span className="min-w-0 truncate">
                  {mineOnly ? tr("Me") : assigneeName || tr("Selected employee")}
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setLabelledParam("assigned_to", "assignee_name", null)}
                >
                  {tr("Clear")}
                </Button>
              </div>
            </Field>
          ) : canSearchStaff ? (
            <EmployeePicker
              id="analytics-employee"
              label={tr("Employee")}
              placeholder={tr("Everyone. Search staff by name or job title…")}
              requireAccount
              onPick={(e) => {
                // A task is assigned to a LOGIN, so an employee with no account
                // can hold none — `requireAccount` keeps those out of the list
                // rather than offering a filter that returns nothing.
                if (!e.account_user_id) return;
                setLabelledParam("assigned_to", "assignee_name", {
                  id: e.account_user_id,
                  label: e.full_name || tr("Selected employee"),
                });
              }}
            />
          ) : (
            <Field label={tr("Employee")} htmlFor="analytics-employee">
              <NativeSelect
                id="analytics-employee"
                value=""
                onChange={(e) => {
                  const person = countedPeople.find((p) => p.id === e.target.value);
                  if (person) {
                    setLabelledParam("assigned_to", "assignee_name", {
                      id: person.id,
                      label: person.name,
                    });
                  }
                }}
              >
                <option value="">{tr("Everyone")}</option>
                {countedPeople.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </NativeSelect>
            </Field>
          )}
        </div>
        )}

        <div className="min-w-[15rem]">
          <OperationsFilePicker
            id="analytics-file"
            label={tr("Operations File")}
            placeholder={tr("Every file. Search ref, client, B/L…")}
            value={dossierId}
            onSelect={(file) => setParam("dossier_id", file.dossier_id)}
            onClear={() => setParam("dossier_id", null)}
          />
        </div>
      </div>

      {/*
        The one case where an empty dashboard is the filter working correctly
        rather than failing. `mine` measures YOUR work; the server applies a
        chosen employee on top of that, so asking for somebody else's while
        measuring your own can only return the overlap — usually nothing. Said
        here, at the control, because zeros across eight panels is otherwise
        indistinguishable from a broken read.
      */}
      {assignedTo && !mineOnly && effective === "mine" && offered.length > 1 && (
        <Callout tone="warn">
          {tv(
            "You are measuring your own work, so {{who}}’s tasks are counted only where they overlap with yours. Switch to {{audience}} to see all of them.",
            {
              who: assigneeName || tr("that employee"),
              audience: tr(
                AUDIENCE_LABEL[offered.find((a) => a !== "mine") ?? "team"],
              ),
            },
          )}
        </Callout>
      )}

      {q.error ? (
        /* One read was the deliberate PR 2 choice — one instant, one predicate,
           panels cannot disagree — and its failure story is the whole screen,
           not six inline gaps the reader has to assemble. So the error NAMES
           the read that failed and states what each panel underneath was about
           to show, rather than leaving "Something went wrong" to stand for all
           of them. `ScreenError` is the right primitive (it handles the offline /
           retry states for free), but the shared `message` alone cannot say
           which of the six panels was the casualty, because they share one
           endpoint. The `Panel` copy does that explicitly. */
        <Panel title={tr("Analytics")}>
          <ScreenError
            message={
              tr(
                "The analytics read could not be answered. It is one authorised query, and it feeds every panel on this screen: open, overdue, blocked, throughput, cycle time and workload.",
              ) +
              " " +
              q.error.message
            }
            what={tr("Your analytics")}
            onRetry={() => void q.refetch()}
          />
        </Panel>
      ) : q.isLoading || !data ? (
        <Panel title={tr("Analytics")}>
          <LoadingRow label={tr("Counting your work…")} />
        </Panel>
      ) : (
        <div className="space-y-4">
          {data.window.clamped && (
            <Callout tone="warn">
              {tv(
                "That period is wider than this report will cover, so it has been narrowed to the last {{days}} days.",
                { days: data.window.max_days },
              )}
            </Callout>
          )}

          <SummaryStrip data={data} onDrill={drillDown} />

          <AnalyticsPager>
            <ThroughputPanel data={data} mode={mode} />
            <OverdueAgingPanel data={data} onDrill={drillDown} mode={mode} />
            <WorkloadPanel data={data} onDrill={drillDown} mode={mode} />
            <WorkByFilePanel data={data} onDrill={drillDown} mode={mode} />
            <CycleTimePanel data={data} mode={mode} />
            <BurndownPanel data={data} mode={mode} />
            <BlockedPanel
              data={data}
              timeZone={timeZone}
              mode={mode}
              audience={effective}
              onDrill={drillDown}
            />
          </AnalyticsPager>

          {dossierId && (
            <ByMilestonePanel data={data} onDrill={drillDown} mode={mode} />
          )}

          {/* Provenance, which is data rather than explanation: which clock and
              which window these figures were counted on. What they cover, and
              why they match the Tasks list, is in the page description. */}
          <p className="micro">{windowFooter(data.window)}</p>
        </div>
      )}
    </section>
  );
}

/* ── the headline strip ───────────────────────────────────────────────────── */

/**
 * Four numbers, each a button.
 *
 * They are buttons rather than read-outs because a figure you cannot open is a
 * figure you cannot check, and "is that really seventeen?" is the first
 * question anybody asks a dashboard.
 *
 * ── NUMBERS, WITH THE DEFINITIONS BEHIND ONE ⓘ ─────────────────────────────
 *
 * Each tile printed a caption under its figure — "Not done and not cancelled.",
 * "Open, with a deadline already past." — so the first thing on a dashboard was
 * four numbers wearing four sentences. The definitions are worth having: what
 * counts as overdue is a real question, and the answer is why this screen and
 * the Tasks list agree. They are worth having ONCE, on request, which is what
 * the ⓘ beside the strip is.
 *
 * The ⓘ is a SIBLING of the heading, never a child of it: inside, its
 * `aria-label` joins the heading's accessible name and "Headline Figures"
 * starts announcing as "Headline Figures About the headline figures".
 */
function SummaryStrip({
  data,
  onDrill,
}: {
  data: AnalyticsResponse;
  onDrill: (extra?: Record<string, string>) => void;
}) {
  const cards: { key: string; label: string; value: number; drill: Record<string, string> }[] = [
    // `trc`, not `tr`: `strings."Open"` is "Ouvrir", the verb every button
    // rendering it means. These four are states. See trc() in lib/i18n.ts.
    //
    // Each drill names the rows its figure counted, so the list it opens
    // totals the number on the tile (see `drillDown`).
    { key: "open", label: "Open", value: data.summary.open, drill: { state: "open" } },
    { key: "overdue", label: "Overdue", value: data.summary.overdue, drill: { state: "overdue", sort: "due_asc" } },
    { key: "blocked", label: "Blocked", value: data.summary.blocked, drill: { state: "blocked" } },
    {
      key: "completed",
      label: "Completed",
      value: data.summary.completed,
      // The very instants the figure was counted between, not two days the
      // list would read again on a different clock.
      drill: { state: "completed", completed_from: data.window.from, completed_to: data.window.to },
    },
  ];
  return (
    <section aria-labelledby="analytics-headline">
      <div className="mb-2 flex items-center gap-1.5">
        <h2 id="analytics-headline" className="micro">
          {tr("Headline Figures")}
        </h2>
        <InfoHint label={tr("About the headline figures")}>
          {tr(
            "Open is not done and not cancelled. Overdue is open with a deadline already past. Blocked is waiting on a task that is not finished. Completed is finished inside this period. Every one of them opens the Tasks list counted the same way.",
          )}
        </InfoHint>
      </div>
      <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {cards.map((c) => (
          <li key={c.key}>
            <button
              type="button"
              onClick={() => onDrill(c.drill)}
              className="w-full rounded-lg border bg-card/40 px-4 py-3 text-left transition-colors hover:border-primary"
            >
              <span className="micro block">{trc(c.label, "state")}</span>
              <span className="num block text-2xl font-medium">{c.value}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/* ── the six panels ───────────────────────────────────────────────────────── */

function ThroughputPanel({ data, mode }: { data: AnalyticsResponse; mode: FigureMode }) {
  const rows = data.throughput;
  const points: BarsPoint[] = rows.map((r) => ({ label: dayAxis(r.day), values: { completed: r.completed } }));
  // Every day of the period is a row now, quiet ones as zeros, so "nothing
  // completed" is every row at zero rather than no rows at all.
  const total = rows.reduce((n, r) => n + r.completed, 0);
  const series: BarsSeries[] = [{ key: "completed", tone: "accent", label: tr("Completed") }];
  return (
    <Panel
      title={tr("Throughput")}
      action={<ChartActions help={CHART_HELP.throughput} />}
      className="min-w-0 overflow-hidden"
    >
      <FigureWithTable
        mode={mode}
        chartTitle={tr("Completed per Day")}
        ariaLabel={tv("Tasks completed on each of {{days}} days in the selected period.", { days: rows.length })}
        empty={total === 0}
        emptyTitle={tr("Nothing completed yet")}
        emptyHint={tr("Finish a task in this period and it appears here the same day.")}
        chart={<SeriesBars data={points} series={series} height={200} />}
        columns={[tr("Day"), tr("Completed")]}
        rows={rows.map((r) => [dateDmy(r.day), String(r.completed)])}
        caption={tr("Tasks completed per day")}
      />
    </Panel>
  );
}

function OverdueAgingPanel({
  data,
  onDrill,
  mode,
}: {
  data: AnalyticsResponse;
  mode: FigureMode;
  onDrill: (extra?: Record<string, string>) => void;
}) {
  const rows = data.overdue_aging;
  const points: BarsPoint[] = rows.map((r) => ({
    label: bucketLabel(r.bucket),
    values: { tasks: r.tasks },
    // The oldest band wears the bad tone because that is a genuine state, and
    // it sits beside its own label and number — never colour alone.
    tones: r.bucket === "30+" ? { tasks: "bad" } : r.bucket === "8-30" ? { tasks: "warn" } : undefined,
  }));
  const total = rows.reduce((n, r) => n + r.tasks, 0);
  return (
    <Panel
      title={tr("Overdue Aging")}
      action={
        <ChartActions help={CHART_HELP.overdue}>
          {total > 0 ? (
            <Button size="sm" variant="outline" onClick={() => onDrill({ state: "overdue", sort: "due_asc" })}>
              {tr("Open the List")}
            </Button>
          ) : undefined}
        </ChartActions>
      }
      className="min-w-0 overflow-hidden"
    >
      <FigureWithTable
        mode={mode}
        chartTitle={tr("Overdue by Age")}
        ariaLabel={tv("{{total}} overdue tasks grouped into five age bands.", { total })}
        empty={total === 0}
        emptyTitle={tr("Nothing is late")}
        emptyHint={tr("Every open task with a deadline is still inside it.")}
        chart={<SeriesBars data={points} series={[{ key: "tasks", tone: "warn", label: tr("Overdue Tasks") }]} height={200} />}
        columns={[tr("Days Late"), tr("Tasks")]}
        rows={rows.map((r) => [bucketLabel(r.bucket), String(r.tasks)])}
        caption={tr("Overdue tasks by age band")}
      />
    </Panel>
  );
}

function WorkloadPanel({
  data,
  onDrill,
  mode,
}: {
  data: AnalyticsResponse;
  mode: FigureMode;
  onDrill: (extra?: Record<string, string>) => void;
}) {
  const rows = data.workload;
  const points: BarsPoint[] = rows.map((r) => ({
    label: r.assignee_name,
    values: { open: r.open_tasks, overdue: r.overdue_tasks, blocked: r.blocked_tasks },
  }));
  const series: BarsSeries[] = [
    { key: "open", tone: "accent", label: trc("Open", "state") },
    { key: "overdue", tone: "bad", label: tr("Overdue") },
    { key: "blocked", tone: "warn", label: tr("Blocked") },
  ];
  return (
    <Panel
      title={tr("Workload")}
      action={<ChartActions help={CHART_HELP.workload} />}
      className="min-w-0 overflow-hidden"
    >
      <FigureWithTable
        mode={mode}
        chartTitle={tr("Open Work by Assignee")}
        ariaLabel={tv("Open, overdue and blocked task counts for {{n}} assignees.", { n: rows.length })}
        empty={rows.length === 0}
        emptyTitle={tr("No open work")}
        emptyHint={tr("No assigned task matching these filters is still open.")}
        chart={<SeriesBars data={points} series={series} height={240} />}
        columns={[tr("Assignee"), trc("Open", "state"), tr("Overdue"), tr("Blocked"), ""]}
        rows={rows.map((r) => [
          r.assignee_name,
          String(r.open_tasks),
          String(r.overdue_tasks),
          String(r.blocked_tasks),
          r.user_id ? (
            <button
              key={r.user_id}
              type="button"
              className="micro text-primary-ink underline"
              // The NAME rides along too, and must: `drillDown` seeds the
              // filter's own assignee name first, so a row that overrode only
              // the id would open a list labelled with somebody else.
              onClick={() =>
                onDrill({
                  state: "open",
                  assigned_to: r.user_id as string,
                  assignee_name: r.assignee_name,
                })
              }
            >
              {tr("Open")}
            </button>
          ) : (
            ""
          ),
        ])}
        caption={tr("Open work by assignee")}
      />
      <CutNotice
        shown={rows.length}
        total={data.totals?.workload ?? rows.length}
        onOpen={() => onDrill({ state: "open" })}
      />
    </Panel>
  );
}

/**
 * Work by operations file — the panel the task↔file link exists for (13920).
 *
 * ── ORDERED BY TROUBLE, NOT BY VOLUME ──────────────────────────────────────
 *
 * Overdue first, then open. The question this panel is opened with is "which
 * file is in trouble this morning", and a file with forty tasks and none late
 * needs nobody. Sorting by volume would put it at the top every day and bury
 * the three-task file whose customs deadline passed on Friday.
 *
 * ── LINKED WORK ONLY, AND THE PANEL SAYS SO ────────────────────────────────
 *
 * Tasks with no file are absent by construction (the server's `by_file` is
 * scoped to linked work). That is deliberate — the alternative is one
 * enormous "No file" row, made of every personal reminder in the tenant,
 * dwarfing every real file and answering nothing. The subtitle states it so
 * the reader is never left to work out why these counts are smaller than the
 * summary strip above.
 *
 * Every row drills into the Tasks list narrowed to that file, so a count here
 * and the rows a reader can page through are one statement, not two.
 */
function WorkByFilePanel({
  data,
  onDrill,
  mode,
}: {
  data: AnalyticsResponse;
  mode: FigureMode;
  onDrill: (extra: Record<string, string>) => void;
}) {
  /*
   * `?? []` and not a bare read. This is a PWA: a response cached before this
   * panel shipped has no `by_file`, and the whole dashboard is ONE query — so
   * an undefined here is not a blank panel, it is a white screen where eight
   * panels were. The type says the field is always sent, and the server always
   * sends it; the fallback is for the copy of yesterday's answer sitting in a
   * service worker, which no type can reach.
   */
  const rows = data.by_file ?? [];
  const points: BarsPoint[] = rows.map((r) => ({
    label: r.label,
    values: { open: r.open_tasks, overdue: r.overdue_tasks, blocked: r.blocked_tasks },
  }));
  const series: BarsSeries[] = [
    { key: "open", tone: "accent", label: trc("Open", "state") },
    { key: "overdue", tone: "bad", label: tr("Overdue") },
    { key: "blocked", tone: "warn", label: tr("Blocked") },
  ];
  return (
    <Panel
      title={tr("Work by Operations File")}
      action={<ChartActions help={CHART_HELP.byFile} />}
      className="min-w-0 overflow-hidden"
    >
      <FigureWithTable
        mode={mode}
        chartTitle={tr("Open Work by Operations File")}
        ariaLabel={tv("Open, overdue and blocked task counts for {{n}} operations files.", { n: rows.length })}
        empty={rows.length === 0}
        emptyTitle={tr("No work linked to a file")}
        emptyHint={tr("Link a task to an operations file and it will be counted here.")}
        chart={<SeriesBars data={points} series={series} height={240} />}
        columns={[tr("File"), tr("Client"), trc("Open", "state"), tr("Overdue"), tr("Done"), ""]}
        rows={rows.map((r) => [
          r.label,
          r.client_name ?? "—",
          String(r.open_tasks),
          String(r.overdue_tasks),
          String(r.completed_tasks),
          <button
            key={r.dossier_id}
            type="button"
            className="micro text-primary-ink underline"
            onClick={() => onDrill({ state: "open", dossier_id: r.dossier_id })}
          >
            {tr("Open")}
          </button>,
        ])}
        caption={tr("Open work by operations file")}
      />
      <CutNotice
        shown={rows.length}
        total={data.totals?.by_file ?? rows.length}
        onOpen={() => onDrill({ state: "open", has_file: "true" })}
      />
    </Panel>
  );
}

/**
 * Where the work sits along ONE file's chain (13920).
 *
 * Rendered only when a file is picked, and computed only then, because
 * milestone labels repeat across files: every sea export has a "Customs
 * cleared", so a tenant-wide grouping would add unrelated shipments together
 * under one heading and present the sum as a stage's backlog. Narrowed to a
 * file the labels are unique and the grouping means what it reads as.
 *
 * "No milestone" is a real row, not a gap — work on the file as a whole is the
 * most common shape a link takes, and dropping it would make this panel
 * disagree with the file's own Tasks tab.
 */
function ByMilestonePanel({
  data,
  onDrill,
  mode,
}: {
  data: AnalyticsResponse;
  mode: FigureMode;
  onDrill: (extra: Record<string, string>) => void;
}) {
  const rows = data.by_milestone ?? [];
  const points: BarsPoint[] = rows.map((r) => ({
    label: r.label,
    values: { open: r.open_tasks, overdue: r.overdue_tasks },
  }));
  const series: BarsSeries[] = [
    { key: "open", tone: "accent", label: trc("Open", "state") },
    { key: "overdue", tone: "bad", label: tr("Overdue") },
  ];
  return (
    <Panel
      title={tr("Work by Milestone")}
      action={<ChartActions help={CHART_HELP.milestone} />}
      className="min-w-0 overflow-hidden"
    >
      <FigureWithTable
        mode={mode}
        chartTitle={tr("Open Work by Milestone")}
        ariaLabel={tv("Open and overdue task counts across {{n}} milestones of this file.", { n: rows.length })}
        empty={rows.length === 0}
        emptyTitle={tr("No work on this file")}
        emptyHint={tr("No task matching these filters is linked to the file you picked.")}
        chart={<SeriesBars data={points} series={series} height={200} />}
        columns={[tr("Milestone"), trc("Open", "state"), tr("Overdue"), tr("Total"), ""]}
        rows={rows.map((r) => [
          r.label,
          String(r.open_tasks),
          String(r.overdue_tasks),
          String(r.total_tasks),
          r.milestone_instance_id ? (
            <button
              key={r.milestone_instance_id}
              type="button"
              className="micro text-primary-ink underline"
              onClick={() =>
                onDrill({
                  state: "open",
                  milestone_instance_id: r.milestone_instance_id as string,
                  // The label travels with the id for the same reason the
                  // file's reference does: the list has no way to resolve one
                  // and would otherwise show a narrowing it cannot name.
                  milestone_label: r.label,
                })
              }
            >
              {tr("Open")}
            </button>
          ) : (
            ""
          ),
        ])}
        caption={tr("Open work by milestone")}
      />
    </Panel>
  );
}

function CycleTimePanel({ data, mode }: { data: AnalyticsResponse; mode: FigureMode }) {
  const rows = data.cycle_time.buckets;
  const total = rows.reduce((n, r) => n + r.tasks, 0);
  const points: BarsPoint[] = rows.map((r) => ({
    label: bucketLabel(r.bucket),
    values: { tasks: r.tasks },
  }));
  return (
    <Panel
      title={tr("Cycle Time")}
      /* A FIGURE, not a paragraph. The median is this panel's headline and the
         only subtitle on the screen that was carrying data rather than
         explanation; why a median and not a mean is in the ⓘ. */
      subtitle={
        data.cycle_time.median_days === null
          ? undefined
          : tv("Median {{days}} days", { days: data.cycle_time.median_days })
      }
      action={<ChartActions help={CHART_HELP.cycle} />}
      className="min-w-0 overflow-hidden"
    >
      <FigureWithTable
        mode={mode}
        chartTitle={tr("Time to Complete")}
        ariaLabel={tv("{{total}} completed tasks grouped by how many days they took.", { total })}
        empty={total === 0}
        emptyTitle={tr("Nothing finished yet")}
        emptyHint={tr("Complete a task in this period to see how long work is taking.")}
        chart={<SeriesBars data={points} series={[{ key: "tasks", tone: "accent", label: tr("Tasks") }]} height={200} />}
        columns={[tr("Days to Complete"), tr("Tasks"), tr("Average Days")]}
        rows={rows.map((r) => [
          bucketLabel(r.bucket),
          String(r.tasks),
          r.avg_days === undefined ? "—" : String(r.avg_days),
        ])}
        caption={tr("Completed tasks by cycle time")}
      />
    </Panel>
  );
}

function BurndownPanel({ data, mode }: { data: AnalyticsResponse; mode: FigureMode }) {
  const rows = data.burndown.days;
  const points: TrendPoint[] = rows.map((d) => ({ label: dayAxis(d.day), value: d.open }));
  // Every day is a row (zeros included), so "no movement" is a period in which
  // nothing was created or completed, not an empty array.
  const moved = rows.some((d) => d.created > 0 || d.completed > 0);
  return (
    <Panel
      title={tr("Burn-down")}
      action={<ChartActions help={CHART_HELP.burndown} />}
      className="min-w-0 overflow-hidden"
    >
      <FigureWithTable
        mode={mode}
        chartTitle={tr("Open Work over Time")}
        ariaLabel={tv("Open task backlog across {{days}} days, starting from {{start}}.", { days: rows.length, start: data.burndown.open_at_start })}
        empty={!moved}
        emptyTitle={tr("No movement in this period")}
        emptyHint={tr("Nothing was created or completed, so the backlog did not move.")}
        chart={<Trend data={points} height={200} valueLabel={tr("Open work")} />}
        columns={[tr("Day"), tr("Created"), tr("Completed"), tr("Still Open")]}
        rows={rows.map((d) => [dateDmy(d.day), String(d.created), String(d.completed), String(d.open)])}
        caption={tv("Backlog movement, opening at {{start}}", { start: data.burndown.open_at_start })}
      />
    </Panel>
  );
}

/**
 * Blocked work answers two questions in one card: the chart locates the jam;
 * selecting one bar reveals the actual tasks and their COMPLETE blockage notes.
 * The labelled buttons mirror every bar, so the same interaction is available
 * to touch, keyboard and assistive-technology users.
 */
function BlockedPanel({
  data,
  timeZone,
  mode,
  audience,
  onDrill,
}: {
  data: AnalyticsResponse;
  timeZone: string;
  mode: FigureMode;
  /** The reach the panel was counted at. It travels into the task it opens,
   *  or a colleague's task counted under My Team opens as not found. */
  audience: Audience;
  onDrill: (extra?: Record<string, string>) => void;
}) {
  const navigate = useNavigate();
  const openTask = (row: AnalyticsResponse["blocked"][number]) =>
    navigate(taskHref(row.link_url || `/workspace/tasks?task=${row.task_id}`, audience));
  const rows = data.blocked;
  const [filter, setFilter] = React.useState<string | null>(null);

  /* ONE word for "nobody", used by the grouping key, the chart's point label
   * and the row filter alike.
   *
   * It has to be one binding, not three `tr("Unassigned")` calls: the chip, the
   * bar and `visibleRows` compare STRINGS, and a group keyed on the translated
   * word against a filter comparing the English one matches nothing. In English
   * the two are identical, so the whole class of bug is invisible until the
   * French build, where selecting the unassigned chip would show no rows at
   * all. In the memo's deps for the same reason: a language switch with a chip
   * already selected has to re-key the groups.
   */
  const unassigned = tr("Unassigned");

  const byAssignee = React.useMemo(() => {
    const grouped = new Map<string, { count: number; noted: number }>();
    for (const row of rows) {
      const name = row.assigned_to_name || unassigned;
      const current = grouped.get(name) || { count: 0, noted: 0 };
      current.count += 1;
      if (row.blockage_note) current.noted += 1;
      grouped.set(name, current);
    }
    return Array.from(grouped.entries())
      .map(([name, values]) => ({ name, ...values }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  }, [rows, unassigned]);

  const points: BarsPoint[] = byAssignee.map((group) => ({
    // Keep the full value here. The shared chart shortens only the painted axis
    // label, while clicks still return the exact assignee used by the rows.
    label: group.name,
    values: { blocked: group.count },
  }));
  const visibleRows = filter
    ? rows.filter((row) => (row.assigned_to_name || unassigned) === filter)
    : rows;
  const selectAssignee = (name: string) =>
    setFilter((current) => (current === name ? null : name));

  if (rows.length === 0) {
    return (
      <Panel
        title={tr("Blocked Work")}
        action={<ChartActions help={CHART_HELP.blocked} />}
        className="min-w-0 overflow-hidden"
      >
        <EmptyState
          title={tr("Nothing is blocked")}
          hint={tr("No open task is waiting on an unresolved dependency or carrying a blockage.")}
        />
      </Panel>
    );
  }

  const chart = (
    <SeriesBars
      data={points}
      series={[{ key: "blocked", tone: "warn", label: tr("Blocked") }]}
      height={200}
      selectedLabel={filter}
      onPointClick={(point) => selectAssignee(point.label)}
    />
  );

  return (
    <Panel
      title={tr("Blocked Work")}
      action={<ChartActions help={CHART_HELP.blocked} />}
      className="min-w-0 overflow-hidden"
    >
      <FigureWithTable
        mode={mode}
        chartTitle={tr("Blocked by Assignee")}
        ariaLabel={tv("{{total}} blocked tasks across {{people}} assignees. Select a bar or assignee button to read the blockage notes.", { total: rows.length, people: byAssignee.length })}
        empty={false}
        emptyTitle={tr("Nothing is blocked")}
        emptyHint={tr("No open task is blocked.")}
        chart={chart}
        columns={[tr("Task"), tr("Assignee"), tr("Waiting on / Note"), tr("Since")]}
        rows={visibleRows.map((row) => [
          <button
            key={`${row.task_id}-title`}
            type="button"
            className="text-left text-primary-ink underline"
            onClick={() => openTask(row)}
          >
            {row.title}
          </button>,
          row.assigned_to_name ?? tr("Nobody yet"),
          <span
            key={`${row.task_id}-wait`}
            className="inline-flex max-w-72 flex-col gap-1 whitespace-normal"
          >
            {row.blocking_count > 0 && (
              <Pill tone={row.blocking_count > 1 ? "bad" : "warn"}>
                {tv(
                  row.blocking_count === 1 ? "{{n}} task" : "{{n}} tasks",
                  { n: row.blocking_count },
                )}
              </Pill>
            )}
            <span className="break-words text-xs leading-relaxed text-muted-foreground">
              {row.blockage_note || tr("No separate blockage note recorded.")}
            </span>
          </span>,
          row.blocked_since
            ? tenantDateTimeFmt(row.blocked_since, timeZone)
            : "—",
        ])}
        caption={tr("Blocked tasks and their blockage notes")}
      />
      <CutNotice
        shown={rows.length}
        total={data.totals?.blocked ?? rows.length}
        onOpen={() => onDrill({ state: "blocked" })}
      />

      {/* ── THE CHIP ROW, WITHOUT ITS INSTRUCTIONS ────────────────────────────
       *
       * It carried an `<h3>Read blockage notes</h3>` and "Choose the assignee
       * whose bar you want to inspect." above a row of buttons reading
       * "Marie · 3", and a dashed box below it reading "Tap a chart bar or an
       * assignee above to reveal full notes and task details here." Three
       * pieces of copy explaining a row of buttons directly beside them: rung
       * one of the ladder, which is to delete it. The heading stays as an
       * accessible name on the group, where it does the work it was added for
       * and takes no space. What each chip is FOR is in the ⓘ at the top of
       * the panel ("Tap a bar or assignee button to read every full note").
       */}
      <div className="mt-4 border-t pt-4">
        <div
          className="flex flex-wrap items-center gap-2"
          role="group"
          aria-label={tr("Read blockage notes, by assignee")}
        >
          {byAssignee.map((group) => (
            <button
              key={group.name}
              type="button"
              aria-pressed={filter === group.name}
              onClick={() => selectAssignee(group.name)}
              className={cn(
                "min-h-9 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                filter === group.name
                  ? "border-primary bg-primary text-primary-foreground"
                  : "bg-card text-foreground hover:border-primary/40 hover:bg-accent",
              )}
            >
              {group.name} · {group.count}
              <span className="sr-only">
                {tv(
                  group.count === 1
                    ? " blocked task, {{noted}} with notes"
                    : " blocked tasks, {{noted}} with notes",
                  { noted: group.noted },
                )}
              </span>
            </button>
          ))}
          {filter && (
            <button
              type="button"
              onClick={() => setFilter(null)}
              className="min-h-9 shrink-0 px-2 text-xs font-medium text-primary-ink underline underline-offset-2"
            >
              {tr("Clear")}
            </button>
          )}
        </div>

        {filter ? (
          <section
            aria-live="polite"
            aria-label={tv("Blockage details for {{who}}", { who: filter })}
            className="mt-4 rounded-xl border border-[rgb(var(--warn-fill)_/_0.35)] bg-[rgb(var(--warn-fill)_/_0.06)] p-3 sm:p-4"
          >
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="micro text-[rgb(var(--warn))]">
                  {tr("Selected Assignee")}
                </p>
                <h4 className="font-semibold text-foreground">{filter}</h4>
              </div>
              <Pill tone="warn">
                {tv(
                  visibleRows.length === 1
                    ? "{{n}} blocked task"
                    : "{{n}} blocked tasks",
                  { n: visibleRows.length },
                )}
              </Pill>
            </div>

            <ul className="space-y-3">
              {visibleRows.map((row) => (
                <li
                  key={row.task_id}
                  className="rounded-lg border bg-card p-3 shadow-[var(--shadow-s)]"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="font-medium leading-snug text-foreground">
                        {row.title}
                      </p>
                      <p className="mt-1 text-xs text-muted-foreground">
                        {row.blocked_since
                          ? tv("Blocked since {{when}}", {
                              when: tenantDateTimeFmt(row.blocked_since, timeZone),
                            })
                          : tr("Blocked start time not recorded")}
                      </p>
                    </div>
                    {row.blocking_count > 0 && (
                      <Pill tone={row.blocking_count > 1 ? "bad" : "warn"}>
                        {tv("Waiting on {{n}}", { n: row.blocking_count })}
                      </Pill>
                    )}
                  </div>

                  <div className="mt-3 rounded-md border-l-4 border-[rgb(var(--warn-fill))] bg-muted/50 px-3 py-2.5">
                    <p className="micro font-semibold text-muted-foreground">
                      {tr("Blockage Note")}
                    </p>
                    <p className="mt-1 whitespace-pre-wrap break-words text-sm leading-relaxed text-foreground">
                      {row.blockage_note ||
                        (row.blocking_count > 0
                          ? tr("Waiting for the linked prerequisite task to be finished. No separate note was recorded.")
                          : tr("No blockage note was recorded."))}
                    </p>
                  </div>

                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                    <p className="text-xs text-muted-foreground">
                      {row.blockage_eta
                        ? tv("Expected release: {{when}}", {
                            when: tenantDateTimeFmt(row.blockage_eta, timeZone),
                          })
                        : tr("No release estimate recorded")}
                    </p>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => openTask(row)}
                    >
                      {tr("Open Task")}
                      <ArrowRightIcon width={15} height={15} />
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
      </div>
    </Panel>
  );
}

/* ── the chart/table pair ─────────────────────────────────────────────────── */

/** A task's link with the audience it was counted at, unless that is "mine",
 *  which the Tasks page assumes anyway. */
function taskHref(href: string, audience: Audience): string {
  if (audience === "mine") return href;
  const [path, query = ""] = href.split("?");
  const search = new URLSearchParams(query);
  search.set("audience", audience);
  return `${path}?${search.toString()}`;
}

/**
 * Says when a panel is showing the first rows of a longer list, and opens the
 * whole of it. The server caps Workload and Work by Operations File at 25 rows
 * and Blocked Work at 50; a cut list drawn without a word reads as the whole.
 */
function CutNotice({
  shown,
  total,
  onOpen,
}: {
  shown: number;
  total: number;
  onOpen: () => void;
}) {
  if (total <= shown) return null;
  return (
    <div className="mt-3 flex flex-wrap items-center gap-2">
      <span className="micro">{tv("Showing {{shown}} of {{total}}", { shown, total })}</span>
      <Button type="button" size="sm" variant="ghost" onClick={onOpen}>
        {tr("Open the List")}
      </Button>
    </div>
  );
}

/** A tenant day (`YYYY-MM-DD`) as a chart axis reads it: day first, and
 *  short enough for thirty bars ("08/12"). The table beside it prints the
 *  whole `dateDmy`. */
function dayAxis(day: string): string {
  return dateDmy(day).slice(0, 5);
}

/**
 * Which clock and which days these figures were counted on: "Counted on
 * Douala time, 02/12/2026 to 08/12/2026."
 *
 * The window's `to` is exclusive (tomorrow at midnight), so the last day
 * printed is the one the instant before it falls on. Printing `to` itself
 * named a day the figures do not include, at a time nobody chose.
 */
function windowFooter(w: AnalyticsResponse["window"]): string {
  const zone = w.timezone;
  const first = tenantDay(w.from, zone);
  const last = tenantDay(new Date(new Date(w.to).getTime() - 1), zone);
  return tv("Counted on {{city}} time, {{from}} to {{to}}.", {
    city: zoneCity(zone) || zone,
    from: dateDmy(first),
    to: dateDmy(last),
  });
}

/** Band keys as a person reads them. The server sends stable keys; the words
 *  live here beside the other words, where a copy change needs no deployment
 *  of the API. */
const BUCKET_LABEL: Record<string, string> = {
  "<1": "Under a Day",
  "1-2": "1 to 2 Days",
  "3-7": "3 to 7 Days",
  "8-30": "8 to 30 Days",
  "30+": "Over 30 Days",
};

/** The band's words, translated. A server key the dictionary has no word for
 *  renders as the key rather than as nothing. */
function bucketLabel(bucket: string): string {
  const word = BUCKET_LABEL[bucket];
  return word ? tr(word) : bucket;
}

/**
 * One figure, drawn twice: as a chart, and as a real table.
 *
 * ── WHY THE TABLE IS ALWAYS BUILT AND NEVER A FALLBACK ─────────────────────
 *
 * A "chart or table" toggle where the table only exists in the alternative
 * branch means the accessible version is the one nobody looks at, and it rots.
 * Both are rendered from ONE array, so a bug in the numbers is a bug in both
 * and is therefore visible to the person maintaining them.
 *
 * The toggle is a real control rather than a screen-reader-only escape hatch
 * because sighted readers want the numbers too: "is that bar 40 or 45" is the
 * most common question a bar chart provokes.
 *
 * ── ONE TOGGLE, FOR THE PAGE ───────────────────────────────────────────────
 *
 * It used to be eight: a `<Segmented>` of its own above every figure, each
 * holding its own `useState`. That is ~32px of chrome repeated eight times on a
 * screen whose complaint was chrome, and it made the common intent the
 * expensive one — "show me the numbers" meant eight clicks, and reading the
 * dashboard as numbers was something nobody did twice. The mode is a property
 * of how the reader wants to read the PAGE, so it is held once, beside the
 * filters, and every figure follows it.
 */
function FigureWithTable({
  chartTitle,
  ariaLabel,
  chart,
  columns,
  rows,
  caption,
  empty,
  emptyTitle,
  emptyHint,
  mode,
}: {
  chartTitle: string;
  ariaLabel: string;
  chart: React.ReactNode;
  columns: string[];
  rows: React.ReactNode[][];
  caption: string;
  empty: boolean;
  emptyTitle: string;
  emptyHint: string;
  /** Chart or table, decided ONCE for the page. See `AnalyticsPage`. */
  mode: FigureMode;
}) {
  if (empty) return <EmptyState title={emptyTitle} hint={emptyHint} />;
  if (mode === "chart") {
    // h3: the panel around it is the h2, so h4 would skip a level and
    // invent a subsection that is not there.
    return (
      <Chart title={chartTitle} ariaLabel={ariaLabel} height={220} titleAs="h3">
        {chart}
      </Chart>
    );
  }
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr className="border-b text-left">
            {columns.map((c, i) => (
              <th key={c || `col-${i}`} scope="col" className="micro py-1.5 pr-3 font-medium">
                {c}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((cells, i) => (
            <tr key={`row-${i}`} className="border-b last:border-0">
              {cells.map((cell, j) => (
                <td key={`cell-${i}-${j}`} className={j === 0 ? "py-1.5 pr-3" : "num py-1.5 pr-3"}>
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
