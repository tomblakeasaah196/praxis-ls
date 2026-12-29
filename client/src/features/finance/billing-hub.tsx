/**
 * Transact › Billing: what clients are asked to pay (Transact restructure
 * §3.1, TRX-21). Invoices with its By File and Ageing views, Proformas & Deposits, Credit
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
import { InvoicesByFile } from "./invoices-by-file";

/** Invoices: the full list, what each file was billed and paid, or the Ageing of what is still owed (MOD-52). */
function InvoicesTab() {
  const [view] = useInvoiceView();
  if (view === "ageing") return <ReceivablesPage />;
  return view === "by-file" ? <InvoicesByFile /> : <InvoicesPage />;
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
