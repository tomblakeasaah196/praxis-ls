/**
 * Today — the merged surface, and the reason tasks and events share a page.
 *
 * ── ONE LIST, NOT TWO PANELS ───────────────────────────────────────────────
 *
 * A fitting at 10:00 and a task due at 17:00 are the same kind of thing to the
 * person living the day: something that will want them at a time. One list in
 * time order does not ask the reader to hold two panels in their head — which
 * is the whole argument for these two features living under one roof. The
 * server does the interleaving (`GET /workspace/day`), so the ordering rule is
 * written once and tested once.
 *
 * ── WHAT SITS BESIDE THE LIST, AND WHY IT IS NOT IN IT ─────────────────────
 *
 * "Awaiting me", "Unread alerts", "Cash to account for" and "Recent activity"
 * are panels, not rows in the timeline: they are things that arrived and want
 * an answer, with no honest position in a list ordered by clock. Each links out
 * to its full screen rather than re-rendering it.
 *
 * There is deliberately NO strip of day-count tiles. A number above the list
 * can never agree with the list beneath it during a refetch ("4 overdue" over a
 * list showing three is the kind of wrong a user notices and stops trusting),
 * and the panels already surface what those tiles were counting. The list IS
 * the source of truth.
 *
 * ── DESKTOP LAYOUT ─────────────────────────────────────────────────────────
 *
 * `lg+`: "Awaiting me" | "Unread alerts" share a row; below them "The day" takes
 * two thirds and "Recent activity" one third, side by side; "Cash to account
 * for" runs full width last. Smaller screens stack everything.
 */
import { AccessLink } from "@/components/ui/access-link";
import * as React from "react";
import { useNavigate, Link } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { pageShell } from "@/lib/layout";
import { PageHeader } from "@/components/data-list";
import { HubCrumb, HubTabs } from "@/components/tabbed-hub";
import { Panel } from "@/components/ui/panel";
import { Pill, type Tone } from "@/components/ui/pill";
import { Button } from "@/components/ui/button";
import { InfoHint } from "@/components/ui/info-hint";
import { EmptyState, ErrorState, LoadingRow } from "@/components/ui/states";
import { dateFmt, humanizeRef, money, num } from "@/lib/format";
import { tenant } from "@/lib/api-client";
import { errMsg } from "@/lib/use-resource";
import { useToast } from "@/components/ui/toast";
import { notificationLink } from "@/lib/notification-link";
import { RecentActivity } from "@/features/dashboard/components/recent-activity";
import {
  useApprovals,
  useDay,
  useReceiptsOwed,
  useUnreadAlerts,
  useWorkspaceContext,
} from "./hooks";
import type { ReceiptOwed, TimelineItem, WorkspaceAlert, WorkspaceApproval } from "./api";
import { addTenantDays, dateLocale, tenantDay, tenantTimeFmt, tenantToday } from "./time";
import {
  PRIORITY_LABEL,
  PRIORITY_TONE,
  STATUS_LABEL,
  eventTypeTone,
  humanizeType,
  recordType,
} from "./labels";
import { TaskDialog } from "./tasks/task-dialog";
import { EventDialog } from "./calendar/event-dialog";
import { useCan, useCanOpenRoute } from "@/lib/route-access";
import { useDecideApproval } from "@/features/governance/use-decide-approval";
import { leaveKindLabel } from "@/features/hr/leave-model";
import { tn, tr, trc, tv } from "@/lib/i18n";
import { approvalName, recordKind, recordLabel, recordLine, saysItsKind, whoseRecord, type RecordFacts } from "@/lib/record-label";
import { alertOf, subjectOf } from "@/lib/server-words";
import { entityRoute } from "@praxis/shared";

/* ── focused Today panel reads ──────────────────────────────────────────── */

/**
 * `notification.priority` is CHECK-constrained to NORMAL | HIGH
 * (migrations/tenant/0410_notifications_ux.sql), so this is the same two-way
 * mapping the notifications screen already uses.
 */
const prioTone = (p?: string | null): Tone =>
  String(p || "").toUpperCase() === "HIGH" ? "bad" : "mute";

