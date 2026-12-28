/**
 * Billing › Proformas & Deposits: the deposits clients are asked for and pay
 * before their invoice, and the pro formas that ask for them (BIL-01). The
 * views, their modules and the URL are in deposit-views.ts.
 */
import { DepositInvoiceList } from "./deposit-invoice-list";
import { useDepositView } from "./deposit-views";
import { ProFormaList } from "./pro-forma-list";

export function ProformasPage() {
  const [view] = useDepositView();
  return view === "pro-formas" ? <ProFormaList /> : <DepositInvoiceList />;
}
