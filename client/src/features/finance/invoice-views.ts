/**
 * The views INSIDE Billing › Invoices, bound to `?view=` (Transact restructure
 * §3.1, TRX-21).
 *
 *   Invoices   All Invoices · By File · Ageing
 *
 * Receivables was a tab of Finance of its own. It is what clients still owe on
 * the invoices, so it became the Ageing view of Invoices; `/finance/receivables`
 * redirects to `/billing/invoices?view=ageing` (app.tsx).
 *
 * A view is offered only to someone who holds its module, as the HR views are
 * (features/hr/section-views.ts): All Invoices and By File are MOD-51,
 * Ageing MOD-52. A view
 * nobody may open is never the one shown; the first one they may open is.
 */
import { tr } from "@/lib/i18n";
import { LIST_PARAMS } from "@/lib/use-list-filters";
import { useUrlTab } from "@/lib/use-url-tab";
import { useCanUseModule } from "@/lib/route-access";

/** The query parameter, named once. The hub's own tabs are the path. */
export const INVOICE_VIEW_PARAM = "view";

export const INVOICE_VIEW_TABS = ["all", "by-file", "ageing"] as const;
export type InvoiceView = (typeof INVOICE_VIEW_TABS)[number];
/** Each view is its own list: invoices are narrowed by `state`, receipts by `status`. */
const LEAVES = [...LIST_PARAMS, "state", "status"];

/** The view to render, the setter, and the options to draw (none when one). */
export function useInvoiceView(): [InvoiceView, (v: InvoiceView) => void, { value: InvoiceView; label: string }[]] {
  const [raw, setView] = useUrlTab<InvoiceView>(INVOICE_VIEW_TABS, "all", INVOICE_VIEW_PARAM, LEAVES);
  const all = useCanUseModule("MOD-51");
  const ageing = useCanUseModule("MOD-52");
  const open = [
    { value: "all" as const, label: tr("All Invoices"), allowed: all },
    { value: "by-file" as const, label: tr("By File"), allowed: all },
    { value: "ageing" as const, label: tr("Ageing"), allowed: ageing },
  ].filter((o) => o.allowed);
  const view = open.some((o) => o.value === raw) ? raw : (open[0]?.value ?? raw);
  const shown = open.length > 1 ? open.map(({ value, label }) => ({ value, label })) : [];
  return [view, setView, shown];
}
