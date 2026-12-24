/**
 * Calendar — a month grid or a week agenda, with deadlines laid over both.
 *
 * ── WHY A GRID *AND* A LIST ────────────────────────────────────────────────
 *
 * The month grid answers "which days are busy"; the agenda beneath it answers
 * "what exactly is happening, and where". Neither answers both, and a month view
 * alone forces the user to click every populated cell. The list is the same data
 * the grid already fetched, so it costs no second request.
 *
 * ── WHY A WEEK VIEW ────────────────────────────────────────────────────────
 *
 * A month is the wrong zoom for "what am I doing this week". The view toggle
 * switches the same data between the month grid and a seven-day agenda, and the
 * navigation arrows move by whichever unit is showing — a month, or a week.
 * Weeks run Monday to Sunday (D3), in the grid, the week view and the label.
 *
 * ── THE WINDOW FOLLOWS THE VIEW ────────────────────────────────────────────
 *
 * The month grid shows six weeks that spill into the neighbouring months, so its
 * window runs the 1st of the previous month to the last day of the next. The
 * week view needs only its seven days. Fetching the visible range and no more
 * keeps each view honest about what it can draw.
 */
import * as React from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { pageShell } from "@/lib/layout";
import { PageHeader } from "@/components/data-list";
import { Panel } from "@/components/ui/panel";
import { Pill } from "@/components/ui/pill";
import { Button } from "@/components/ui/button";
import { Segmented } from "@/components/ui/segmented";
import { EmptyState, ErrorState, LoadingRow } from "@/components/ui/states";
import { HubCrumb, HubTabs } from "@/components/tabbed-hub";
import { ScreenError } from "@/components/connection/screen-error";
import {
  useDeadlines,
  useEvents,
  useWorkspaceContext,
} from "../hooks";
import { SearchField } from "../search-field";
import { tn, tr, trc, tv, useLang } from "@/lib/i18n";
import { matchesDeadline, matchesEvent } from "./search";
import { eventTypeTone, humanizeType } from "../labels";
import {
  addTenantDays,
  dateFromTenantDay,
  tenantDateFmt,
  tenantDateTimeFmt,
  tenantDay,
  tenantToday,
} from "../time";
import { CalendarGrid } from "./calendar-grid";
import { WeekView } from "./week-view";
import { DayAgenda } from "./day-agenda";
import { asHeading, isoDay, monthCells, monthName, monthShort, weekCells } from "./dates";
import { EventDialog } from "./event-dialog";
import { useCan } from "@/lib/route-access";

type View = "month" | "week";

