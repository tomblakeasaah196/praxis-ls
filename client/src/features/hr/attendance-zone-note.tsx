/**
 * "Times in Douala time": which clock a list of attendance times is read off
 * (owner, 4 Dec 2026: "exact clock-in and clock-out times"). Times are shown in
 * the workplace's zone, not the reader's device, so a manager in Lagos or Paris
 * reads the time the employee's own clock showed. Saying which zone that is
 * means nobody has to guess.
 */
import { tv } from "@/lib/i18n";
import { zoneCity } from "@/lib/format";

export function ZoneNote({ timeZone }: { timeZone?: string | null }) {
  const city = zoneCity(timeZone);
  if (!city) return null;
  return (
    <span className="micro normal-case font-normal text-muted-foreground">
      {tv("Times in {{city}} time", { city })}
    </span>
  );
}
