/**
 * How much of an operations file has actually gone — read back from its notes.
 *
 * ── THE QUESTION NOTHING COULD ANSWER ───────────────────────────────────────
 * A sea file carries twelve containers and they do not clear together. Three
 * notes are raised over three weeks, and the only thing any screen could say
 * about one of them was its own status. "Is this file finished?" meant opening
 * all three and doing the arithmetic on paper — which is how a thirteenth truck
 * gets sent for a box that was signed for last Tuesday.
 *
 * Nothing here is stored. The notes ARE the record; this reads them back
 * (GET /delivery-notes/progress), so there is no second number to drift from
 * the first the moment a note is cancelled.
 *
 * Its own module because the FORM and the 360 both show it: the form so an
 * operator raising a note can see what is left, the 360 so the person looking
 * at one note can see the file it belongs to.
 */
import { DocButton } from "@/components/doc-button";
import { MeterGroup } from "@/components/ui/meter";
import { Panel } from "@/components/ui/panel";
import { Pill, type Tone } from "@/components/ui/pill";
import { cn } from "@/lib/cn";
import { num } from "@/lib/format";
import { tr, tv } from "@/lib/i18n";
import type * as api from "@/lib/operations-api";
import { containersLeft } from "./containers-left";

const BOX_TONE: Record<string, Tone> = {
  DELIVERED: "ok",
  IN_TRANSIT: "warn",
  OUTSTANDING: "mute",
};

/** The three things a box can be. */
const boxWord = (state: string): string =>
  ({ DELIVERED: tr("Signed For"), IN_TRANSIT: tr("Out with a Driver"), OUTSTANDING: tr("Still to Go") })[state] || "";

/** "Signed For: 4": the label, then the figure. A sentence put together from
 *  translated pieces reads in English word order whatever language it wears. */
const counted = (state: string, n: number) => `${boxWord(state)}: ${num(n)}`;

/**
 * The file's delivery progress, derived from its notes.
 *
 * It renders NOTHING when the file's service type does not capture containers.
 * A customs-brokerage file is not "0 of 0 delivered" — it has no boxes to count,
 * and a panel saying so is a panel that teaches operators to ignore panels.
 */
export function DeliveryProgressPanel({
  progress: data,
  highlightNoteRef,
  fileId,
}: {
  /** Its file, where the Delivery Summary may be opened once nothing is left (DEL-10). */
  fileId?: string | null;
  progress: api.DeliveryProgress | null;
  /** The note being looked at, marked in the box list so "which of these did
   *  THIS note carry" is answered without cross-referencing two lists. */
  highlightNoteRef?: string | null;
}) {
  if (!data || !data.captures_containers || data.total === 0) return null;
  const { total, delivered, in_transit: inTransit, outstanding, complete } = data;

  return (
    <Panel
      title={tr("Delivery Progress")}
      about={tr("All the containers of this file, across its delivery notes. A cancelled note is not counted.")}
      action={
        complete ? (
          <span className="flex flex-wrap items-center gap-2">
            <Pill tone="ok">{tr("Fully Delivered")}</Pill>
            {fileId ? <DocButton docType="DELIVERY_SUMMARY" id={fileId} label={tr("View Delivery Summary")} /> : null}
          </span>
        ) : (
          <Pill tone="warn">{tv("Containers Left: {{n}}", { n: num(containersLeft(data)) })}</Pill>
        )
      }
    >
      <div className="space-y-4">
        <MeterGroup
          ariaLabel={tv("Containers: {{delivered}} of {{total}} signed for, {{road}} out with a driver, {{left}} still to go", {
            delivered,
            total,
            road: inTransit,
            left: outstanding,
          })}
          max={total}
          rows={[
            { label: boxWord("DELIVERED"), value: delivered, display: `${delivered} / ${total}`, tone: "ok" },
            { label: boxWord("IN_TRANSIT"), value: inTransit, display: String(inTransit), tone: "warn" },
            { label: boxWord("OUTSTANDING"), value: outstanding, display: String(outstanding), tone: "neutral" },
          ]}
        />

        {/* Box by box, because the totals are the summary and the dispute is
            always about one number. The note beside it is the one somebody
            signed: the answer to "who has it". */}
        {data.boxes.length > 0 && (
          <ul className="grid grid-cols-1 gap-1 sm:grid-cols-2">
            {data.boxes.map((b) => {
              const note = b.delivered_on_note || b.issued_on_note;
              return (
                <li
                  key={b.id}
                  className={cn(
                    "flex items-center justify-between gap-2 rounded border border-line px-2 py-1 text-sm",
                    highlightNoteRef && note === highlightNoteRef && "border-primary/60 bg-primary/5",
                  )}
                >
                  <span className="num min-w-0 truncate">
                    <span className="font-medium">{b.container_no || tr("No number yet")}</span>
                    <span className="text-muted-foreground">
                      {[b.container_type, note].filter(Boolean).map((x) => ` · ${x}`).join("")}
                    </span>
                  </span>
                  <Pill tone={BOX_TONE[b.state] || "mute"}>{boxWord(b.state)}</Pill>
                </li>
              );
            })}
          </ul>
        )}

        {/* The grouped shape (10708): equipment the file states as a quantity
            because the Bill of Lading has not numbered the boxes yet. It still
            counts towards the file, split three ways like everything else. */}
        {data.groups.length > 0 && (
          <ul className="space-y-1">
            {data.groups.map((g) => (
              <li key={g.id} className="flex flex-wrap items-baseline justify-between gap-x-3 text-sm">
                <span className="num font-medium">
                  {g.qty} × {g.container_type}
                  <span className="micro block font-normal text-muted-foreground">{tr("No number on the file yet")}</span>
                </span>
                <span className="text-muted-foreground">
                  {[
                    counted("DELIVERED", g.delivered_qty),
                    ...(g.in_transit_qty > 0 ? [counted("IN_TRANSIT", g.in_transit_qty)] : []),
                    ...(g.outstanding_qty > 0 ? [counted("OUTSTANDING", g.outstanding_qty)] : []),
                  ].join(" · ")}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Panel>
  );
}
