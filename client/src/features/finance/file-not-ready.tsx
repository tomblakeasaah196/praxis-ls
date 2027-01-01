/**
 * The file of an invoice that cannot be made yet, said where it is refused,
 * with the way to what has to be done first.
 *
 * It always linked to the file's reconciliation. When the file has no approved
 * costing, nothing can be done there: it is the costing that is missing, so
 * that is what it names and opens (INV-52). Somebody who may not make one reads
 * what is missing, and is offered no button.
 */
import { AccessLink } from "@/components/ui/access-link";
import { Callout } from "@/components/ui/callout";
import { tr } from "@/lib/i18n";
import { serverWords } from "@/lib/server-words";
import { useCan } from "@/lib/route-access";
import type { FileHeldUp } from "./file-not-ready-data";

/** Where what is missing is done. */
function wayOut({ cause, costing_id: costing, dossier_id: file }: FileHeldUp): { to: string; label: string } {
  if (cause === "NO_COSTING") return { to: `/costing/costing?dossier_id=${file}`, label: tr("Make Its Costing") };
  if (cause === "COSTING_NOT_APPROVED" && costing) return { to: `/costing/costing/${costing}`, label: tr("Open Its Costing") };
  return { to: `/costing/reconciliation?dossier=${file}`, label: tr("Open Its Reconciliation") };
}

export function FileNotReady({ file }: { file: FileHeldUp | null }) {
  const can = useCan("MOD-46");
  if (!file) return null;
  const { to, label } = wayOut(file);
  return (
    <Callout
      tone="warn"
      title={tr("This file cannot be invoiced yet")}
      action={
        file.cause === "NO_COSTING" && !can("create") ? undefined : (
          <AccessLink to={to} className="btn-surface inline-flex h-8 items-center rounded-lg px-3 text-[13px] no-underline">
            {label}
          </AccessLink>
        )
      }
    >
      {serverWords(file.why_not)}
    </Callout>
  );
}
