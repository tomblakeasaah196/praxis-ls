/**
 * What the file's other invoices bill of a charge already (E2E-117): the whole
 * of a quoted line was billed again on a second invoice, and nobody was told.
 *
 * Said once for each charge, under the last of its lines, while they are being
 * written. A line may be billed in parts, up to what the client accepted. Above
 * that the save asks for a reason, and this says so before it does.
 */
import type { AlreadyBilled as Billed, RealCost } from "@/lib/finance-api";
import { cn } from "@/lib/cn";
import { money } from "@/lib/format";
import { tr, tv } from "@/lib/i18n";
import { papersNamed } from "./billed-on";
import { chargeEndingAt, type InvoiceLine } from "./invoice-lines";

export function AlreadyBilled({ at, lines, already, costs, decimals }: {
  at: number;
  lines: InvoiceLine[];
  already: Billed[];
  /** What the file really paid: a charge paid for the client may be billed up to it. */
  costs: RealCost[];
  decimals: number;
}) {
  const id = lines[at].dictionary_item_id;
  const found = already.find((b) => b.dictionary_item_id === id);
  const here = found && chargeEndingAt(lines, at, decimals);
  if (!here) return null;
  const { billed, quoted, on } = found;
  const papers = papersNamed(on);
  const paid = lines[at].is_disbursement ? (costs.find((c) => c.dictionary_item_id === id)?.recorded ?? 0) : 0;
  // Every line is rounded on its own: a franc for each is no more than was quoted.
  const above = quoted !== null && billed + here.amount > Math.max(quoted, paid) + here.count + on.length;
  return (
    <p className={cn(above && "text-warn")}>
      {quoted === null
        ? tv("Already billed on {{papers}}: {{amount}}.", { papers, amount: money(billed) })
        : tv("Already billed on {{papers}}: {{amount}} of the {{quoted}} quoted.", { papers, amount: money(billed), quoted: money(quoted) })}
      {above && <> {tr("Billing more needs a written reason.")}</>}
    </p>
  );
}
