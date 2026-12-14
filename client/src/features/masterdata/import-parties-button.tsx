/**
 * The Import button in the Clients and Suppliers list headers (D7). Its own
 * file so the two list screens carry one line each: drawn only for a role
 * that holds BOTH `create` and `edit` on the register, the grants the import's
 * preview and commit routes are guarded with.
 */
import { useNavigate } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { useCan } from "@/lib/route-access";
import { tr } from "@/lib/i18n";

export function ImportPartiesButton({ kind }: { kind: "client" | "supplier" }) {
  const navigate = useNavigate();
  const can = useCan(kind === "client" ? "MOD-03" : "MOD-04");
  if (!(can("create") && can("edit"))) return null;
  return (
    <Button variant="outline" size="sm" onClick={() => navigate(`/master/${kind === "client" ? "clients" : "suppliers"}/import`)}>
      {tr("Import")}
    </Button>
  );
}
