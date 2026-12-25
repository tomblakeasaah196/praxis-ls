/** When a note rings: what is still to come, and the times Remind Me offers. */
import { isoDayIn } from "@/lib/format";
import { tr } from "@/lib/i18n";

/** Rings still to come. One that has rung is over. */
export const ringsAt = (at: string | null): string | null => (at && new Date(at).getTime() > Date.now() ? at : null);

/** `days` from today at eight, as the company's clock will read it. */
const eightIn = (days: number, now = new Date()) => `${isoDayIn(new Date(now.getFullYear(), now.getMonth(), now.getDate() + days))}T08:00`;
/** Monday, unless tomorrow is one. */
export function choices(now = new Date()): { label: string; at: string }[] {
  const toMonday = (8 - now.getDay()) % 7 || 7;
  return [
    { label: tr("In 1 Hour"), at: new Date(now.getTime() + 3_600_000).toISOString() },
    { label: tr("Tomorrow at 8:00"), at: eightIn(1, now) },
    ...(toMonday > 1 ? [{ label: tr("Monday at 8:00"), at: eightIn(toMonday, now) }] : []),
  ];
}
