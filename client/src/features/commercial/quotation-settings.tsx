/**
 * Sales & CRM › Quotations › the settings button (SET-08, owner decisions of
 * 10/12/2026: "lean and simple").
 *
 * One setting: the default margin "Create quotation from a costing" applies to
 * our services. ON prices them at the percentage, margin on the price (a
 * service costing 80 at 20 % is quoted 100); débours stay at cost and our own
 * costs are never billed. OFF applies no margin, and the percentage is kept for
 * when it is switched back on.
 *
 * It lived in Settings › Commercial until 10/12/2026. Only a person who may
 * APPROVE quotations (MOD-27 `approve`, the grant `PUT /quotations/settings`
 * takes) sees the button. The form refuses exactly what the API refuses:
 * `@praxis/shared` quotation.commercialSettings.
 */
import * as React from "react";
import { quotation as shared } from "@shared";
import { tr, tv } from "@/lib/i18n";
import { errMsg, useResource } from "@/lib/use-resource";
import { getQuotationSettings, saveQuotationSettings } from "@/lib/quotation-api";
import { Dialog } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/ui/modal";
import { Callout } from "@/components/ui/callout";
import { ErrorState, LoadingRow } from "@/components/ui/states";
import { useToast } from "@/components/ui/toast";
import { Toggle } from "@/components/settings/controls";

export function QuotationSettingsDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const toast = useToast();
  // Fresh on every opening: someone else may have changed it since.
  const res = useResource(() => (open ? getQuotationSettings() : Promise.resolve(null)), [open], { fresh: true });
  const [enabled, setEnabled] = React.useState(false);
  const [text, setText] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!res.data) return;
    setEnabled(res.data.enabled);
    setText(String(res.data.target_margin_percent));
    setError(null);
  }, [res.data]);

  const typed = text.trim() === "" ? NaN : Number(text.replace(",", "."));
  // OFF keeps the percentage last saved when what is typed would not parse: the
  // field is hidden, and a hidden field must not be what refuses the save.
  const percent = !enabled && !Number.isFinite(typed) ? (res.data?.target_margin_percent ?? 0) : typed;
  const parsed = shared.commercialSettings.safeParse({ enabled, target_margin_percent: percent });
  const problem = parsed.success ? null : parsed.error.issues[0]?.message || tr("Enter the margin as a number.");
  const example = parsed.success && enabled ? Math.round((80 / (1 - parsed.data.target_margin_percent / 100)) * 100) / 100 : null;

  async function save() {
    if (!parsed.success) return;
    setBusy(true);
    setError(null);
    try {
      await saveQuotationSettings(parsed.data);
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
      title={tr("Quotation Settings")}
      description={tr("How a quotation created from a costing is priced.")}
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
          <Toggle label={tr("Apply a Default Margin")} checked={enabled} onChange={setEnabled} />
          {enabled ? (
            <>
              <Field
                label={tr("Margin on the Price (%)")}
                error={problem || undefined}
                about={tr(
                  "Applied to our services when a quotation is created from a costing. Débours are billed at cost and our own costs are never billed. A quotation always shows the margin it was priced at.",
                )}
              >
                <Input
                  inputMode="decimal"
                  className="num w-32 text-right"
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  aria-invalid={problem ? true : undefined}
                />
              </Field>
              {example !== null ? (
                <Callout tone="info" title={tr("For example:")}>
                  {tv("a service that costs 80 is quoted {{price}}.", { price: example })}
                </Callout>
              ) : null}
            </>
          ) : (
            <Callout tone="info">{tr("No margin is applied: services are quoted at what they cost us.")}</Callout>
          )}
          {error ? <ErrorState message={error} /> : null}
        </div>
      )}
    </Dialog>
  );
}
