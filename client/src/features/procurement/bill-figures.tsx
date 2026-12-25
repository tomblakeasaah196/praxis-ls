import { amount } from "@/lib/format";
import { tr } from "@/lib/i18n";

/**
 * What a supplier's bill comes to: under the form that enters it, and in the
 * window that sends or posts it, so nobody does either without seeing which
 * bill it is and what the supplier will be paid.
 */
export function BillFigures({
  title,
  beforeVat,
  vat,
  withheld,
  currency,
}: {
  /** The bill, where the window does not say it: its supplier and their number. */
  title?: string;
  beforeVat: number;
  vat: number;
  withheld: number;
  currency: string;
}) {
  const rows = [
    { label: tr("Before VAT"), value: beforeVat },
    { label: tr("VAT"), value: vat },
    ...(withheld ? [{ label: tr("Tax Withheld"), value: -withheld }] : []),
  ];
  return (
    <div className="rounded-lg border border-border bg-card/40 px-3 py-2 text-sm">
      {title && <p className="mb-1 truncate font-medium text-foreground">{title}</p>}
      <dl className="space-y-1">
        {rows.map((r) => (
          <div key={r.label} className="flex items-baseline justify-between text-muted-foreground">
            <dt>{r.label}</dt>
            <dd className="num">{amount(r.value, currency)}</dd>
          </div>
        ))}
        <div className="flex items-baseline justify-between border-t border-border pt-1 font-medium">
          <dt className="text-foreground">{tr("To Pay the Supplier")}</dt>
          <dd className="num text-primary-ink">{amount(beforeVat + vat - withheld, currency)}</dd>
        </div>
      </dl>
    </div>
  );
}
