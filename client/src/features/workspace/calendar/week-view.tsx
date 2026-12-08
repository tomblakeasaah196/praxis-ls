/**
 * The week view — the seven days of one week as a vertical agenda.
 *
 * The companion the month grid needed: the "switch to this week" the calendar
 * could not previously do. It is a LIST rather than a seven-wide grid on
 * purpose — a busy day does not fit a column a seventh of a phone wide, and a
 * week reads top-to-bottom the way it is lived. It draws the same two things the
 * grid does, events and deadlines, from the same fetch, so the two views can
 * never disagree about what is on a day.
 */
import * as React from "react";
import { cn } from "@/lib/cn";
import { Pill } from "@/components/ui/pill";
import type { CalendarEvent, Deadline } from "../api";
import { tenantDay, tenantTimeFmt, tenantToday } from "../time";
import { eventTypeTone, humanizeType } from "../labels";
import {
  isoDay,
  weekCells,
  indexEventsByDay,
  indexDeadlinesByDay,
} from "./dates";

const WEEKDAY = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];

/** "Monday 14 September 2026": day first, never the runtime's month-first
 *  `toDateString()` (audit item 39). */
const DAY_VOICE = new Intl.DateTimeFormat("en-GB", {
  weekday: "long",
  day: "numeric",
  month: "long",
  year: "numeric",
});

/** A step names its parent so a row reads "Bank file · Documents to bank". */
const dueTitle = (d: Deadline) =>
  d.task_title ? `${d.task_title} · ${d.title}` : d.title;

/**
 * The time a deadline lands on when it was given as a day only: the server
 * reads a date-only due as 17:00 on the tenant's clock (tasks.service.js,
 * `dateOnlyTime`). Printing that on every row is noise, so only a time
 * somebody chose is shown.
 */
const DEFAULT_DUE_TIME = "17:00";

/**
 * An event's time on ONE day of the week, on the tenant's clock: "16:00 to
 * 18:00". The view listed titles alone, so two meetings on one Thursday read
 * as two facts with no hour (QA-5, 08/12/2026). An event that runs over
 * several days says where this day sits in it rather than repeating a span
 * that starts on another day.
 */
function eventTimeOnDay(
  e: CalendarEvent,
  day: string,
  timeZone: string,
): string {
  if (e.all_day) return "All day";
  const startDay = tenantDay(e.start_at, timeZone);
  const endDay = tenantDay(e.end_at, timeZone);
  const start = tenantTimeFmt(e.start_at, timeZone);
  const end = tenantTimeFmt(e.end_at, timeZone);
  if (startDay === endDay || endDay < startDay) return `${start} to ${end}`;
  if (day === startDay) return `From ${start}`;
  if (day === endDay) return `Until ${end}`;
  return "All day";
}

/** Start order, read as instants: all-day first, then by the clock. */
const byStart = (a: CalendarEvent, b: CalendarEvent) =>
  Number(b.all_day) - Number(a.all_day) ||
  new Date(a.start_at).getTime() - new Date(b.start_at).getTime();

export function WeekView({
  anchor,
  events,
  deadlines = [],
  timeZone = "Africa/Douala",
  loading,
  onSelectDay,
  onSelectEvent,
  onSelectDeadline,
}: {
  /** Any day in the week to show; the view snaps to its Monday to Sunday. */
  anchor: Date;
  events: CalendarEvent[];
  deadlines?: Deadline[];
  timeZone?: string;
  loading: boolean;
  onSelectDay: (iso: string) => void;
  onSelectEvent: (event: CalendarEvent) => void;
  onSelectDeadline?: (deadline: Deadline) => void;
}) {
  const days = React.useMemo(() => weekCells(anchor), [anchor]);
  const byDay = React.useMemo(
    () => indexEventsByDay(events, timeZone),
    [events, timeZone],
  );
  const dueByDay = React.useMemo(
    () => indexDeadlinesByDay(deadlines, timeZone),
    [deadlines, timeZone],
  );
  const today = tenantToday(timeZone);

  return (
    <div className="divide-y rounded-lg border">
      {days.map((day) => {
        const iso = isoDay(day);
        const dayEvents = [...(byDay.get(iso) ?? [])].sort(byStart);
        const dayDue = dueByDay.get(iso) ?? [];
        const isToday = iso === today;
        const empty = dayEvents.length === 0 && dayDue.length === 0;
        return (
          <div
            key={iso}
            className="flex flex-col gap-1.5 p-3 sm:flex-row sm:gap-4"
          >
            <button
              type="button"
              onClick={() => onSelectDay(iso)}
              className="flex shrink-0 items-center gap-2 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:w-40"
              aria-label={`Open the agenda for ${DAY_VOICE.format(day)}`}
            >
              <span
                className={cn(
                  "num inline-flex h-7 min-w-7 items-center justify-center rounded-full px-1 text-sm",
                  isToday && "bg-primary font-semibold text-primary-foreground",
                )}
              >
                {day.getDate()}
              </span>
              <span className="text-sm font-medium">
                {WEEKDAY[day.getDay()]}
              </span>
            </button>

            <div className="min-w-0 flex-1 space-y-1">
              {loading ? (
                <div className="h-4 w-1/2 animate-pulse rounded bg-muted" />
              ) : empty ? (
                <button
                  type="button"
                  onClick={() => onSelectDay(iso)}
                  className="micro text-muted-foreground hover:text-primary-ink"
                >
                  Nothing yet: open the day
                </button>
              ) : (
                <>
                  {dayEvents.map((e) => {
                    const when = eventTimeOnDay(e, iso, timeZone);
                    return (
                      <button
                        key={e.calendar_event_id}
                        type="button"
                        onClick={() => onSelectEvent(e)}
                        title={`${when}, ${e.title}${e.location ? ` · ${e.location}` : ""}`}
                        className="flex w-full items-center gap-2 rounded px-1 py-1 text-left text-sm transition-colors hover:bg-accent"
                      >
                        <span className="num w-28 shrink-0 text-xs text-muted-foreground">
                          {when}
                        </span>
                        <Pill tone={eventTypeTone(e.event_type)}>
                          {humanizeType(e.event_type)}
                        </Pill>
                        <span className="min-w-0 flex-1 truncate">
                          {e.title}
                        </span>
                        {e.location && (
                          <span className="hidden shrink-0 truncate text-xs text-muted-foreground sm:inline">
                            {e.location}
                          </span>
                        )}
                      </button>
                    );
                  })}
                  {dayDue.map((d) => {
                    const at = tenantTimeFmt(d.at, timeZone);
                    const chosen = at !== DEFAULT_DUE_TIME;
                    return (
                      <button
                        key={`${d.kind}:${d.subtask_id ?? d.task_id}`}
                        type="button"
                        onClick={() => onSelectDeadline?.(d)}
                        title={`Due: ${dueTitle(d)}${chosen ? `, ${at}` : ""}`}
                        className="flex w-full items-center gap-2 rounded px-1 py-1 text-left text-sm transition-colors hover:bg-accent"
                      >
                        {/* The same column as an event's time, so the titles
                          line up; empty when the due is the day's default. */}
                        <span className="num w-28 shrink-0 text-xs text-muted-foreground">
                          {chosen ? at : null}
                        </span>
                        <Pill tone={d.is_overdue ? "bad" : "warn"}>Due</Pill>
                        <span
                          className={cn(
                            "min-w-0 flex-1 truncate",
                            d.is_done && "line-through opacity-60",
                          )}
                        >
                          {dueTitle(d)}
                        </span>
                      </button>
                    );
                  })}
                </>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}
