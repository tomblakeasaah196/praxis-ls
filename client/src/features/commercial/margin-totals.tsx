/**
 * What a set of quotations earns, on one strip: the Quotations list draws it over
 * its filters, Margins over its period.
 *
 * One currency at a time. A quotation in euros and one in francs are never added
 * together, so when there is more than one the reader picks which to look at.
 */
import { InfoHint } from "@/components/ui/info-hint";
import { KpiRow, KpiTile } from "@/components/ui/kpi-tile";
import { Segmented } from "@/components/ui/segmented";
import { pct } from "@/lib/margin-words";
import { money, num } from "@/lib/format";
import { tr, tv } from "@/lib/i18n";
import type { QuotationFigures } from "@/lib/quotation-api";

export type MarginTotals = QuotationFigures & { quotations: number };

export function MarginStrip({ totals: t, currency }: { totals: MarginTotals; currency: string }) {
  return (
    <div className="space-y-2">
      <KpiRow stack>
        <KpiTile label={tr("Quotations")} value={num(t.quotations)} />
        <KpiTile label={tr("Price")} value={money(t.price, currency)} hint={tr("Before VAT")} />
        <KpiTile label={tr("Cost")} value={money(t.cost, currency)} />
        <KpiTile label={tr("Margin")} value={money(t.margin, currency)} tone={t.margin < 0 ? "bad" : "ok"} />
        <KpiTile label={tr("Margin %")} value={pct(t.percent)} hint={tr("Margin on the price")} tone={t.margin < 0 ? "bad" : "ok"} />
      </KpiRow>
      <p className="micro flex flex-wrap items-center gap-1">
        {t.uncosted > 0 ? (
          <span>{tv("Quotations with a charge that has no cost, so their margin reads too high: {{n}}.", { n: t.uncosted })}</span>
        ) : (
          <span>{tr("Every charge has its cost.")}</span>
        )}
        <InfoHint label={tr("About these totals")}>
          {tr("Each offer counts once, at the version last sent. Drafts of a new version, replaced versions and quotations with no charge are left out.")}
        </InfoHint>
      </p>
    </div>
  );
}

/** Which currency to look at. Nothing to pick, nothing drawn. */
export function CurrencyPicker({ value, options, onChange }: { value: string; options: string[]; onChange: (currency: string) => void }) {
  if (options.length < 2) return null;
  return <Segmented label={tr("Currency")} value={value} onChange={onChange} options={options.map((c) => ({ value: c, label: c }))} />;
}
