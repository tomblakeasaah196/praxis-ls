/**
 * What a register is narrowed by: the words typed in its search, sent once the
 * typing stops, and the total that is pressed above it (`<StatusTotals>`).
 *
 * @example
 * const by = useNarrowed();
 * const orders = useRegister<Order>("/orders", { q: by.q, status: by.status }, { opensBy: "-created_at" });
 * <StatusTotals of={orders} value={by.status} onChange={by.setStatus} totals={…} />
 * <RegisterSearch by={by} label={tr("Search orders")} />
 * <DataList {...orders.table} empty={{ title: by.on ? tr("No order matches that") : tr("No orders") }} />
 */
import * as React from "react";
import { useDebounced } from "@/lib/use-debounced";

export function useNarrowed() {
  const [term, setTerm] = React.useState("");
  const [status, setStatus] = React.useState("");
  const q = useDebounced(term.trim(), 300);
  return { term, setTerm, q, status, setStatus, on: Boolean(q || status) };
}
