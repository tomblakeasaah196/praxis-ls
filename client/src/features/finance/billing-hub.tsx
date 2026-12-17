/**
 * Transact › Billing: what clients are asked to pay (Transact restructure
 * §3.1, TRX-21). Invoices with its Ageing view, Proformas & Deposits, Credit
 * Notes. Each page draws its own header and the tab bar under it.
 */
import { TabbedHub } from "@/components/tabbed-hub";
import { tr } from "@/lib/i18n";
import { hubTabs } from "@/app/layout/areas";
import { InvoicesPage } from "./invoices";
import { ReceivablesPage } from "./receivables";
import { ProformasPage } from "./proformas";
import { CreditNotesPage } from "./credit-notes";
import { useInvoiceView } from "./invoice-views";

/** Invoices: the full list, or the Ageing of what is still owed (MOD-52). */
function InvoicesTab() {
  const [view] = useInvoiceView();
  return view === "ageing" ? <ReceivablesPage /> : <InvoicesPage />;
}

export function BillingHub() {
  return (
    <TabbedHub
      eyebrow={tr("Billing")}
      basePath="/billing"
      tabs={hubTabs("/billing", {
        invoices: InvoicesTab,
        proformas: ProformasPage,
        "credit-notes": CreditNotesPage,
      })}
    />
  );
}
