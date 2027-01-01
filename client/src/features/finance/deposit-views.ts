/**
 * The views INSIDE Billing › Proformas & Deposits, bound to `?view=` (BIL-01,
 * owner 28/12/2026).
 *
 *   Deposit Invoices   every deposit asked and received, whoever asked for it
 *   Pro Formas         every quotation a client accepted, and what it asks for
 *
 * Finance and Sales both ask for deposits, so the first opens with either
 * module, as its API does (deposit_invoice.routes.js). A pro forma is the
 * quotation's own paper, so the second is MOD-27's alone. A view nobody may
 * open is never the one shown; the first one they may open is.
 */
import { tr } from "@/lib/i18n";
import { useCan, useCanUseModule } from "@/lib/route-access";
import { LIST_PARAMS } from "@/lib/use-list-filters";
import { useUrlTab } from "@/lib/use-url-tab";

/** The query parameter, named once. The hub's own tabs are the path. */
const DEPOSIT_VIEW_PARAM = "view";

export const DEPOSIT_VIEW_TABS = ["deposits", "pro-formas"] as const;
export type DepositView = (typeof DEPOSIT_VIEW_TABS)[number];
/** Each view is its own list. */
const LEAVES = [...LIST_PARAMS, "status"];

/** The view to render, the setter, and the options to draw (none when one). */
export function useDepositView(): [DepositView, (v: DepositView) => void, { value: DepositView; label: string }[]] {
  const [raw, setView] = useUrlTab<DepositView>(DEPOSIT_VIEW_TABS, "deposits", DEPOSIT_VIEW_PARAM, LEAVES);
  const finance = useCanUseModule("MOD-50");
  const sales = useCanUseModule("MOD-27");
  const open = [
    { value: "deposits" as const, label: tr("Deposit Invoices"), allowed: finance || sales },
    { value: "pro-formas" as const, label: tr("Pro Formas"), allowed: sales },
  ].filter((o) => o.allowed);
  const view = open.some((o) => o.value === raw) ? raw : (open[0]?.value ?? raw);
  const shown = open.length > 1 ? open.map(({ value, label }) => ({ value, label })) : [];
  return [view, setView, shown];
}

/** Who may ask for a deposit and cancel one: either module, on the right it already has. Recording the money is Finance's alone. */
export function useDepositRights() {
  const can = useCan("MOD-50");
  return {
    ask: can("create") || can("create", "MOD-27"),
    cancel: can("edit") || can("edit", "MOD-27"),
  };
}
