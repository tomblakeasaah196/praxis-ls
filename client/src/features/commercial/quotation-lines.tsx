/**
 * Import From Costing, on the quotation's worksheet (lean revamp §3.4; owner
 * 17/12/2026). The lines themselves are edited in quotation-worksheet.tsx.
 */
import * as React from "react";
import { tr, trc, tv } from "@/lib/i18n";
import { costingName } from "@/lib/record-label";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field } from "@/components/ui/modal";
import { SearchSelect } from "@/components/ui/search-select";
import { ErrorState, LoadingRow } from "@/components/ui/states";
import { LeftOut } from "@/components/left-out";
import { money } from "@/lib/format";
import { errMsg } from "@/lib/use-resource";
import { quotationFromCostingPreview, type FromCostingPreview } from "@/lib/quotation-api";

/** A costing with no number yet, by who it is for. */
const named = (r: Record<string, unknown>) =>
  costingName(r.doc_number as string | null, (r.client_name ?? r.request_ref ?? r.dossier_ref) as string | null);

/**
 * Import From Costing (§3.4): a validated or approved costing's lines replace
 * the worksheet's, each at its cost (no default margin, E2E-08), exactly as
 * the costing sheet's Create Quotation does. Sales then types the prices.
 */
export function ImportCostingDialog({
  open,
  onClose,
  prices,
  onImport,
}: {
  open: boolean;
  onClose: () => void;
  /** The families whose typed price stays with these lines, and those it leaves, by name. */
  prices: (p: FromCostingPreview) => { kept: string[]; cleared: string[] };
  onImport: (p: FromCostingPreview) => void;
}) {
  const [costingId, setCostingId] = React.useState<string | null>(null);
  const [label, setLabel] = React.useState<string | null>(null);
  const [preview, setPreview] = React.useState<FromCostingPreview | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!open) return;
    setCostingId(null);
    setLabel(null);
    setPreview(null);
    setError(null);
  }, [open]);

  React.useEffect(() => {
    if (!costingId) return;
    let live = true;
    setBusy(true);
    setPreview(null);
    setError(null);
    quotationFromCostingPreview(costingId)
      .then((p) => live && setPreview(p))
      .catch((e) => live && setError(errMsg(e)))
      .finally(() => live && setBusy(false));
    return () => {
      live = false;
    };
  }, [costingId]);

  const ccy = preview?.costing.currency || "XAF";
  const typed = preview ? prices(preview) : null;
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={tr("Import From Costing")}
      description={tr("The costing's lines replace the ones on this worksheet, each at its cost. Then type your prices.")}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {tr("Cancel")}
          </Button>
          <Button disabled={!preview} onClick={() => preview && onImport(preview)}>
            {tr("Replace Lines")}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <Field label={trc("Costing", "sheet")}>
          <SearchSelect
            path="/costings"
            value={label}
            placeholder={tr("Search costings")}
            getLabel={(r) => (r.doc_number ? [r.doc_number, r.client_name ?? r.dossier_ref].filter(Boolean).join(" · ") : named(r))}
            getKey={(r) => String(r.costing_id)}
            onSelect={(r) => {
              setCostingId(String(r.costing_id));
              setLabel(named(r));
            }}
          />
        </Field>
        {busy ? <LoadingRow label={tr("Pricing the costing…")} /> : null}
        {error ? <ErrorState message={error} /> : null}
        {preview ? (
          <div className="rounded-lg border p-3 text-sm">
            <p>
              {preview.lines.length === 1
                ? tr("1 line, at its cost.")
                : tv("{{count}} lines, each at its cost.", { count: preview.lines.length })}
            </p>
            <p className="num font-semibold">
              {tr("Cost (HT)")}: {money(preview.totals.total_ht, ccy)}
            </p>
            {typed && typed.kept.length > 0 ? <p>{tv("The family price you typed stays: {{names}}.", { names: typed.kept.join(", ") })}</p> : null}
            {typed && typed.cleared.length > 0 ? <p>{tv("The family price you typed is cleared: {{names}}.", { names: typed.cleared.join(", ") })}</p> : null}
          </div>
        ) : null}
        {preview ? <LeftOut own={preview.own_costs} currency={ccy} /> : null}
      </div>
    </Dialog>
  );
}