export function CalendarPage() {
  useLang();
  const can = useCan("MOD-00A");
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const contextQ = useWorkspaceContext();
  const timeZone = contextQ.data?.timeZone ?? "Africa/Douala";

  const view: View = params.get("view") === "week" ? "week" : "month";
  const dateParam = params.get("date");
  // The URL owns the visible date. A Date is only a convenient date-only
  // cursor for the grid; all API windows and event grouping use the tenant
  // timezone explicitly below.
  const initialDay = dateParam || tenantToday(timeZone);
  const [cursor, setCursor] = React.useState(
    () => dateFromTenantDay(initialDay) ?? new Date(),
  );
  const syncedTenantClock = React.useRef(Boolean(dateParam));

  React.useEffect(() => {
    if (dateParam) {
      const next = dateFromTenantDay(dateParam);
      if (next && isoDay(next) !== isoDay(cursor)) setCursor(next);
      syncedTenantClock.current = true;
    } else if (!syncedTenantClock.current && contextQ.data?.timeZone) {
      const next = dateFromTenantDay(tenantToday(contextQ.data.timeZone));
      if (next) setCursor(next);
      syncedTenantClock.current = true;
    }
  }, [contextQ.data?.timeZone, cursor, dateParam]);

  // The event the dialog shows, by id: the dialog reads its detail (guests,
  // reminders, what this reader may do) rather than trusting a list row.
  const [selectedId, setSelectedId] = React.useState<string | null>(null);
  const openEvent = React.useCallback((e: { calendar_event_id: string }) => {
    setSelectedId(e.calendar_event_id);
  }, []);
  const [dialogOpen, setDialogOpen] = React.useState(false);
  const [defaultDay, setDefaultDay] = React.useState<string | null>(null);
  // The day's own sheet — what the tap on a cell means now, on every viewport:
  // the events and deadlines of that day, plus its quick capture. "Create"
  // stays one more, explicitly named, step away.
  const [agendaDay, setAgendaDay] = React.useState<string | null>(null);
  // Client-side filter over the already-fetched window — never a second
  // request, per the recorded scope ("no new search endpoint").
  const [filter, setFilter] = React.useState("");

  const year = cursor.getFullYear();
  const month = cursor.getMonth();
  const week = React.useMemo(() => weekCells(cursor), [cursor]);
  const cells = React.useMemo(() => monthCells(year, month), [year, month]);

  // The fetch window is half-open and expressed on the tenant wall clock.
  const fromDay = view === "week" ? isoDay(week[0]) : isoDay(cells[0]);
  const lastDay =
    view === "week" ? isoDay(week[6]) : isoDay(cells[cells.length - 1]);
  const from = `${fromDay}T00:00`;
  const to = `${addTenantDays(lastDay, 1)}T00:00`;

  const q = useEvents({ from, to });
  // Deadlines (task + subtask) are a separate read: a slow or failed overlay
  // must not hide the calendar's event list, and vice versa.
  const dq = useDeadlines({ from, to });
  const allDeadlines = React.useMemo(() => dq.data?.items ?? [], [dq.data]);
  const allEvents = React.useMemo(() => q.data ?? [], [q.data]);

  // The filter narrows the visible set, never the query: the window the page
  // fetched stays the truth, and clearing the box restores it whole. Matched
  // on the words a person would type — for an event its name, kind, room and
  // notes; for a deadline the task's title and notes, the operations file it
  // is on (reference and client) and the stages of the chain, a step's being
  // its parent's. The same words the Tasks page's search matches server-side.
  const needle = filter.trim().toLowerCase();
  const events = React.useMemo(() => {
    if (!needle) return allEvents;
    return allEvents.filter((e) => matchesEvent(e, needle));
  }, [allEvents, needle]);
  const deadlines = React.useMemo(() => {
    if (!needle) return allDeadlines;
    return allDeadlines.filter((d) => matchesDeadline(d, needle));
  }, [allDeadlines, needle]);

  // A deep link (`?event=<id>`, from Today, a notification or a reminder)
  // opens that event whatever range is showing: the dialog reads it by id.
  // The parameter is then stripped so a refresh does not reopen what the user
  // has since closed.
  const deepEventId = params.get("event");
  React.useEffect(() => {
    if (!deepEventId) return;
    setSelectedId(deepEventId);
    const next = new URLSearchParams(params);
    next.delete("event");
    setParams(next, { replace: true });
  }, [deepEventId, params, setParams]);

  function chooseView(next: View) {
    if (next === "week") params.set("view", "week");
    else params.delete("view");
    setParams(params, { replace: true });
  }

  function moveCursor(next: Date) {
    setCursor(next);
    params.set("date", isoDay(next));
    setParams(params, { replace: true });
  }

  // Navigation moves by the visible unit: a month, or a week.
  function shift(delta: number) {
    moveCursor(
      view === "week"
        ? new Date(
            cursor.getFullYear(),
            cursor.getMonth(),
            cursor.getDate() + delta * 7,
          )
        : new Date(cursor.getFullYear(), cursor.getMonth() + delta, 1),
    );
  }

  const label =
    view === "week"
      ? trc("{{start}} to {{end}}", "days", {
          start: `${week[0].getDate()} ${monthShort(week[0])}`,
          end: `${week[6].getDate()} ${monthShort(week[6])} ${week[6].getFullYear()}`,
        })
      : `${asHeading(monthName(cursor))} ${year}`;

  const monthKey = `${year}-${String(month + 1).padStart(2, "0")}`;
  const inMonth = (e: { start_at: string }) =>
    tenantDay(e.start_at, timeZone).slice(0, 7) === monthKey;
  const monthEvents = events
    .filter(inMonth)
    .sort((a, b) => a.start_at.localeCompare(b.start_at));
  // Whether the month holds anything BEFORE the filter: the grid's window
  // spills into the neighbouring months, so "the window has events" is not
  // "this month has events", and the empty agenda must say which it is.
  const monthHasEvents = allEvents.some(inMonth);

  function openNew(day?: string) {
    setDefaultDay(day ?? tenantToday(timeZone));
    setSelectedId(null);
    setDialogOpen(true);
  }

  /**
   * A tap on a day — all viewports. The day's own sheet answers first ("what's
   * on"), and nothing is created until a control that names creation is
   * pressed. On a phone this is what stops a dot-sized target from opening the
   * write form over an existing meeting; on the desktop it is also the a11y
   * fix: chips stop being buttons inside a cell-sized role="button".
   */
  function openDayAgenda(day: string) {
    setAgendaDay(day);
  }

  return (
    <section className={pageShell.wide}>
      <PageHeader
        eyebrow={<HubCrumb area="My Workspace" to="/workspace" />}
        title={tr("Calendar")}
        description={tr("Appointments, deadlines and meetings: the dated half of your workspace.")}
        action={can("create") && <Button onClick={() => openNew()}>{tr("New Event")}</Button>}
      />
      <HubTabs />

      {contextQ.error && (
        <ScreenError
          message={tr(contextQ.error.message)}
          what={tr("Workspace timezone")}
          onRetry={() => void contextQ.refetch()}
        />
      )}
      {q.error && (
        <ScreenError
          message={tr(q.error.message)}
          what={tr("Your calendar")}
          onRetry={() => void q.refetch()}
        />
      )}
      {dq.error && (
        <ScreenError
          message={tr(dq.error.message)}
          what={tr("Calendar deadlines")}
          onRetry={() => void dq.refetch()}
        />
      )}
      <>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          {/* Full width on a phone, so the label shrinks rather than pushing
              the row past a 390px screen. */}
          <div className="flex w-full min-w-0 items-center gap-2 sm:w-auto">
            <Button
              size="sm"
              variant="outline"
              onClick={() => shift(-1)}
              aria-label={view === "week" ? tr("Previous week") : tr("Previous month")}
            >
              ‹
            </Button>
            <h2 className="min-w-0 flex-1 truncate text-center text-sm font-medium sm:min-w-[11rem] sm:flex-none">
              {label}
            </h2>
            <Button
              size="sm"
              variant="outline"
              onClick={() => shift(1)}
              aria-label={view === "week" ? trc("Next week", "calendar") : tr("Next month")}
            >
              ›
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                const day = dateFromTenantDay(tenantToday(timeZone));
                if (day) moveCursor(day);
              }}
            >
              {view === "week" ? tr("This Week") : tr("This Month")}
            </Button>
          </div>
          {/* Wraps on a phone: the match count drops under the box rather
              than pushing the row past the screen's edge. */}
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <SearchField
              id="calendar-filter"
              value={filter}
              onChange={setFilter}
              label={tr("Filter by title, notes, file or client")}
              placeholder={tr("Filter this view…")}
              className="w-48 min-w-0 flex-none sm:w-64"
            />
            {needle && (
              <span className="micro">
                {tv("{{events}}, {{deadlines}} match", {
                  events: tn(events.length, "{{n}} event", "{{n}} events"),
                  deadlines: tn(deadlines.length, "{{n}} deadline", "{{n}} deadlines"),
                })}
              </span>
            )}
          </div>
          <Segmented
            label={tr("Calendar view")}
            value={view}
            onChange={(v) => chooseView(v as View)}
            options={[
              { value: "month", label: tr("Month") },
              { value: "week", label: tr("Week") },
            ]}
          />
        </div>

        {view === "week" ? (
          <WeekView
            anchor={cursor}
            events={events}
            deadlines={deadlines}
            timeZone={timeZone}
            loading={q.isLoading || dq.isLoading}
            onSelectDay={openDayAgenda}
            onSelectEvent={openEvent}
            onSelectDeadline={(d) =>
              navigate(`/workspace/tasks?task=${d.task_id}`)
            }
          />
        ) : (
          <>
            <CalendarGrid
              year={year}
              month={month}
              events={events}
              deadlines={deadlines}
              timeZone={timeZone}
              loading={q.isLoading || dq.isLoading}
              onSelectDay={openDayAgenda}
              onSelectEvent={openEvent}
              onSelectDeadline={(d) =>
                navigate(`/workspace/tasks?task=${d.task_id}`)
              }
            />

            <Panel
              title={tv("{{month}} Agenda", { month: monthName(cursor) })}
              subtitle={tn(monthEvents.length, "{{n}} event", "{{n}} events")}
              className="mt-4"
            >
              {q.isLoading ? (
                <LoadingRow label={tr("Loading events…")} />
              ) : q.error ? (
                // The read failed: "nothing booked" would be a claim about a
                // diary nobody has read (audit item 36).
                <ErrorState
                  message={tr("Your events could not be loaded, so this list may be missing some.")}
                  action={
                    <Button variant="outline" size="sm" onClick={() => void q.refetch()}>
                      {tr("Retry")}
                    </Button>
                  }
                />
              ) : monthEvents.length === 0 && needle && monthHasEvents ? (
                <EmptyState
                  title={tr("No events match the filter")}
                  action={
                    <Button variant="outline" onClick={() => setFilter("")}>
                      {tr("Clear Filter")}
                    </Button>
                  }
                />
              ) : monthEvents.length === 0 ? (
                <EmptyState
                  title={tr("Nothing booked this month")}
                  hint={can("create") ? tr("Tap a day to see it, or press New Event.") : tr("Tap a day to see it.")}
                  action={can("create") && <Button onClick={() => openNew()}>{tr("New Event")}</Button>}
                />
              ) : (
                <ul className="divide-y">
                  {monthEvents.map((e) => (
                    <li key={e.calendar_event_id}>
                      <button
                        type="button"
                        onClick={() => openEvent(e)}
                        className="flex w-full flex-wrap items-center gap-x-3 gap-y-1 py-2 text-left transition-colors hover:bg-accent"
                      >
                        {/* An all-day event is stored from 00:00 on the
                            tenant clock, so its start time printed "00:00"
                            as if it were a midnight meeting. It reads "All
                            day", as Today and the week view say. */}
                        <span className="num w-28 shrink-0 text-sm">
                          {e.all_day
                            ? `${tenantDateFmt(e.start_at, timeZone)}, ${tr("All day")}`
                            : tenantDateTimeFmt(e.start_at, timeZone)}
                        </span>
                        <Pill tone={eventTypeTone(e.event_type)}>
                          {humanizeType(e.event_type)}
                        </Pill>
                        <span className="min-w-0 flex-1 truncate text-sm">
                          {e.title}
                        </span>
                        {e.location && (
                          <span className="min-w-0 truncate text-sm text-muted-foreground">
                            {e.location}
                          </span>
                        )}
                        {e.participant_count > 0 && (
                          <span className="num micro">
                            {tn(e.participant_count, "1 invited", "{{n}} invited")}
                          </span>
                        )}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </Panel>
          </>
        )}
      </>

      <EventDialog
        open={dialogOpen || !!selectedId}
        onClose={() => {
          setDialogOpen(false);
          setSelectedId(null);
        }}
        eventId={selectedId}
        defaultDay={defaultDay}
      />

      <DayAgenda
        day={agendaDay}
        onClose={() => setAgendaDay(null)}
        events={events}
        deadlines={deadlines}
        timeZone={timeZone}
        canCreate={Boolean(can("create"))}
        onOpenEvent={(e) => {
          setAgendaDay(null);
          openEvent(e);
        }}
        onOpenDeadline={(d) => navigate(`/workspace/tasks?task=${d.task_id}`)}
        onNewEvent={(day) => {
          setAgendaDay(null);
          openNew(day);
        }}
      />
    </section>
  );
}
