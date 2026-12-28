/**
 * The Deposit Invoices · Pro Formas switch, drawn under the Billing tab bar on
 * both views. The views, their modules and the URL binding are in deposit-views.ts.
 */
import { Segmented } from "@/components/ui/segmented";
import { tr } from "@/lib/i18n";
import { useDepositView } from "./deposit-views";

/** Nothing when the reader may open only one of the two views. */
export function DepositViews() {
  const [value, onChange, options] = useDepositView();
  if (options.length < 2) return null;
  return (
    <div className="mb-3">
      <Segmented label={tr("Proformas and deposits view")} value={value} onChange={onChange} options={options} />
    </div>
  );
}
