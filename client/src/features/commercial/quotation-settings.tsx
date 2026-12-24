/**
 * Sales & CRM › Quotations › the settings button (owner, 17/12/2026).
 *
 * The standard terms every new quotation starts with, in English and in
 * French: a quotation takes the one in its own language, and Sales may change
 * it on that quotation. Lines starting with a dash print as bullets, and lines
 * starting with 1. print as numbers.
 *
 * The default margin that lived here (SET-08) is gone: "No default. Let us be
 * able to set the individual lines ourselves" (E2E-08). Only a person who may
 * APPROVE quotations (MOD-27 `approve`, the grant `PUT /quotations/settings`
 * takes) sees the button. The form refuses exactly what the API refuses:
 * `@praxis/shared` quotation.termsSettings.
 */
import * as React from "react";
import { quotation as shared } from "@shared";
import { tr } from "@/lib/i18n";
import { errMsg, useResource } from "@/lib/use-resource";
import { getQuotationSettings, saveQuotationSettings } from "@/lib/quotation-api";
import { Dialog } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Field } from "@/components/ui/modal";
import { ErrorState, LoadingRow } from "@/components/ui/states";
import { useToast } from "@/components/ui/toast";
import { serverWords } from "@/lib/server-words";

export function QuotationSettingsDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const toast = useToast();
  // Fresh on every opening: someone else may have changed it since.
  const res = useResource(() => (open ? getQuotationSettings() : Promise.resolve(null)), [open], { fresh: true });
  const [en, setEn] = React.useState("");
  const [fr, setFr] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!res.data) return;
    setEn(res.data.terms_en || "");
    setFr(res.data.terms_fr || "");
    setError(null);
  }, [res.data]);

  const parsed = shared.termsSettings.safeParse({ terms_en: en.trim() ? en : null, terms_fr: fr.trim() ? fr : null });
  const problem = parsed.success ? null : serverWords(parsed.error.issues[0]?.message) || tr("These terms are too long.");

  async function save() {
    if (!parsed.success) return;
    setBusy(true);
    setError(null);
    try {
      await saveQuotationSettings({ terms_en: parsed.data.terms_en ?? null, terms_fr: parsed.data.terms_fr ?? null });
      toast.success(tr("Quotation settings saved"));
      res.reload();
      onClose();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      size="lg"
      title={tr("Quotation Settings")}
      description={tr("The standard terms every new quotation starts with.")}
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={busy}>
            {tr("Cancel")}
          </Button>
          <Button onClick={() => void save()} loading={busy} disabled={!res.data || !parsed.success}>
            {tr("Save")}
          </Button>
        </>
      }
    >
      {res.error ? (
        <ErrorState message={res.error} />
      ) : !res.data ? (
        <LoadingRow label={tr("Loading…")} />
      ) : (
        <div className="space-y-4">
          <Field
            label={tr("Standard Terms in English")}
            about={tr("A quotation in English starts with these. Start a line with a dash for a bullet, or with 1. for a numbered list.")}
          >
            <Textarea rows={8} value={en} onChange={(e) => setEn(e.target.value)} />
          </Field>
          <Field
            label={tr("Standard Terms in French")}
            about={tr("A quotation in French starts with these. Start a line with a dash for a bullet, or with 1. for a numbered list.")}
          >
            <Textarea rows={8} value={fr} onChange={(e) => setFr(e.target.value)} />
          </Field>
          {problem ? <ErrorState message={problem} /> : null}
          {error ? <ErrorState message={error} /> : null}
        </div>
      )}
    </Dialog>
  );
}
