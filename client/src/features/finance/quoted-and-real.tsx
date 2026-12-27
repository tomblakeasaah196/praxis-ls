/**
 * What a charge paid for the client was quoted at, beside what the file really
 * paid for it (owner, 23/12/2026). The invoice may bill the second with no
 * reason asked; any other amount but the quoted one still needs it.
 *
 * Said once for each charge, under the last of its lines: one supplier bill may
 * cover two boxes in one amount.
 */
import { Button } from "@/components/ui/button";
import type { RealCost } from "@/lib/finance-api";
import { money } from "@/lib/format";
import { tr, tv } from "@/lib/i18n";
import { amountOf, type InvoiceLine } from "./invoice-lines";

export function QuotedAndReal({ at, lines, costs, decimals, onBill }: {
  at: number;
  lines: InvoiceLine[];
  costs: RealCost[];
  decimals: number;
  onBill: (cost: RealCost) => void;
}) {
  const cost = costs.find((c) => c.dictionary_item_id === lines[at].dictionary_item_id);
  const same = lines.flatMap((l, i) => (l.dictionary_item_id === lines[at].dictionary_item_id ? [i] : []));
  if (!cost || same[same.length - 1] !== at) return null;
  const here = same.reduce((sum, i) => sum + amountOf(lines[i], decimals), 0);
  const said = [
    same.length > 1 && tv("These {{n}} lines together.", { n: same.length }),
    cost.quoted !== null && tv("Quoted: {{amount}}.", { amount: money(cost.quoted) }),
    cost.recorded > 0 ? tv("Real cost on the file: {{amount}}.", { amount: money(cost.recorded) }) : tr("No cost recorded on the file yet."),
    cost.billed > 0 && tv("Already on its other invoices: {{amount}}.", { amount: money(cost.billed) }),
  ].filter(Boolean);
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
      <span>{said.join(" ")}</span>
      {same.length === 1 && cost.left > 0 && Math.abs(here - cost.left) > 1 && (
        // @access:open fills in the line on the screen; saving it asks for the right.
        <Button type="button" size="sm" variant="outline" onClick={() => onBill(cost)}>
          {tr("Bill the Real Cost")}
        </Button>
      )}
    </div>
  );
}
