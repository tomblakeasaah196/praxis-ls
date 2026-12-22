/** What a settled day is called, and what a time typed for it means. */
import { tr } from "@/lib/i18n";
import { isoDayIn, timeFmt } from "@/lib/format";

const DAY_STATUS: Record<string, string> = {
  PRESENT: "Present",
  LATE: "Late",
  ABSENT: "Absent",
  ON_LEAVE: "On Leave",
  ON_MISSION: "On Mission",
  SUSPENDED: "Suspended",
  OFF: "Day Off",
  WEEKEND: "Day Off",
  HOLIDAY: "Holiday",
};

/** The same words on every screen that names a day, in the reader's language. */
export const dayStatusLabel = (status?: string | null) => (status ? tr(DAY_STATUS[status] || status) : "");

/**
 * The instant a wall-clock time ("2026-12-22T17:30") names in the workplace's
 * zone. A manager typing 17:30 from Paris means 17:30 where the person works.
 */
export function instantIn(wall: string, zone?: string | null): string {
  const asUtc = Date.parse(`${wall}:00Z`);
  const there = new Date(asUtc);
  const shown = Date.parse(`${isoDayIn(there, zone)}T${timeFmt(there, zone)}:00Z`);
  return new Date(asUtc - (shown - asUtc)).toISOString();
}
