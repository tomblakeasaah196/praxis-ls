/**
 * The Import entry in the Clients and Suppliers list headers (D7), now a line in
 * the header's `⋮` menu rather than a button of its own (14 Dec 2026: four
 * controls in one row overflowed a phone). Its own file so the two list screens
 * carry one line each.
 *
 * Returns nothing for a role that does not hold BOTH `create` and `edit` on the
 * register, the grants the import's preview and commit routes are guarded with,
 * or that cannot open the import screen. `PageActionsMenu` then draws no line
 * for it, and no `⋮` at all when it was the only one.
 */
import { useNavigate } from "react-router-dom";
import type { PageMenuItem } from "@/components/page-actions-menu";
import { useCan, useCanOpenRoute } from "@/lib/route-access";
import { trc } from "@/lib/i18n";

export function useImportPartiesItem(kind: "client" | "supplier"): PageMenuItem | null {
  const navigate = useNavigate();
  const can = useCan(kind === "client" ? "MOD-03" : "MOD-04");
  const canOpen = useCanOpenRoute();
  const to = kind === "client" ? "/master/clients/import" : "/master/suppliers/import";
  if (!(can("create") && can("edit") && canOpen(to))) return null;
  return { key: "import", label: trc("Import", "action"), onSelect: () => navigate(to) };
}
