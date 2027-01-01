/**
 * Why clients decline, above the declined quotations (QUO-12; owner, 01/01/2027).
 *
 * Each reason was read on one quotation at a time, so nobody saw that prices
 * lose more offers than dates do. Each is counted here over 3, 6, 12 or 24
 * months with what those offers were worth, and pressing one lists its
 * quotations, each with its client and what they wrote.
 *
 * The amounts are one per currency, never added together, and are not there for
 * a role that may not see money.
 */
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/ui/panel";
import { Segmented } from "@/components/ui/segmented";
import { Skeleton } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/states";
import { cn } from "@/lib/cn";
import { readerName } from "@/lib/dict-label";
import { money, num } from "@/lib/format";
import { tr, tv } from "@/lib/i18n";
import { getQuotationRefusals, type QuotationRefusal } from "@/lib/quotation-api";
import { useResource } from "@/lib/use-resource";

const PERIODS = ["3", "6", "12", "24"] as const;
export const REFUSAL_MONTHS = "12";
/** The period an address asks for, or a year when it asks for one there is not. */
export const refusalMonths = (asked: string) => ((PERIODS as readonly string[]).includes(asked) ? asked : REFUSAL_MONTHS);

/** How the address and the server name the refusals that gave no reason. */
const keyOf = (r: QuotationRefusal) => r.reason_code ?? "NONE";
const nameOf = (r: QuotationRefusal) => (r.reason_code ? readerName(r.label_en, r.label_fr, r.reason_code) : tr("No reason recorded"));

export function QuotationRefusals({
  months,
  reason,
  onMonths,
  onReason,
}: {
  months: string;
  /** The reason the list below is narrowed to, "" for none. */
  reason: string;
  onMonths: (months: string) => void;
  /** The one already chosen takes it off. */
  onReason: (reason: string) => void;
}) {
  const res = useResource(() => getQuotationRefusals(months), [months]);
  const report = res.data;
  const chosen = report?.reasons.find((r) => keyOf(r) === reason);
  const most = Math.max(1, ...(report?.reasons ?? []).map((r) => r.quotations));

  return (
    <Panel
      title={tr("Why Clients Decline")}
      about={tr("Every quotation declined in the period counts, with its total including VAT. The search below does not change these figures.")}
      action={
        <Segmented
          label={tr("Period")}
          value={months}
          onChange={onMonths}
          options={PERIODS.map((p) => ({ value: p as string, label: tv("{{n}} Months", { n: p }) }))}
        />
      }
      className="mb-4"
    >
      {res.error ? (
        <ErrorState message={res.error} />
      ) : !report ? (
        <Skeleton className="h-40 w-full rounded-md" />
      ) : report.refused === 0 ? (
        <p className="text-sm text-muted-foreground">{tr("No quotation was declined in this period.")}</p>
      ) : (
        <ul className="divide-y divide-border">
          {report.reasons.map((r) => (
            <li key={keyOf(r)}>
              <button
                type="button"
                aria-pressed={keyOf(r) === reason}
                disabled={r.quotations === 0}
                onClick={() => onReason(keyOf(r))}
                className={cn(
                  "grid min-h-11 w-full grid-cols-[1fr_auto] items-center gap-x-4 gap-y-1 rounded-md px-2 py-2 text-left text-sm",
                  // The same columns on every row, so that the bars start together and compare.
                  report.money_visible ? "lg:grid-cols-[18rem_minmax(4rem,1fr)_3rem_16rem]" : "lg:grid-cols-[18rem_minmax(4rem,1fr)_3rem]",
                  r.quotations === 0 ? "text-muted-foreground" : "hover:bg-muted",
                  keyOf(r) === reason && "bg-muted",
                )}
              >
                <span className={cn("min-w-0 break-words", r.quotations > 0 && "font-medium text-foreground")}>{nameOf(r)}</span>
                <span aria-hidden className="hidden h-1.5 overflow-hidden rounded-full bg-muted lg:block">
                  <span className="block h-full rounded-full bg-primary" style={{ width: `${(r.quotations / most) * 100}%` }} />
                </span>
                <span className="num text-right">{num(r.quotations)}</span>
                {r.amounts && (
                  <span className="num col-span-2 text-right text-muted-foreground lg:col-span-1">
                    {r.amounts.map((a) => money(a.total, a.currency)).join(" · ")}
                  </span>
                )}
              </button>
            </li>
          ))}
        </ul>
      )}
      {reason && (
        <div className="mt-3 flex flex-wrap items-center gap-3 text-sm" role="status">
          <span>
            {reason === "NONE"
              ? tv("The list shows the quotations declined with no reason recorded, in the last {{n}} months.", { n: months })
              : chosen
              ? tv("The list shows the quotations declined for “{{reason}}” in the last {{n}} months.", { reason: nameOf(chosen), n: months })
              : tv("The list shows one reason only, in the last {{n}} months.", { n: months })}
          </span>
          <Button size="sm" variant="outline" onClick={() => onReason(reason)}>
            {tr("Show All Declined")}
          </Button>
        </div>
      )}
    </Panel>
  );
}
