/**
 * The two views of Costing › Reconciliation, bound to `?view=`.
 *
 *   sheet      one file: what it cost against its budget, line by line
 *   variance   every settled file: whether what we quote is enough
 *
 * The second one was Commercial › Pricing Variance. It reads settled
 * reconciliations and nothing else, so it lives where those are settled;
 * `/commercial/pricing-variance` redirects here (app.tsx).
 *
 * It is offered only to someone who may see margins (Field Visibility), because
 * every figure in it is one.
 */
import { tr } from "@/lib/i18n";
import { useUrlTab } from "@/lib/use-url-tab";
import { useSeesField } from "@/lib/field-access";

export const RECON_VIEW_PARAM = "view";
export const RECON_VIEW_TABS = ["sheet", "variance"] as const;
export type ReconView = (typeof RECON_VIEW_TABS)[number];

/** The view to render, the setter, and the options to draw (none when one). */
export function useReconView(): [ReconView, (v: ReconView) => void, { value: ReconView; label: string }[]] {
  const [raw, setView] = useUrlTab<ReconView>(RECON_VIEW_TABS, "sheet", RECON_VIEW_PARAM);
  const seesMargin = useSeesField("dossier.margin");
  if (!seesMargin) return ["sheet", setView, []];
  return [
    raw,
    setView,
    [
      { value: "sheet", label: tr("File Sheet") },
      { value: "variance", label: tr("Variance Over Time") },
    ],
  ];
}
