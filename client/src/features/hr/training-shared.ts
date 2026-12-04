/** Vocabulary shared by the Trainings list and the session page. */
import type { Tone } from "@/components/ui/pill";

export const STATUS_TONE: Record<string, Tone> = {
  SCHEDULED: "blue",
  LIVE: "ok",
  DONE: "mute",
  CANCELLED: "bad",
};

export const MODE_LABEL: Record<string, string> = {
  IN_PERSON: "In person",
  ONLINE: "Online",
  HYBRID: "Hybrid",
};

/** A session's own page. One place, so the list, a notification and ⌘K agree. */
export const sessionPath = (trainingId: string) =>
  `/hr/training/sessions/${encodeURIComponent(trainingId)}`;

/** Minutes between two instants, or null when either end is missing. */
export function minutesBetween(from?: string | null, to?: string | null): number | null {
  if (!from || !to) return null;
  const ms = new Date(to).getTime() - new Date(from).getTime();
  return Number.isFinite(ms) && ms >= 0 ? Math.round(ms / 60000) : null;
}

/** "1 h 05 min", "45 min". */
export function durationLabel(minutes: number | null | undefined): string {
  if (minutes == null) return "";
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return h ? `${h} h ${String(m).padStart(2, "0")} min` : `${m} min`;
}
