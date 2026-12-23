/** Vocabulary shared by the Trainings list and the session page. */
import type { Tone } from "@/components/ui/pill";

export const STATUS_TONE: Record<string, Tone> = {
  SCHEDULED: "blue",
  LIVE: "ok",
  DONE: "mute",
  CANCELLED: "bad",
};

export const MODE_LABEL: Record<string, string> = {
  IN_PERSON: "In Person",
  ONLINE: "Online",
  HYBRID: "Hybrid",
};

/** A session's own page. One place, so the list, a notification and ⌘K agree. */
export const sessionPath = (trainingId: string) =>
  `/hr/training/sessions/${encodeURIComponent(trainingId)}`;

/** "1 h 05 min", "45 min". */
export function durationLabel(minutes: number | null | undefined): string {
  if (minutes == null) return "";
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return h ? `${h} h ${String(m).padStart(2, "0")} min` : `${m} min`;
}
