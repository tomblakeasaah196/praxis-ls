/**
 * The calendar's date arithmetic, apart from the components that draw it.
 *
 * Split out because `react-refresh/only-export-components` is right about the
 * consequence even though it reads as pedantry: a file exporting both a
 * component and helpers cannot be hot-swapped without a full reload, so
 * editing one chip's padding costs you the state of the whole screen. These
 * two functions are also exactly the part worth unit-testing on their own, and
 * a test cannot import from a component file without dragging React in.
 */
import type { CalendarEvent, Deadline } from "../api";
import { tn, tr, trc } from "@/lib/i18n";
import { addTenantDays, dateLocale, tenantDay } from "../time";

/** `YYYY-MM-DD` in LOCAL time.
 *
 *  Deliberately not `toISOString().slice(0, 10)`: that is the UTC date, and at
 *  23:30 in Douala it is tomorrow — which would file an evening appointment
 *  under the following day and leave the day it belongs on looking free. */
export function isoDay(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** How many cells a month grid draws: six weeks, always.
 *
 *  A 31-day month starting on a Sunday needs six, and drawing five in the
 *  months that fit would make the page change height every time the user
 *  pressed "next". */
const CELLS = 42;

/** Days since Monday: 0 for a Monday, 6 for a Sunday. Weeks start on Monday
 *  across the calendar (D3), as they do in the corridor it serves. */
export function mondayOffset(d: Date): number {
  return (d.getDay() + 6) % 7;
}

/** The 42 days a month view shows, starting on the Monday on or before the 1st. */
export function monthCells(year: number, month: number): Date[] {
  const first = new Date(year, month, 1);
  const start = new Date(year, month, 1 - mondayOffset(first));
  return Array.from(
    { length: CELLS },
    (_, i) =>
      new Date(start.getFullYear(), start.getMonth(), start.getDate() + i),
  );
}

/** Column heads, Monday first, in the reader's language. A phone shows the first letter of each. */
export const dayLabels = () => [tr("Mon"), tr("Tue"), tr("Wed"), tr("Thu"), tr("Fri"), tr("Sat"), tr("Sun")];

/** The words of a calendar day as the reader's language writes them, day first (never the runtime's
 *  month-first `toDateString()`): "Tuesday 15 September 2026", "mardi 15 septembre 2026". */
export const dayVoice = (d: Date) => inWords(d, { weekday: "long", day: "numeric", month: "long", year: "numeric" });

/** French counts the first of a month: "1er janvier". */
export const firstDay = (words: string) => (dateLocale() === "fr-FR" ? words.replace(/(^|\s)1(?=\s\p{L})/u, "$11er") : words);

/** A date in words. */
export const inWords = (d: Date, parts: Intl.DateTimeFormatOptions) => firstDay(d.toLocaleDateString(dateLocale(), parts));

/** "3 events", "1 deadline". Zero is singular in French, where English makes it plural. */
export const eventCount = (n: number) =>
  n === 0 ? trc("{{n}} events", "none", { n }) : tn(n, "{{n}} event", "{{n}} events");
export const deadlineCount = (n: number) =>
  n === 0 ? trc("{{n}} deadlines", "none", { n }) : tn(n, "{{n}} deadline", "{{n}} deadlines");

/** "September" / "septembre". */
export const monthName = (d: Date) => d.toLocaleDateString(dateLocale(), { month: "long" });

/** "15 Sep" / "15 sept.": three letters in English, where the browser's own is "Sept". */
export const dayMonth = (d: Date) =>
  dateLocale() === "fr-FR" ? inWords(d, { day: "numeric", month: "short" }) : `${d.getDate()} ${monthName(d).slice(0, 3)}`;

/** A heading starts with a capital; French writes its days and months without one. */
export const asHeading = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** The seven days of the week `date` falls in, Monday first. */
export function weekCells(date: Date): Date[] {
  const start = new Date(
    date.getFullYear(),
    date.getMonth(),
    date.getDate() - mondayOffset(date),
  );
  return Array.from(
    { length: 7 },
    (_, i) =>
      new Date(start.getFullYear(), start.getMonth(), start.getDate() + i),
  );
}

/**
 * Events by local day. An event is filed under EVERY day it spans, not just its
 * start, so a multi-day delivery is not invisible on days two and three — the
 * same reason the server query is `start < to AND end >= from`.
 */
export function indexEventsByDay(
  events: CalendarEvent[],
  timeZone = "Africa/Douala",
): Map<string, CalendarEvent[]> {
  const out = new Map<string, CalendarEvent[]>();
  for (const e of events) {
    const start = tenantDay(e.start_at, timeZone);
    const end = tenantDay(e.end_at, timeZone);
    if (!start || !end) continue;
    // The server already bounds the query to the visible window. Indexing by
    // tenant day here keeps an event spanning midnight in the right cells even
    // when the browser is in another timezone.
    const last = end < start ? start : end;
    for (
      let key = start, steps = 0;
      key && steps < 3700;
      steps += 1, key = key === last ? "" : addTenantDays(key, 1)
    ) {
      const list = out.get(key);
      if (list) list.push(e);
      else out.set(key, [e]);
    }
  }
  for (const list of out.values())
    list.sort((a, b) => a.start_at.localeCompare(b.start_at));
  return out;
}

/** Deadlines by tenant-local day — a due date is one instant, so one cell each. */
export function indexDeadlinesByDay(
  deadlines: Deadline[],
  timeZone = "Africa/Douala",
): Map<string, Deadline[]> {
  const out = new Map<string, Deadline[]>();
  for (const d of deadlines) {
    const key = tenantDay(d.at, timeZone);
    if (!key) continue;
    const list = out.get(key);
    if (list) list.push(d);
    else out.set(key, [d]);
  }
  for (const list of out.values())
    list.sort((a, b) => a.at.localeCompare(b.at));
  return out;
}
