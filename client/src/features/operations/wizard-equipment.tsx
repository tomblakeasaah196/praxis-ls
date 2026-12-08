/**
 * Step 3 of New Operations File: the equipment block.
 *
 * It used to be a button and nothing else, so after Save in the containers
 * dialog the step looked exactly as it had before, and the operator could not
 * tell whether the boxes were on the file (live QA 08/12/2026, OUT-5). It now
 * reads the file's containers back from the server and says what was saved:
 * the count by size first, then each container number and seal.
 *
 * Read back rather than echoed from the dialog, so what it shows is what the
 * file holds, not what was typed.
 */
import * as React from "react";
import { tr } from "@/lib/i18n";
import { Button } from "@/components/ui/button";
import { ErrorState } from "@/components/ui/states";
import { useResource } from "@/lib/use-resource";
import * as api from "@/lib/operations-api";
import { ContainerEditor } from "./container-editor";
import { ContainerUnitRow } from "./shipment-details";

const typeLabel = (l: api.ContainerLine) =>
  l.container_type_en || l.container_type_fr || l.container_type_code || "";

/** "3 containers: 2 × 40' High Cube, 1 × 20' Dry". Lines of the same size are
 *  added up; sizes keep the order they were entered in. Empty when none. */
export function containerHeadline(block: api.ContainerBlock): string {
  const bySize = new Map<string, number>();
  for (const l of Array.isArray(block?.lines) ? block.lines : []) {
    const label = typeLabel(l);
    bySize.set(label, (bySize.get(label) ?? 0) + (Number(l.qty) || 0));
  }
  const total = [...bySize.values()].reduce((a, b) => a + b, 0);
  if (!total) return "";
  const parts = [...bySize].map(([label, n]) => `${n} × ${label}`);
  return `${total} container${total === 1 ? "" : "s"}: ${parts.join(", ")}`;
}

export function WizardEquipment({
  dossierId,
  mode,
}: {
  dossierId: string;
  mode: "GROUPED" | "PER_BOX";
}) {
  const [open, setOpen] = React.useState(false);
  const saved = useResource(
    () => api.getDossierContainers(dossierId),
    [dossierId],
  );
  const block = saved.data;
  const headline = block ? containerHeadline(block) : "";
  const units = (Array.isArray(block?.lines) ? block.lines : []).flatMap(
    (l) => l.units ?? [],
  );

  return (
    <section className="space-y-2">
      <h3 className="text-sm font-medium text-foreground">{tr("Equipment")}</h3>
      {saved.error ? <ErrorState message={saved.error} /> : null}
      {headline ? (
        <div className="space-y-1.5" aria-live="polite">
          <p className="num text-sm font-medium text-foreground">{headline}</p>
          {units.length ? (
            <div className="space-y-1">
              {units.map((u, i) => (
                <ContainerUnitRow key={i} index={i} unit={u} />
              ))}
            </div>
          ) : null}
        </div>
      ) : null}
      <Button
        type="button"
        size="sm"
        variant="outline"
        onClick={() => setOpen(true)}
      >
        {headline ? "Edit Containers" : "Add Containers"}
      </Button>
      {open && (
        <ContainerEditor
          dossierId={dossierId}
          mode={mode}
          onClose={() => setOpen(false)}
          onSaved={() => saved.reload()}
        />
      )}
    </section>
  );
}
