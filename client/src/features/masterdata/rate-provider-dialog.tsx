/**
 * A carrier or an authority, added or edited (Operating Standards, MOD-84).
 *
 * Its rates are filed against it in Expense Rates, so the kind and the code stay:
 * a shipping line that became a port would take its rates to another table.
 */
import * as React from "react";
import { CountrySelect } from "@/components/country-select";
import { Dialog } from "@/components/ui/dialog";
import { FormButtons } from "@/components/ui/form-buttons";
import { Input } from "@/components/ui/input";
import { Field, Select } from "@/components/ui/modal";
import { ErrorState } from "@/components/ui/states";
import { useToast } from "@/components/ui/toast";
import { codeFromName } from "@/lib/code-from-name";
import { focusFirstInvalid } from "@/lib/focus-first-invalid";
import { tr, tv } from "@/lib/i18n";
import { createRateProvider, updateRateProvider, type RateProvider, type RateProviderKind } from "@/lib/masterdata-api";
import { errMsg } from "@/lib/use-resource";
import { PROVIDER_KINDS } from "./operating-standards-lists";

export function RateProviderDialog({
  row,
  kind: startKind,
  onClose,
  onSaved,
}: {
  /** The one being edited; none to add one. */
  row?: RateProvider | null;
  /** The kind the list is showing. */
  kind?: RateProviderKind;
  onClose: () => void;
  onSaved: () => void;
}) {
  const toast = useToast();
  const formRef = React.useRef<HTMLFormElement>(null);
  const [f, setF] = React.useState({
    kind: row?.kind ?? startKind ?? "SHIPPING_LINE",
    name: row?.name ?? "",
    code: row?.code ?? "",
    trade: row?.carrier_code ?? "",
    country: row?.country_code ?? "",
  });
  const [tried, setTried] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const code = row ? row.code : codeFromName(f.code) || codeFromName(f.name);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!f.name.trim() || !code) {
      setTried(true);
      focusFirstInvalid(formRef.current);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const facts = { name: f.name.trim(), carrier_code: f.trade.trim() || null, country_code: f.country || null };
      if (row) await updateRateProvider(row.rate_provider_id, facts);
      else await createRateProvider({ kind: f.kind, code, ...facts });
      toast.success(tv(row ? "{{name}} saved" : "{{name}} added", { name: facts.name }));
      onSaved();
      onClose();
    } catch (err) {
      setError(errMsg(err));
      setBusy(false);
    }
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={row ? tr("Edit Carrier or Authority") : tr("New Carrier or Authority")}
      description={row ? undefined : tr("Every file and every rate can name it as soon as it is saved.")}
    >
      <form ref={formRef} onSubmit={submit} noValidate className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={tr("Name")} required className="sm:col-span-2" error={tried && !f.name.trim() ? tr("Type a name.") : undefined}>
            <Input autoComplete="off" maxLength={120} value={f.name} onChange={(e) => setF((s) => ({ ...s, name: e.target.value }))} />
          </Field>
          <Field label={tr("Kind")} about={row ? tr("Its rates are kept under this kind, so it stays.") : undefined}>
            <Select value={f.kind} disabled={!!row} onChange={(e) => setF((s) => ({ ...s, kind: e.target.value as RateProviderKind }))}>
              {PROVIDER_KINDS.map((k) => (
                <option key={k.value} value={k.value}>
                  {tr(k.label)}
                </option>
              ))}
            </Select>
          </Field>
          <Field
            label={tr("Code")}
            about={row ? tr("Files, rates and documents hold this code, so it stays.") : tr("A short code. Leave it blank and it is made from the name. It cannot be changed later.")}
          >
            <Input className="num" autoComplete="off" maxLength={64} disabled={!!row} value={f.code} onChange={(e) => setF((s) => ({ ...s, code: e.target.value.toUpperCase() }))} />
          </Field>
          <Field label={tr("Carrier Code")} about={tr("The code the trade knows it by: SCAC at sea, IATA in the air.")}>
            <Input className="num" autoComplete="off" maxLength={20} value={f.trade} onChange={(e) => setF((s) => ({ ...s, trade: e.target.value }))} />
          </Field>
          <Field label={tr("Country")}>
            <CountrySelect value={f.country} onChange={(c) => setF((s) => ({ ...s, country: c }))} label={tr("Country")} />
          </Field>
        </div>
        {error && <ErrorState message={error} />}
        <FormButtons busy={busy} onCancel={onClose} saveLabel={row ? tr("Save Changes") : tr("Add to the List")} />
      </form>
    </Dialog>
  );
}