/** The words for the two priorities a notification can carry. */
const ALERT_PRIORITY_LABEL: Record<string, string> = {
  HIGH: "High",
  NORMAL: "Normal",
};
const alertPriority = (p?: string | null) =>
  ALERT_PRIORITY_LABEL[String(p || "NORMAL").toUpperCase()] ?? ALERT_PRIORITY_LABEL.NORMAL;

/** How many rows a Today panel shows before it says "and N more". */
const PANEL_CAP = 8;

/** Deep link to one budget line on the reconciliation sheet. The sheet reads
 *  `?dossier=` to pick the file and `?line=` to open that line's modal. */
const reconLineLink = (r: ReceiptOwed) =>
  `/costing/reconciliation?dossier=${encodeURIComponent(r.dossier_id)}&line=${encodeURIComponent(r.costing_line_id)}`;

/**
 * What an approval row is called: the same words the approvals queue uses
 * (a leave request names the person, a money record whose it is and its day:
 * `entity_facts`, INV-05), else the record's own number with its
 * kind, else the workflow. The humanised ref is the last resort, because the
 * first eight characters of a UUID name nothing a person recognises.
 */
function approvalLabel(a: WorkspaceApproval & { entity_facts?: RecordFacts | null }): string {
  if (a.leave_employee) {
    return `${leaveKindLabel(a.leave_kind)} · ${a.leave_employee}`;
  }
  // A master-data change names the record and the change (audit A-05).
  if (a.subject) return [subjectOf(a), whoseRecord(a.entity_facts)].filter(Boolean).join(" · ");
  if (a.entity_facts) {
    const { title, amount, day } = recordLine(a.entity_ref, a.entity_facts, a.amount_xaf, a.entity_label);
    return [title, amount, day].filter(Boolean).join(" · ");
  }
  if (a.entity_label) {
    const kind = saysItsKind(a.entity_label) ? "" : recordKind(a.entity_ref);
    return [kind, recordLabel(a.entity_label)].filter(Boolean).join(" ");
  }
  if (a.workflow_name) return approvalName(a.workflow_name);
  return humanizeRef(a.entity_ref) || tr("Approval");
}

