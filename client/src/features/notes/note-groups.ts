/** How the list of notes is sorted and dated: Today, This Week, then by month. */
import { dateFmt, isoDayIn, timeFmt } from "@/lib/format";
import { currentLocale, tr } from "@/lib/i18n";
import { monthYear } from "@/lib/months";
import type { NoteRow } from "@/lib/notes-api";

/** Monday of the week `d` is in. */
function monday(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() - ((d.getDay() + 6) % 7));
}

export type NoteGroup = { key: string; label: string; notes: NoteRow[] };

/** Today, This Week, then the month: the order they come in is the order they are drawn in. */
export function groupNotes(notes: NoteRow[], now = new Date()): NoteGroup[] {
  const today = isoDayIn(now);
  const week = monday(now).getTime();
  const out: NoteGroup[] = [];
  for (const n of notes) {
    const at = new Date(n.updated_at);
    const day = isoDayIn(at);
    const key = day >= today ? "today" : at.getTime() >= week ? "week" : day.slice(0, 7);
    const last = out[out.length - 1];
    if (last?.key === key) last.notes.push(n);
    else out.push({ key, label: key === "today" ? tr("Today") : key === "week" ? tr("This Week") : monthYear(key), notes: [n] });
  }
  return out;
}

/** The time today, the day this week, the date before that. */
export function whenOf(iso: string, now = new Date()): string {
  const at = new Date(iso);
  if (isoDayIn(at) === isoDayIn(now)) return timeFmt(at);
  // @date-format:parts the name of a weekday alone, with no date order to get wrong.
  if (at.getTime() >= monday(now).getTime()) return new Intl.DateTimeFormat(currentLocale(), { weekday: "short" }).format(at);
  return dateFmt(at);
}
