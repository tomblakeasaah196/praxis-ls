/**
 * In another currency, the rate a quotation's invoice will use (E2E-74):
 * invoices are in francs. Today's on a draft; the one it was sent with after.
 * With no rate on file it cannot be sent, so that is said before anybody tries.
 */
import { currentLocale, tr, tv } from "@/lib/i18n";
import { AccessLink } from "@/components/ui/access-link";
import { Callout } from "@/components/ui/callout";
import type { Quotation } from "@/lib/quotation-api";

export function QuotationRate({ quotation: q }: { quotation: Pick<Quotation, "currency" | "status" | "exchange"> }) {
  const currency = q.currency || "XAF";
  if (currency === "XAF") return null;
  const draft = q.status === "DRAFT";
  if (!q.exchange) {
    return draft ? (
      <Callout
        tone="warn"
        title={tr("No Exchange Rate")}
        action={
          <AccessLink to="/master/currencies" whenDenied="hide" className="text-primary-ink underline">
            {tr("Open Currencies")}
          </AccessLink>
        }
      >
        {tv("There is no {{currency}} rate on file. Add it in Master Data › Currencies before you send this quotation.", { currency })}
      </Callout>
    ) : null;
  }
  const rate = q.exchange.rate.toLocaleString(currentLocale(), { maximumFractionDigits: 8 });
  return (
    <p className="text-xs text-muted-foreground">
      {draft
        ? tv("1 {{currency}} = {{rate}} XAF today. The rate is fixed when you send the quotation, and its invoice uses it.", { currency, rate })
        : tv("1 {{currency}} = {{rate}} XAF, the rate this quotation was sent with. Its invoice uses it.", { currency, rate })}
    </p>
  );
}
