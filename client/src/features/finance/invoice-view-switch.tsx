/**
 * The All Invoices · Ageing switch, drawn under the Billing tab bar on both
 * views. The views, their modules and the URL binding are in invoice-views.ts.
 */
import { Segmented } from "@/components/ui/segmented";
import { tr } from "@/lib/i18n";
import { useInvoiceView } from "./invoice-views";

/** Nothing when the reader may open only one of the two views. */
export function InvoiceViews() {
  const [value, onChange, options] = useInvoiceView();
  if (options.length < 2) return null;
  return (
    <div className="mb-3">
      <Segmented label={tr("Invoices view")} value={value} onChange={onChange} options={options} />
    </div>
  );
}
