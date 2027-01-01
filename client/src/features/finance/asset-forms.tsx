/**
 * What is typed about an asset (MOD-54): a new one, and what may still be changed
 * on one already bought. Its cost, method and life made its schedule, so they stay.
 */
import * as React from "react";
import { AmountInput } from "@/components/amount-input";
import { DateField } from "@/components/ui/date-field";
import { FormButtons } from "@/components/ui/form-buttons";
import { Input } from "@/components/ui/input";
import { Field, Modal, Select } from "@/components/ui/modal";
import { SearchSelect } from "@/components/ui/search-select";
import { ErrorState } from "@/components/ui/states";
import * as fin from "@/lib/finance-api";
import { todayISO } from "@/lib/format";
import { tr } from "@/lib/i18n";
import { useBaseCurrency } from "@/lib/use-base-currency";
import { errMsg } from "@/lib/use-resource";
import { AccountSelect } from "./financing/loan-parts";

/** Its own account, and the one its wear adds up on: a payment for it needs the first. */
type Accounts = { coa_asset_code: string; coa_depr_code: string };
function AccountFields({ value, onChange }: { value: Accounts; onChange: (patch: Partial<Accounts>) => void }) {
  return (
    <>
      <Field label={tr("Asset Account")} about={tr("The account of class 2 the asset is kept on. A payment for it needs one.")}>
        <AccountSelect only="2" value={value.coa_asset_code} onSelect={(coa_asset_code) => onChange({ coa_asset_code })} />
      </Field>
      <Field label={tr("Depreciation Account")} about={tr("Where its depreciation adds up. Left empty, 2845 is used.")}>
        <AccountSelect starts={["28"]} value={value.coa_depr_code} onSelect={(coa_depr_code) => onChange({ coa_depr_code })} />
      </Field>
    </>
  );
}
/** An account nobody chose is not sent. */
const chosen = (a: Accounts) => ({ coa_asset_code: a.coa_asset_code || undefined, coa_depr_code: a.coa_depr_code || undefined });

export function AssetCreateForm({ onClose, onSaved }: { onClose: () => void; onSaved: (asset: fin.Asset) => void }) {
  const ccy = useBaseCurrency();
  const [company, setCompany] = React.useState<{ id: string; name: string } | null>(null);
  const [f, setF] = React.useState({ label: "", tag: "", cost: "", residual: "", method: "LINEAR" as "LINEAR" | "DECLINING", life: "", acquired: todayISO(), coa_asset_code: "", coa_depr_code: "" });
  const set = (patch: Partial<typeof f>) => setF((s) => ({ ...s, ...patch }));
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const ready = Boolean(company && f.label.trim() && Number(f.cost) > 0 && Number(f.life) > 0 && f.acquired);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!company || !ready) return;
    setBusy(true);
    setError(null);
    try {
      const saved = await fin.createAsset({
        entity_id: company.id,
        label: f.label.trim(),
        tag: f.tag.trim() || undefined,
        acquisition_cost: Number(f.cost),
        residual_value: f.residual === "" ? undefined : Number(f.residual),
        method: f.method,
        useful_life_months: Number(f.life),
        acquired_on: f.acquired,
        ...chosen(f),
      });
      onClose();
      onSaved(saved);
    } catch (err) {
      setError(errMsg(err));
      setBusy(false);
    }
  }

  return (
    <Modal open onClose={onClose} size="lg" title={tr("New Asset")} description={tr("Its depreciation, month by month, is worked out from what you type here.")}>
      <form className="space-y-4" onSubmit={submit}>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={tr("Company")} required>
            <SearchSelect
              path="/entities"
              value={company?.name ?? null}
              placeholder={tr("Search entities…")}
              getLabel={(r) => [r.code, r.legal_name].filter(Boolean).join(" · ") || String(r.entity_id)}
              getKey={(r) => String(r.entity_id)}
              onSelect={(r) => setCompany({ id: String(r.entity_id), name: String(r.legal_name ?? r.code ?? r.entity_id) })}
            />
          </Field>
          <Field label={tr("Tag")} about={tr("The number on its inventory label, or its plate.")}>
            <Input value={f.tag} onChange={(e) => set({ tag: e.target.value })} placeholder="VEH-001" />
          </Field>
          <Field label={tr("Asset")} required className="sm:col-span-2">
            <Input value={f.label} onChange={(e) => set({ label: e.target.value })} placeholder={tr("What it is, e.g. Pick-up truck")} />
          </Field>
          <Field label={`${tr("Acquisition Cost")} (${ccy})`} required>
            <AmountInput value={f.cost} onChange={(cost) => set({ cost })} />
          </Field>
          <Field label={`${tr("Residual Value")} (${ccy})`} about={tr("What it will still be worth at the end of its life. Empty is nothing.")}>
            <AmountInput value={f.residual} onChange={(residual) => set({ residual })} />
          </Field>
          <Field label={tr("Depreciation Method")} required>
            <Select value={f.method} onChange={(e) => set({ method: e.target.value as "LINEAR" | "DECLINING" })}>
              <option value="LINEAR">{tr("Straight Line")}</option>
              <option value="DECLINING">{tr("Declining Balance")}</option>
            </Select>
          </Field>
          <Field label={tr("Useful Life (Months)")} required>
            <Input type="number" min="1" step="1" value={f.life} onChange={(e) => set({ life: e.target.value })} placeholder="60" />
          </Field>
          <Field label={tr("Acquired On")} required>
            <DateField value={f.acquired} onChange={(acquired) => set({ acquired })} />
          </Field>
          <span className="hidden sm:block" />
          <AccountFields value={f} onChange={set} />
        </div>
        {error ? <ErrorState message={error} /> : null}
        <FormButtons onCancel={onClose} saveLabel={tr("Save")} busy={busy} disabled={!ready} />
      </form>
    </Modal>
  );
}

export function AssetEditForm({ asset, onClose, onSaved }: { asset: fin.Asset; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = React.useState({ label: asset.label, tag: asset.tag ?? "", coa_asset_code: asset.coa_asset_code ?? "", coa_depr_code: asset.coa_depr_code ?? "" });
  const set = (patch: Partial<typeof f>) => setF((s) => ({ ...s, ...patch }));
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!f.label.trim()) return;
    setBusy(true);
    setError(null);
    try {
      await fin.updateAsset(asset.asset_id, { label: f.label.trim(), tag: f.tag.trim(), ...chosen(f) });
      onClose();
      onSaved();
    } catch (err) {
      setError(errMsg(err));
      setBusy(false);
    }
  }

  return (
    <Modal open onClose={onClose} title={tr("Edit Asset")} description={tr("Its cost, method and life made its schedule, so they no longer change.")}>
      <form className="space-y-4" onSubmit={submit}>
        <Field label={tr("Asset")} required>
          <Input value={f.label} onChange={(e) => set({ label: e.target.value })} />
        </Field>
        <Field label={tr("Tag")} about={tr("The number on its inventory label, or its plate.")}>
          <Input value={f.tag} onChange={(e) => set({ tag: e.target.value })} />
        </Field>
        <AccountFields value={f} onChange={set} />
        {error ? <ErrorState message={error} /> : null}
        <FormButtons onCancel={onClose} saveLabel={tr("Save")} busy={busy} disabled={!f.label.trim()} />
      </form>
    </Modal>
  );
}
