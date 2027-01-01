/**
 * RecordDetails: what a record says of itself, on its 360 and beside its paper.
 * The day it was created and by whom, the last change a person made to it, who
 * approved or posted it, and for a client or a supplier the day of their last
 * activity. Each day has its age in words beside it: "3 days ago".
 *
 * WHO SEES IT. Those who approve in the record's module, and nobody else (owner,
 * 30/12/2026): "Normal work or view do not see these new fields." For them it
 * draws nothing and asks the server nothing (lib/record-details.ts), so a page
 * puts it down without a condition of its own. The one thing open to everybody,
 * the day of the last change, is the grey line of the register (`<UpdatedOn>`).
 *
 * WHERE. On the Overview tab of a 360, after its own cards. Where a 360 has no
 * Overview, at the end of the tab it opens on. A page with neither has it last.
 *
 * @example
 *   <RecordDetails kind="client" id={partyId} readWith={d} />
 */
import * as React from "react";
import { type RecordKind } from "@shared";
import { cn } from "@/lib/cn";
import { agoFmt, dateFmt } from "@/lib/format";
import { tr, trc, tv } from "@/lib/i18n";
import { useRecordDetails, type RecordFacts } from "@/lib/record-details";
import { Button } from "@/components/ui/button";
import { InfoHint } from "@/components/ui/info-hint";
import { Skeleton } from "@/components/ui/skeleton";

type Activity = NonNullable<RecordFacts["last_activity"]>["what"];
const ACTIVITY: Record<Activity, string> = {
  FILE: "operations file",
  QUOTATION: "quotation",
  INVOICE: "invoice",
  PAYMENT: "payment",
  MESSAGE: "message",
  ORDER: "purchase order",
};

/** "05 Jan 2027 by JBS Praxis", or the day alone where nobody is known to have done it. */
function said({ at, by, system }: { at: string; by: string | null; system?: boolean }, outside = false): string {
  const name = outside ? tr("someone without a Praxis account") : by || (system ? trc("System", "author") : null);
  return name ? tv("{{date}} by {{name}}", { date: dateFmt(at), name }) : dateFmt(at);
}

function linesOf({ created, changed, decided, last_activity: last }: RecordFacts): { label: string; text: string; at?: string }[] {
  return [
    ...(created ? [{ label: tr("Created"), text: said(created), at: created.at }] : []),
    ...(changed ? [{ label: tr("Updated"), text: said(changed, changed.outside), at: changed.at }] : []),
    ...(decided ? [{ label: decided.says === "POSTED" ? tr("Posted") : tr("Approved"), text: said(decided), at: decided.at }] : []),
    ...(last ? [{ label: tr("Last Activity"), text: `${dateFmt(last.at)}, ${tr(ACTIVITY[last.what])}`, at: last.at }] : []),
    // Every place was looked at and there was none. Absent, it says nothing: some of them are not this reader's to open.
    ...(last === null ? [{ label: tr("Last Activity"), text: trc("None yet", "feminine") }] : []),
  ];
}

export function RecordDetails({
  kind,
  id,
  readWith,
  look = "card",
  titleAs: Title = "h3",
  className,
}: {
  /** What kind of record it is. Nothing is drawn for a paper that has none. */
  kind: RecordKind | null | undefined;
  /** Its id, or its code where it goes by one. */
  id: string | null | undefined;
  /** What the page read of the record. Read again there, its details are read again here. */
  readWith?: unknown;
  /** `aside`: the slim panel beside a paper. */
  look?: "card" | "aside";
  /** The level of the headings beside it. */
  titleAs?: "h2" | "h3";
  className?: string;
}) {
  const { may, facts, error, reload } = useRecordDetails(kind, id, readWith);
  if (!may) return null;
  const lines = facts && linesOf(facts);
  if (lines && !lines.length) return null;
  const aside = look === "aside";

  return (
    <section
      className={cn("rounded-xl border p-4 [container-type:inline-size]", aside ? "border-line" : "bg-card", className)}
      aria-busy={!lines && !error}
      data-testid="record-details"
    >
      <div className="mb-3 flex items-center gap-1.5">
        <Title className={aside ? "micro" : "text-sm font-semibold text-foreground"}>{tr("Record Details")}</Title>
        <InfoHint label={tr("About Record Details")}>
          {tr("Only people with approval rights here see this. Opening the page does not count as an update.")}
        </InfoHint>
      </div>
      {lines ? (
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 text-sm">
          {lines.map(({ label, text, at }) => {
            const ago = agoFmt(at);
            return (
              <React.Fragment key={label}>
                <dt className="text-muted-foreground">{label}</dt>
                <dd className={cn("min-w-0 break-words text-foreground", aside && "text-right")}>
                  {text}
                  {ago && (
                    <>
                      {" "}
                      {/* After the name where there is room, under it in a slim card. */}
                      <span className="whitespace-nowrap text-muted-foreground [@container(max-width:28rem)]:block [@container(max-width:28rem)]:text-xs">
                        <span aria-hidden className="[@container(max-width:28rem)]:hidden">
                          ·{" "}
                        </span>
                        {ago}
                      </span>
                    </>
                  )}
                </dd>
              </React.Fragment>
            );
          })}
        </dl>
      ) : error ? (
        <div className="space-y-2">
          <p className="text-sm text-muted-foreground">{error}</p>
          <Button size="sm" variant="outline" onClick={reload}>
            {tr("Try Again")}
          </Button>
        </div>
      ) : (
        <div className="space-y-2.5">
          <Skeleton className="h-4 w-56 max-w-full" />
          <Skeleton className="h-4 w-56 max-w-full" />
        </div>
      )}
    </section>
  );
}
