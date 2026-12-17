/**
 * Transact › Payments: money leaving the company (Transact restructure §3.1,
 * TRX-22, TRX-23). Payment Requests and Cash Advances were Costing's Cash
 * Requests and Régie, Payables was Procurement's Supplier Invoices; only their
 * names and addresses moved, the modules and APIs are the same. Office
 * Expenses keeps its name until it becomes the Outflows report (PR 3).
 */
import { TabbedHub } from "@/components/tabbed-hub";
import { tr } from "@/lib/i18n";
import { hubTabs } from "@/app/layout/areas";
import { CashRequestsPage, RegiePage } from "@/features/costing/pages";
import { SupplierInvoicesPage } from "@/features/procurement/supplier-invoices";
import { OfficeExpensesPage } from "./office-expenses";

export function PaymentsHub() {
  return (
    <TabbedHub
      eyebrow={tr("Payments")}
      basePath="/payments"
      tabs={hubTabs("/payments", {
        requests: CashRequestsPage,
        advances: RegiePage,
        payables: SupplierInvoicesPage,
        "office-expenses": OfficeExpensesPage,
      })}
    />
  );
}
