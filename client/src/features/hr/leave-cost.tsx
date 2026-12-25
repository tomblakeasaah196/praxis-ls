/**
 * What the leave being typed would use, and what would be left (TIM-42).
 *
 * Shared by HR's New Request and the person's own Request Leave. The server
 * answers, with the same arithmetic the approval uses: working days of that
 * person's own week, holidays from the Working Calendar, and the balance of
 * the YEAR THE DATES ARE IN. The form used to show this year's balance for
 * next year's leave.
 */
import { tr, tv } from "@/lib/i18n";
import { cn } from "@/lib/cn";
import { dateFmt } from "@/lib/format";
import { useResource } from "@/lib/use-resource";
import { useDebounced } from "@/lib/use-debounced";
import * as api from "@/lib/hr-api";
import { costText, daysText, sourceText } from "./leave-model";

export function LeaveCost({ ask, ready = true }: { ask: api.LeaveQuoteAsk; ready?: boolean }) {
  // Dates arrive a keystroke at a time; a span typed backwards is not asked about.
  const backwards = Boolean(ask.starts_on && ask.ends_on && ask.ends_on < ask.starts_on);
  const key = useDebounced(JSON.stringify(backwards ? { ...ask, ends_on: undefined } : ask), 250);
  const q = useResource<api.LeaveQuote | null>(
    () => (ready ? api.leaveQuote(JSON.parse(key) as api.LeaveQuoteAsk) : Promise.resolve(null)),
    [ready, key],
    { fresh: true },
  );
  if (!ready) return null;
  const d = q.data;
  // A cost that could not be read is not a reason to stop: the server checks again on Send.
  if (!d) return q.loading ? <p className="text-xs text-muted-foreground">{tr("Checking entitlement…")}</p> : null;
  const cost = costText(d);
  const short = d.limited && !d.allow_negative && d.left !== null && d.left < 0;
  return (
    <div className="space-y-1 text-xs text-muted-foreground" aria-live="polite">
      {d.problem ? (
        <p className="font-medium text-destructive">{tr(d.problem)}</p>
      ) : cost ? (
        <p className={cn("text-sm font-semibold", short ? "text-destructive" : "text-foreground")}>{cost}</p>
      ) : null}
      {d.limited && d.available !== null && (
        <p>
          {tv("{{label}}: {{value}}", {
            label:
              d.projected && d.by
                ? tv("{{days}} will be available by {{date}}", { days: daysText(d.available), date: dateFmt(d.by) })
                : tv("{{days}} available for {{year}}", { days: daysText(d.available), year: d.year }),
            value: sourceText(d),
          })}
          .
        </p>
      )}
      {!d.is_paid && <p>{tr("Unpaid: it needs approving like any leave, and payroll takes these days off the pay.")}</p>}
      {d.available_from && d.available_from > new Date().toISOString().slice(0, 10) && (
        <p className="font-medium text-foreground">
          {tv("Annual leave can be taken from {{date}}.", { date: dateFmt(d.available_from) })}
        </p>
      )}
    </div>
  );
}
