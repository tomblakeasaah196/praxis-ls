/**
 * What a draft comes to and what it still needs, shown before it is posted.
 * The invoice's Submit window and the credit note's Post window show the same,
 * so neither is posted blind (E2E-100).
 */
import * as React from "react";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { cn } from "@/lib/cn";
import type { InvoiceTotals } from "@/lib/finance-api";
import { amount } from "@/lib/format";
import { tr } from "@/lib/i18n";

/** `needs` comes from `stillNeeds`. */
export function NotReady({ title, needs, onEdit }: { title: string; needs: string[]; onEdit?: () => void }) {
  if (!needs.length) return null;
  return (
    <Callout
      tone="warn"
      title={title}
      action={
        onEdit ? (
          // @access:open opens the draft's own form, which asks for the right to change it.
          <Button size="sm" variant="outline" onClick={onEdit}>
            {tr("Edit Draft")}
          </Button>
        ) : undefined
      }
    >
      {needs.map((what) => (
        <p key={what}>{what}</p>
      ))}
    </Callout>
  );
}

export function Figure({ label, value, less, strong }: { label: string; value: number; less?: boolean; strong?: boolean }) {
  return (
    <>
      <span className={strong ? "font-medium text-foreground" : "text-muted-foreground"}>{label}</span>
      <span className={cn("num text-right", strong && "font-medium text-primary-ink")}>
        {less ? "−" : ""}
        {amount(value, "XAF")}
      </span>
    </>
  );
}

export function PostingFigures({ title = tr("Before posting"), totals, children }: {
  title?: string;
  totals: NonNullable<InvoiceTotals["totals"]>;
  children?: React.ReactNode;
}) {
  return (
    <div className="rounded-lg border border-border bg-card/40 p-3 text-sm">
      <div className="micro mb-2 uppercase tracking-wide">{title}</div>
      <div className="grid grid-cols-2 gap-y-1">
        <Figure label={tr("Services (HT)")} value={totals.subtotal_ht} />
        <Figure label={tr("Disbursements")} value={totals.disbursement_total} />
        <Figure label={tr("VAT")} value={totals.tax_total} />
        <Figure label={tr("Total TTC")} value={totals.total} strong />
        {children}
      </div>
    </div>
  );
}
