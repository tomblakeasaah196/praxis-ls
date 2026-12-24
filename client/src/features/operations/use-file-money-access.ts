import { useCanOpenRoute } from "@/lib/route-access";

/**
 * The other modules whose figures a file rolls up. A reader without one sees
 * none of its figures, rows or tiles (owner decision 08/12/2026).
 */
export function useFileMoneyAccess() {
  const canOpen = useCanOpenRoute();
  return {
    costing: canOpen("/costing/costing"),
    tracking: canOpen("/costing/cost-tracking"),
    cash: canOpen("/payments/requests"),
    invoices: canOpen("/billing/invoices"),
    purchases: canOpen("/procurement/purchase-orders"),
  };
}
