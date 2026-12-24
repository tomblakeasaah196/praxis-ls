/**
 * What a costing counts and no client is billed (owner, 23/12/2026, E2E-75):
 * our own costs, and the charges whose Billable is off. Said once, in one line,
 * when a quotation is built from it, and under its margin.
 */
import { Callout } from "@/components/ui/callout";
import { tr } from "@/lib/i18n";
import { leftOutList } from "@/lib/left-out";
import type { OwnCost } from "@/lib/quotation-api";

export function LeftOut({ own, currency }: { own: OwnCost[]; currency: string }) {
  if (!own.length) return null;
  return (
    <Callout tone="info" title={tr("Left out, not billed to clients:")}>
      {`${leftOutList(own, currency)}.`}
    </Callout>
  );
}
