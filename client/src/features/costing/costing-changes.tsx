/**
 * What changed in a costing, for whoever decides it again: since it was approved,
 * in the next version of an approved one, and since an approver refused it
 * (CST-39). One drawing for the costing's page and the Review window.
 *
 * The point is that it is SHORT. An approver asked to read a sheet a second time
 * should read three rows, not fourteen, so unchanged lines are counted, never
 * listed.
 */
import type { ReactNode } from "react";
import { Pill, type Tone } from "@/components/ui/pill";
import type * as api from "@/lib/costing-api";
import { money, percentFmt } from "@/lib/format";
import { tr, trc, tv } from "@/lib/i18n";
import { figureWords, qtyText, unchangedWords } from "./costing-model";

type Change = "added" | "changed" | "removed";
const CHANGE: Record<Change, { word: string; tone: Tone }> = {
  changed: { word: "Changed", tone: "warn" },
  added: { word: "Added", tone: "ok" },
  removed: { word: "Removed", tone: "bad" },
};

type Line = api.CostingAmendmentLine & { was?: api.CostingLineFigures; is?: api.CostingLineFigures };

function ChangedLine({ line: l, kind, currency }: { line: Line; kind: Change; currency: string }) {
  const now = l.price_missing ? tr("No price yet") : money(l.amount, currency);
  // The two amounts say a price that moved alone; what they do not say is in words, a quantity first.
  const priceAlone = Boolean(l.was && l.is && l.delta !== 0 && l.was.qty === l.is.qty);
  const words = l.was && l.is ? figureWords(priceAlone ? { ...l.was, unit_cost: l.is.unit_cost } : l.was, l.is, currency) : [];
  return (
    <li className="flex flex-wrap items-baseline gap-2 py-1">
      <Pill tone={CHANGE[kind].tone}>{trc(CHANGE[kind].word, "line")}</Pill>
      <span className="min-w-0 break-words text-sm text-foreground">{l.label}</span>
      <span className="num micro">{kind === "changed" && l.was_amount !== undefined && l.delta !== 0 ? `${money(l.was_amount, currency)} → ${now}` : now}</span>
      {!l.price_missing && l.delta !== 0 && <Moved by={l.delta} currency={currency} />}
      {words.map((s) => (
        <span key={s} className="micro">
          {s}
        </span>
      ))}
    </li>
  );
}

/** By how much an amount moved, and what share that is `of` what it was. */
const Moved = ({ by, of, currency }: { by: number; of?: number; currency: string }) => {
  const sign = by >= 0 ? "+" : "";
  return (
    <span className={`num micro ${by >= 0 ? "text-warn" : "text-ok"}`}>
      {sign}
      {money(by, currency)}
      {of ? ` (${sign}${percentFmt(Math.round((by / of) * 10000) / 100)})` : ""}
    </span>
  );
};

/** The lines that moved: changed, then added, then removed. */
export function ChangedLines({ a, currency }: { a: { [K in Change]: Line[] }; currency: string }) {
  const kinds: Change[] = ["changed", "added", "removed"];
  return (
    <ul className="divide-y">
      {kinds.flatMap((kind) => a[kind].map((l, i) => <ChangedLine key={`${kind}-${l.key}-${i}`} line={l} kind={kind} currency={currency} />))}
    </ul>
  );
}

/** The one total of a costing, before and now. */
function PlannedCost({ total, currency, was, children }: Pick<api.CostingMoves, "total" | "currency"> & { was?: string | null; children: ReactNode }) {
  return (
    <p className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
      <span className="micro">{tr("Planned Cost")}</span>
      <span className="num text-foreground">{`${money(total.from, was ?? currency)} → ${money(total.to, currency)}`}</span>
      {children}
    </p>
  );
}

/** What moved since a costing was approved, in the sheet opened again or in its next version: its page and the Review window. */
export function VersionChanges({ next: { total, currency, ...a } }: { next: Omit<api.CostingMoves, "changed"> & { changed: Line[] } }) {
  const by = total.to - total.from;
  return (
    <div className="space-y-2 text-sm">
      <PlannedCost total={total} currency={currency}>
        {by !== 0 && <Moved by={by} of={total.from} currency={currency} />}
      </PlannedCost>
      <ChangedLines a={a} currency={currency} />
      {a.unchanged_count > 0 && <p className="micro">{unchangedWords(a.unchanged_count)}</p>}
    </div>
  );
}

/** What its author corrected since the costing was refused, with its total before and now. */
export function Corrected({ since }: { since: api.CostingCorrection }) {
  if (!since.has_changes) return <p className="text-sm text-foreground">{tr("Sent again without a change.")}</p>;
  const { total, currency, was_currency: was, rate } = since;
  return (
    <div className="space-y-2 text-sm">
      <PlannedCost total={total} currency={currency} was={was}>
        {!was && total.from !== total.to && <Moved by={total.to - total.from} currency={currency} />}
      </PlannedCost>
      {was && (
        <p>
          {tv("Now in {{to}}, it was in {{from}}.", { to: currency, from: was })} {tr("The lines are not compared from one currency to another.")}
        </p>
      )}
      {rate && <p>{tv("The exchange rate was {{from}}, it is now {{to}}.", { from: qtyText(rate.from, 8), to: qtyText(rate.to, 8) })}</p>}
      {since.remarks && <p>{tr("The remarks were changed.")}</p>}
      <ChangedLines a={since} currency={currency} />
      {since.unchanged_count > 0 && <p className="micro">{unchangedWords(since.unchanged_count)}</p>}
    </div>
  );
}
