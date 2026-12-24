import { cn } from "@/lib/cn";
import { dateTimeFmt } from "@/lib/format";
import { dueTone } from "@/lib/lead-api";

const TONE_TEXT: Record<"bad" | "warn", string> = {
  bad: "text-[rgb(var(--bad))]",
  warn: "text-[rgb(var(--warn))]",
};

/** A date that is due: red when overdue, amber today (§3.2). */
export function DueDate({ at, className }: { at: string | null | undefined; className?: string }) {
  if (!at) return null;
  const tone = dueTone(at);
  return (
    <time dateTime={at} className={cn("num", tone ? TONE_TEXT[tone] : null, className)}>
      {dateTimeFmt(at)}
    </time>
  );
}
