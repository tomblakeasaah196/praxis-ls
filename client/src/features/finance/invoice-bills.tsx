/**
 * The supporting bills, as the invoice's own windows say them (BIL-05): under
 * each line of the worksheet, before it is submitted, and before a draft is
 * begun on a file that cannot be invoiced yet.
 */
import * as React from "react";
import { AccessLink } from "@/components/ui/access-link";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { money } from "@/lib/format";
import { tr, tv } from "@/lib/i18n";
import type { InvoiceCharge, InvoicePackage, PackageBlocker } from "@/lib/invoice-package-api";
import { serverWords } from "@/lib/server-words";
import { chargeEndingAt, type InvoiceLine } from "./invoice-lines";
import { AddBillDialog } from "./supporting-bill-add";
import { blockerText, supportingBillsPath } from "./supporting-bills-words";

/** Under the last line of a charge the client pays back: what its bills come to, and one more from here. */
export function LineBills({ at, lines, pack, decimals, onPack }: { at: number; lines: InvoiceLine[]; pack: InvoicePackage | null; decimals: number; onPack: (p: InvoicePackage) => void }) {
  const [adding, setAdding] = React.useState<InvoiceCharge | null>(null);
  const charge = pack?.charges.find((c) => c.repaid && c.dictionary_item_id === lines[at].dictionary_item_id);
  // As typed, not as saved: the two are compared on what the screen shows.
  const here = charge && chargeEndingAt(lines, at, decimals);
  if (!pack || !charge || !here) return null;
  const ticked = charge.bills.filter((b) => b.included);
  const agrees = charge.covered !== null && Math.abs(charge.covered - here.amount) < 1 && ticked.every((b) => b.amount !== null);
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
      <span className={ticked.length && !agrees ? "text-warn" : undefined}>
        {ticked.length
          ? tv("Bills: {{covered}} for {{billed}} invoiced.", { covered: money(charge.covered ?? 0, "XAF"), billed: money(here.amount, "XAF") })
          : charge.reason
            ? tr("No bill, and the reason is written.")
            : tr("No bill yet.")}
      </span>
      {pack.editable && (
        // @access:open the form this stands in opens only for whoever may edit the invoice.
        <Button type="button" size="sm" variant="outline" onClick={() => setAdding(charge)}>
          {tr("Add a Bill")}
        </Button>
      )}
      {adding && (
        <AddBillDialog
          invoiceId={pack.invoice.invoice_id}
          charge={adding}
          onClose={() => setAdding(null)}
          onAdded={(next) => {
            onPack(next);
            setAdding(null);
          }}
        />
      )}
    </div>
  );
}

/** What the bills still lack before the invoice can be submitted, and the way there. */
export function BillsNotReady({ invoiceId, blockers }: { invoiceId: string; blockers: PackageBlocker[] }) {
  if (!blockers.length) return null;
  return (
    <Callout
      tone="warn"
      title={tr("Its supporting bills are not complete")}
      action={
        <AccessLink to={supportingBillsPath(invoiceId)} className="btn-surface inline-flex h-8 items-center rounded-lg px-3 text-[13px] no-underline">
          {tr("Open Supporting Bills")}
        </AccessLink>
      }
    >
      {blockers.map((b) => (
        <p key={`${b.code}:${"doc_id" in b ? b.doc_id : b.dictionary_item_id}`}>{blockerText(b)}</p>
      ))}
    </Callout>
  );
}

/** Said as soon as the file is chosen, with the way to its reconciliation. */
export function FileNotReady({ dossierId, why }: { dossierId: string; why: string | null }) {
  if (!why) return null;
  return (
    <Callout
      tone="warn"
      title={tr("This file cannot be invoiced yet")}
      action={
        <AccessLink to={`/costing/reconciliation?dossier=${dossierId}`} className="btn-surface inline-flex h-8 items-center rounded-lg px-3 text-[13px] no-underline">
          {tr("Open Its Reconciliation")}
        </AccessLink>
      }
    >
      {serverWords(why)}
    </Callout>
  );
}
