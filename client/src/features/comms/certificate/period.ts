/**
 * The two ends of a certified conversation: which day each one's list shows,
 * and which message a typed time means. Apart from the components so the rules
 * can be tested without a screen.
 */
import type { PickMessage } from "@/lib/certificate-api";

export type Side = "start" | "end";

/** One end as the person has set it: the time in the field, and the message picked. */
export type End = {
  /** `YYYY-MM-DDTHH:mm` on the reader's clock, or "" while it is being typed. */
  value: string;
  message: PickMessage | null;
};

const two = (n: number) => String(n).padStart(2, "0");

/** An instant as the date and time field holds it, on the reader's clock. */
export function toFieldValue(at: string | Date): string {
  const d = new Date(at);
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}T${two(d.getHours())}:${two(d.getMinutes())}`;
}

export const dayOf = (value: string) => value.slice(0, 10);
export const startOfDay = (value: string) => `${dayOf(value)}T00:00`;
export const endOfDay = (value: string) => `${dayOf(value)}T23:59`;

/** The day around a field's value, as the two instants the API is asked for. */
export function dayBounds(value: string): { since: string; until: string } {
  const [y, m, d] = dayOf(value).split("-").map(Number);
  // The next day by the calendar, not by 24 hours: a day a clock changes on is
  // not 24 hours long.
  return { since: new Date(y, m - 1, d).toISOString(), until: new Date(y, m - 1, d + 1).toISOString() };
}

/**
 * The message a typed time means. For the start, the first one from that
 * minute on; for the end, the last one up to the end of that minute. When
 * there is none on that side, the nearest one there is.
 */
export function messageAt(messages: PickMessage[], value: string, side: Side): PickMessage | null {
  if (!messages.length || !value) return null;
  const from = new Date(value).getTime();
  if (Number.isNaN(from)) return null;
  const at = (m: PickMessage) => new Date(m.created_at).getTime();
  if (side === "start") return messages.find((m) => at(m) >= from) || messages[messages.length - 1];
  const upTo = messages.filter((m) => at(m) < from + 60_000);
  return upTo[upTo.length - 1] || messages[0];
}

/** True when the last message was sent before the first one. */
export function reversed(start: PickMessage | null, end: PickMessage | null): boolean {
  if (!start || !end) return false;
  return new Date(end.created_at).getTime() < new Date(start.created_at).getTime();
}
