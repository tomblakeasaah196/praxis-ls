/**
 * An invoice and its supporting bills are two sides of one thing (BIL-05): the
 * pair of tabs both pages carry. Its place is the address, so each side can be
 * opened, reloaded and sent as a link.
 */
import { useNavigate } from "react-router-dom";
import { SectionTabs } from "@/components/ui/section-tabs";
import { tr } from "@/lib/i18n";
import { tabStep } from "@/lib/pressed-tab";
import { useCanOpenRoute } from "@/lib/route-access";
import { supportingBillsPath } from "./supporting-bills-words";

type Side = "invoice" | "bills";

export function InvoiceTabs({ invoiceId, value, count }: { invoiceId: string; value: Side; count?: number }) {
  const navigate = useNavigate();
  const canOpen = useCanOpenRoute();
  const paths: Record<Side, string> = { invoice: `/documents/FINAL_INVOICE/${invoiceId}`, bills: supportingBillsPath(invoiceId) };
  // One side the reader cannot open is not offered, and one side alone needs no tabs.
  if (!canOpen(paths[value === "invoice" ? "bills" : "invoice"])) return null;
  return (
    <SectionTabs<Side>
      label={tr("Invoice Views")}
      value={value}
      // A step, like any tab. Each page's own Back leaves the invoice from either
      // side (`useLeavePage`).
      onChange={(side) => side !== value && navigate(paths[side], tabStep())}
      tabs={[
        { value: "invoice", label: tr("Invoice") },
        { value: "bills", label: tr("Supporting Bills"), count },
      ]}
    />
  );
}