/** "05 Dec, 17:00": the day is named only when it is not the day shown. */
function dayTimeFmt(at: string, timeZone: string): string {
  return new Intl.DateTimeFormat(dateLocale(), {
    timeZone,
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(at));
}

/** "and 4 more", linking to the screen that holds the rest. */
function More({ count, to }: { count: number; to: string }) {
  if (count <= 0) return null;
  return (
    <p className="mt-2 text-sm">
      <AccessLink to={to} whenDenied="text" className="text-primary-ink hover:underline">
        {tv("and {{n}} more", { n: num(count) })}
      </AccessLink>
    </p>
  );
}

export function TodayPage() {
  const can = useCan("MOD-00A");
  const canOpen = useCanOpenRoute();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  /*
   * THE DAY THIS PAGE SHOWS, SENT RATHER THAN LEFT TO THE SERVER.
   *
   * With no window the server picks "today" from its own clock, while every
   * other date on this page (and the Help Center's pictures, taken with the
   * browser clock fixed) reads the browser's. Today is the tenant-local day
   * that the browser clock falls in, in the zone `/workspace/context` names,
   * sent as two bare dates: the server reads those on the tenant clock
   * (00:00 to the next 00:00) and still carries in open work due before it.
   * The read waits for the zone; if the context itself fails, the server's own
   * default still answers.
   */
  const contextQ = useWorkspaceContext();
  const contextZone = contextQ.data?.timeZone;
  const day = contextZone ? tenantToday(contextZone) : "";
  const q = useDay(
    day ? { from: day, to: addTenantDays(day, 1) } : {},
    { enabled: !contextQ.isLoading },
  );
  const items = q.data?.items ?? [];
  const tenantTimeZone = contextZone ?? q.data?.timezone ?? "Africa/Douala";
  const shownDay = day || (q.data ? tenantToday(tenantTimeZone) : "");

  // Focused reads keep approvals and alerts independently retryable. The old
  // `/workspace` facade remains for compatibility, but Today does not depend on
  // one combined request.
  const approvalsQ = useApprovals();
  const alertsQ = useUnreadAlerts();
  const approvals = approvalsQ.data ?? [];
  const notes = alertsQ.data ?? [];

  /*
   * Awaiting Me is offered to someone who can open the approvals queue, and
   * to anyone a chain named for a step (below).
   * The server lists what the caller may APPROVE (by module), but acting
   * happens in the queue, and the queue is MOD-67's. A role that may approve
   * an invoice but not open the queue was shown rows it could do nothing
   * with: plain text, no button, no way through. Leaving the panel out is
   * the smallest correct answer; the notification that announced each
   * approval still reaches them.
   */
  const queueOpen = canOpen("/control/approvals");
  // A step the chain gave this person by name (they are the requester's line
  // manager, WF-01) is theirs to answer here even without the queue: the
  // panel then shows it with its own Approve and Reject.
  const named = Array.isArray(approvals) && approvals.some((a) => !!a.assigned_user_id);
  // A decision taken on its own record (a payment proof, a held punch) opens
  // that record, not the queue, so it needs no queue access to be useful: the
  // person holding the grant that decides it sees it here either way.
  const onRecord = Array.isArray(approvals) && approvals.some((a) => !!a.decided_on_record);
  const showApprovals = queueOpen || named || onRecord;
  const [decide, decideDialogs] = useDecideApproval();
  const [deciding, setDeciding] = React.useState<string | null>(null);

  // "Cash to account for" (MOD-76, owner Q10) — its own fetch so it never gates
  // the day timeline, and its own panel below the day.
  const owedQ = useReceiptsOwed();
  const owed = owedQ.data ?? { count: 0, total_ttc: 0, items: [] };
  const owedItems = owed.items ?? [];

  const [taskOpen, setTaskOpen] = React.useState(false);
  const [eventOpen, setEventOpen] = React.useState(false);

  /** Opening an alert reads it, as the bell does. The list is re-read either
   *  way, so a failure leaves the alert where it was and says so. */
  const toast = useToast();
  async function decideHere(a: WorkspaceApproval, action: "approve" | "reject") {
    const id = String(a.approval_task_id || a.id || "");
    setDeciding(id + action);
    try {
      if (await decide(a, action)) {
        toast.success(action === "approve" ? tr("Approved.") : tr("Rejected, with your reason."));
        void approvalsQ.refetch();
      }
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setDeciding(null);
    }
  }

  const markRead = React.useCallback(
    async (id: string) => {
      try {
        await tenant(`/notifications/${encodeURIComponent(id)}/read`, { method: "POST" });
      } catch (err) {
        toast.error(errMsg(err));
      }
      void queryClient.invalidateQueries({ queryKey: ["workspace", "alerts"] });
    },
    [queryClient, toast],
  );

  const alertsPanel = (
    <Panel
      title={tr("Unread Alerts")}
      className="min-w-0"
      action={
        <Link
          to="/workspace/notifications"
          className="text-sm text-muted-foreground transition-colors hover:text-primary-ink"
        >
          {tr("All Notifications →")}
        </Link>
      }
    >
      {alertsQ.isLoading ? (
        <LoadingRow label={tr("Loading your alerts…")} />
      ) : alertsQ.error ? (
        <ErrorState
          message={tr(alertsQ.error.message)}
          action={
            <Button
              variant="outline"
              size="sm"
              onClick={() => void alertsQ.refetch()}
            >
              {tr("Retry")}
            </Button>
          }
        />
      ) : notes.length ? (
        <>
          <ul className="space-y-2">
            {notes.slice(0, PANEL_CAP).map((n, i) => (
              <li key={n.notification_id || n.id || i}>
                <AlertRow n={n} canOpen={canOpen} onRead={markRead} />
              </li>
            ))}
          </ul>
          <More count={notes.length - PANEL_CAP} to="/workspace/notifications" />
        </>
      ) : (
        <p className="micro">{tr("You're all caught up.")}</p>
      )}
    </Panel>
  );

  return (
    <section className={pageShell.wide}>
      <PageHeader
        eyebrow={<HubCrumb area="My Workspace" to="/workspace" />}
        title={tr("Today")}
        description={tr("Everything that wants you today, in the order it wants you: tasks and appointments in one list.")}
        action={
          <div className="flex gap-2">
            {can("create") && (
              <Button variant="outline" onClick={() => setEventOpen(true)}>
                {tr("New Event")}
              </Button>
            )}
            {can("create") && <Button onClick={() => setTaskOpen(true)}>{tr("New Task")}</Button>}
          </div>
        }
      />
      <HubTabs />

      <>
        {/*
          `min-w-0` on each panel, and not for tidiness. A grid item's automatic
          minimum is its MIN-CONTENT width, so one row with a long unbreakable
          string does not overflow its own panel — it widens the shared column,
          which drags BOTH boxes in this row past the right edge of the phone,
          where the shell's `overflow-x-hidden` clips them. That is the report:
          "Awaiting me" and "Unread alerts" cut off to the right, together.
          The inner fix is the `min-w-0` on the alert title below; this is the
          boundary that stops any future row doing the same thing to the pair.
        */}
        {decideDialogs}
        <div className={`grid gap-4 ${showApprovals ? "lg:grid-cols-2" : ""}`}>
          {showApprovals && (
            <Panel
              title={tr("Awaiting Me")}
              className="min-w-0"
              action={
                <AccessLink
                  to="/control/approvals"
                  className="text-sm text-muted-foreground transition-colors hover:text-primary-ink"
                >
                  {tr("Open Queue →")}
                </AccessLink>
              }
            >
              {approvalsQ.isLoading ? (
                <LoadingRow label={tr("Loading your queue…")} />
              ) : approvalsQ.error ? (
                <ErrorState
                  message={tr(approvalsQ.error.message)}
                  action={
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => void approvalsQ.refetch()}
                    >
                      {tr("Retry")}
                    </Button>
                  }
                />
              ) : approvals.length ? (
                <>
                  <ul className="space-y-2">
                    {approvals.slice(0, PANEL_CAP).map((a, i) => {
                      // B-06: the row opens THIS approval (the queue, scrolled
                      // to it and ringed, with its Approve and Reject beside it).
                      const id = a.approval_task_id || a.id || "";
                      const row = (
                        <>
                          {/* Two lines: the new limit or the new account number, which is what is approved, comes last. */}
                          <span className="line-clamp-2 min-w-0 flex-1 [overflow-wrap:anywhere]">
                            {approvalLabel(a)}
                          </span>
                          <span className="num shrink-0 text-muted-foreground">
                            {money(a.amount_xaf)}
                          </span>
                        </>
                      );
                      // Decided on its own screen: the row opens the record.
                      const record = a.decided_on_record
                        ? (a.open_url ? { url: a.open_url } : entityRoute.linkFor(a.entity_ref ?? null))
                        : null;
                      if (a.assigned_user_id && id && !a.decided_on_record) {
                        return (
                          <li
                            key={id}
                            className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border px-3 py-2 text-sm"
                          >
                            {/* A line of its own on a phone: whose leave it is must be readable before deciding. */}
                            <span className="flex min-w-0 flex-1 items-center justify-between gap-3 max-sm:basis-full">{row}</span>
                            <span className="ml-auto flex shrink-0 gap-1.5">
                              <Button
                                size="sm"
                                variant="outline"
                                loading={deciding === id + "reject"}
                                disabled={!!deciding}
                                onClick={() => void decideHere(a, "reject")}
                              >
                                {tr("Reject")}
                              </Button>
                              <Button
                                size="sm"
                                loading={deciding === id + "approve"}
                                disabled={!!deciding}
                                onClick={() => void decideHere(a, "approve")}
                              >
                                {tr("Approve")}
                              </Button>
                            </span>
                          </li>
                        );
                      }
                      return (
                        <li key={id || i}>
                          {id ? (
                            <AccessLink
                              to={record ? record.url : { pathname: "/control/approvals", search: `?focus=${encodeURIComponent(id)}` }}
                              whenDenied="text"
                              className="flex items-center justify-between gap-3 rounded-md border border-border px-3 py-2 text-sm transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                            >
                              {row}
                            </AccessLink>
                          ) : (
                            <div className="flex items-center justify-between gap-3 rounded-md border border-border px-3 py-2 text-sm">
                              {row}
                            </div>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                  <More count={approvals.length - PANEL_CAP} to="/control/approvals" />
                </>
              ) : (
                <p className="micro">
                  {tr("Nothing awaiting your validation or approval.")}
                </p>
              )}
            </Panel>
          )}

          {alertsPanel}
        </div>

        <div className="mt-4 grid items-start gap-4 lg:grid-cols-3">
          <Panel
            title={tr("The Day")}
            subtitle={
              q.data
                ? (() => {
                    const counts = q.data.counts ?? {
                      tasks: q.data.tasks,
                      events: q.data.events,
                      deadlines: q.data.deadlines ?? 0,
                    };
                    return [
                      tn(counts.tasks, "{{n}} task deadline", "{{n}} task deadlines"),
                      tn(counts.deadlines, "{{n}} step deadline", "{{n}} step deadlines"),
                      tn(counts.events, "{{n}} event", "{{n}} events"),
                      // A number stays with its word when the line wraps.
                    ].map((part) => part.replace(/ /g, "\u00a0")).join(" · ");
                  })()
                : undefined
            }
            className="min-w-0 lg:col-span-2"
          >
            {q.isLoading || contextQ.isLoading ? (
              <LoadingRow label={tr("Loading your day…")} />
            ) : q.error ? (
              <ErrorState
                message={tr(q.error.message)}
                action={
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => void q.refetch()}
                  >
                    {tr("Retry")}
                  </Button>
                }
              />
            ) : items.length === 0 ? (
              <EmptyState
                title={tr("Nothing due today")}
                hint={tr("Add a task with a date, or an event in the Calendar.")}
                action={
                  can("create") ? (
                    <Button onClick={() => setTaskOpen(true)}>{tr("New Task")}</Button>
                  ) : undefined
                }
              />
            ) : (
              <ul className="divide-y">
                {items.map((item) => (
                  <TimelineRow
                    key={`${item.kind}:${item.id}`}
                    item={item}
                    onOpen={navigate}
                    timeZone={tenantTimeZone}
                    day={shownDay}
                  />
                ))}
              </ul>
            )}
            {q.data?.truncated &&
              Object.values(q.data.truncated).some(Boolean) && (
                <p className="mt-3 rounded-md border border-dashed border-border p-3 text-sm text-muted-foreground">
                  {trc("Open", "go")}{" "}
                  <Link to="/workspace/tasks" className="text-primary-ink hover:underline">
                    {tr("Tasks")}
                  </Link>{" "}
                  {tr("or")}{" "}
                  <Link to="/workspace/calendar" className="text-primary-ink hover:underline">
                    {tr("Calendar")}
                  </Link>{" "}
                  {tr("for the complete set.")}
                </p>
              )}
          </Panel>

          <div className="min-w-0 lg:col-span-1">
            {/* Self-scoped (`/audit/my-feed`) — the person's own recent
                  actions, the same widget the Control Tower renders, reused
                  rather than rebuilt. `tight` drops the margins it carries for
                  the wide tower layout so it aligns with the day Panel. */}
            <RecentActivity tight />
          </div>
        </div>

        <Panel
          title={tr("Cash to Account For")}
          subtitle={
            <span className="inline-flex items-center gap-1.5">
              {!owedQ.isLoading && !owedQ.error && (
                <span className="num">{tv("{{n}} for {{amount}}", { n: num(owed.count), amount: money(owed.total_ttc) })}</span>
              )}
              <InfoHint label={tr("About cash to account for")}>
                {tr("Money you've received that still needs a receipt.")}
              </InfoHint>
            </span>
          }
          className="mt-4"
          action={
            <AccessLink
              to="/costing/reconciliation"
              className="text-sm text-muted-foreground transition-colors hover:text-primary-ink"
            >
              {tr("Open Sheets →")}
            </AccessLink>
          }
        >
          {owedQ.isLoading ? (
            <LoadingRow label={tr("Loading what you owe…")} />
          ) : owedQ.error ? (
            <ErrorState
              message={tr(owedQ.error.message)}
              action={
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => void owedQ.refetch()}
                >
                  {tr("Retry")}
                </Button>
              }
            />
          ) : owedItems.length ? (
            <>
              <ul className="space-y-2">
                {owedItems.slice(0, PANEL_CAP).map((it, i) => (
                  <li
                    key={it.costing_line_id + "-" + i}
                    className="flex items-center justify-between gap-3 rounded-md border border-border px-3 py-2 text-sm"
                  >
                    {/* The line is named whatever the reader's access; it is a
                        link only for someone who can open the sheet (MOD-76). */}
                    <AccessLink
                      to={reconLineLink(it)}
                      whenDenied="text"
                      className="min-w-0 truncate hover:underline"
                    >
                      <span className="font-medium">{it.dossier_ref || tr("File")}</span>
                      <span className="text-muted-foreground">
                        {" "}
                        · {it.line_label || tr("Budget line")}
                      </span>
                    </AccessLink>
                    <span className="flex shrink-0 items-center gap-3">
                      <AccessLink
                        to={reconLineLink(it)}
                        className="text-sm text-primary-ink transition-colors hover:underline"
                      >
                        {tr("Upload →")}
                      </AccessLink>
                      <span className="num text-muted-foreground">
                        {money(it.claimed_ttc)}
                      </span>
                    </span>
                  </li>
                ))}
              </ul>
              <More
                count={Math.max(owed.count, owedItems.length) - PANEL_CAP}
                to="/costing/reconciliation"
              />
            </>
          ) : (
            <p className="micro">{tr("No receipts owed.")}</p>
          )}
        </Panel>
      </>

      <TaskDialog open={taskOpen} onClose={() => setTaskOpen(false)} />
      <EventDialog open={eventOpen} onClose={() => setEventOpen(false)} />
    </section>
  );
}

/**
 * One unread alert, in the bell's three shapes (notification-bell.tsx): a link
 * when it points somewhere the reader can open, which reads it on the way out;
 * a button that reads it when it points nowhere they can go; never a row that
 * looks clickable and does nothing.
 */
function AlertRow({
  n,
  canOpen,
  onRead,
}: {
  n: WorkspaceAlert;
  canOpen: (path: string) => boolean;
  onRead: (id: string) => void;
}) {
  const id = n.notification_id || n.id || "";
  const linked = notificationLink(n);
  const target = linked && canOpen(linked.url) ? linked : null;
  const title = alertOf(n).title || tr("Notification");
  const shell =
    "flex w-full items-center justify-between gap-3 rounded-md border border-border px-3 py-2 text-left text-sm transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";
  const content = (
    <>
      <span className="flex min-w-0 flex-1 items-center gap-2">
        <Pill tone={prioTone(n.priority)}>{tr(alertPriority(n.priority))}</Pill>
        {/* `min-w-0`, or one long word (a reference, an address) makes this span
            wider than the row and is clipped by the shell. Two lines: on a
            phone one line held "A task you…" and not what had happened. */}
        <span className="line-clamp-2 min-w-0 break-words">{title}</span>
      </span>
      <span className="micro num shrink-0">{dateFmt(n.created_at)}</span>
    </>
  );
  if (target) {
    return (
      <Link to={target.url} onClick={() => id && onRead(id)} className={shell}>
        {content}
      </Link>
    );
  }
  return (
    <button
      type="button"
      onClick={() => id && onRead(id)}
      aria-label={tv("Mark read: {{title}}", { title })}
      className={shell}
    >
      {content}
    </button>
  );
}

function TimelineRow({
  item,
  onOpen,
  timeZone,
  day,
}: {
  item: TimelineItem;
  onOpen: (path: string) => void;
  timeZone: string;
  /** The tenant-local day the list is about, YYYY-MM-DD. */
  day: string;
}) {
  // A row opens ITS OWN surface: the task, or the event. It used to open the
  // linked record instead whenever there was one, so a task about a file
  // could not be opened from Today at all. The record is the secondary link
  // beside it, and only for someone who can open it.
  const open = () => {
    if (item.kind === "task") onOpen(`/workspace/tasks?task=${item.id}`);
    else if (item.kind === "subtask")
      onOpen(`/workspace/tasks?task=${item.task_id}`);
    else onOpen(`/workspace/calendar?event=${item.id}`);
  };

  // The list is one day, so a row says the time and names the day only when
  // it is not that day (overdue work carried in). An all-day event has no
  // time, and printing 00:00 for it read as midnight.
  const time =
    item.kind === "event" && item.all_day
      ? tr("All day")
      : !item.at
        ? tr("No deadline")
        : day && tenantDay(item.at, timeZone) === day
          ? tenantTimeFmt(item.at, timeZone)
          : dayTimeFmt(item.at, timeZone);

  const record = recordType(item.entity_type);

  return (
    <li className="flex items-center gap-2">
      <button
        type="button"
        onClick={open}
        className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1 py-2.5 text-left transition-colors hover:bg-accent"
      >
        <span
          aria-hidden
          className={`h-2 w-2 shrink-0 rounded-full ${
            item.kind === "event"
              ? "bg-primary"
              : item.is_overdue
                ? "bg-destructive"
                : "bg-muted-foreground"
          }`}
        />

        <span className="num w-24 shrink-0 text-sm text-muted-foreground">
          {time}
        </span>

        {/* On a phone the title has a line of its own, under the time and the state: beside them nothing of it was left. */}
        <span className="min-w-0 flex-1 truncate text-sm max-sm:order-last max-sm:basis-full">
          {item.kind === "event" ? (
            <>
              <Pill tone={eventTypeTone(item.event_type)}>
                {humanizeType(item.event_type)}
              </Pill>{" "}
              {item.title}
            </>
          ) : item.kind === "subtask" ? (
            <>
              <Pill tone="mute">{tr("Step")}</Pill> {item.title}
              {item.task_title && (
                <span className="text-muted-foreground">
                  {" "}
                  · {item.task_title}
                </span>
              )}
            </>
          ) : (
            <>
              <Pill tone={PRIORITY_TONE[item.priority]}>
                {tr(PRIORITY_LABEL[item.priority])}
              </Pill>{" "}
              {item.title}
            </>
          )}
        </span>

        {item.kind === "task" ? (
          <span className="ml-auto flex shrink-0 items-center gap-2">
            {item.is_overdue && <Pill tone="bad">{tr("Overdue")}</Pill>}
            <Pill tone={item.status === "DONE" ? "ok" : "mute"}>
              {tr(STATUS_LABEL[item.status])}
            </Pill>
            {item.subtask_count > 0 && (
              <span className="num micro">
                {item.subtask_done_count}/{item.subtask_count}
              </span>
            )}
            {item.assigned_to_name && (
              <span className="hidden truncate text-xs text-muted-foreground sm:inline">
                {item.assigned_to_name}
              </span>
            )}
          </span>
        ) : item.kind === "subtask" ? (
          <span className="ml-auto flex shrink-0 items-center gap-2">
            {item.is_overdue && <Pill tone="bad">{tr("Overdue")}</Pill>}
            <Pill tone="mute">{trc("Open", "step")}</Pill>
          </span>
        ) : (
          <span className="ml-auto flex shrink-0 items-center gap-2">
            {item.location && (
              <span className="hidden truncate text-xs text-muted-foreground sm:inline">
                {item.location}
              </span>
            )}
            {item.participant_count > 0 && (
              <span className="num micro">
                {tn(item.participant_count, "1 invited", "{{n}} invited")}
              </span>
            )}
          </span>
        )}
      </button>
      {item.link_url && (
        <AccessLink
          to={item.link_url}
          aria-label={tv("Open the linked {{record}}: {{title}}", { record: record.toLowerCase(), title: item.title })}
          className="shrink-0 text-xs text-primary-ink hover:underline"
        >
          {tv("Open {{record}}", { record })}
        </AccessLink>
      )}
    </li>
  );
}
