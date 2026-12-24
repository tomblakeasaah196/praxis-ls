/**
 * Entering a supplier's bill: who billed, on which operations file, for what,
 * and what is really paid them once the tax kept back is taken off.
 */
import * as React from "react";
import { tr, tv } from "@/lib/i18n";
import { readerName } from "@/lib/dict-label";
import { Button } from "@/components/ui/button";
import { DateField } from "@/components/ui/date-field";
import { FormButtons } from "@/components/ui/form-buttons";
import { Input } from "@/components/ui/input";
import { Modal, Field, Select } from "@/components/ui/modal";
import { SearchSelect } from "@/components/ui/search-select";
import { ErrorState } from "@/components/ui/states";
import { OperationsFilePicker } from "@/components/operations/file-picker";
import { useList, errMsg } from "@/lib/use-resource";
import { amount as figure } from "@/lib/format";
import type { Entity, Supplier } from "@/lib/masterdata-api";
import * as api from "@/lib/procurement-api";

type BillLine = {
  label: string;
  amount: string;
  account: string;
  accountName: string;
  /** The account is followed file by file: the ledger refuses it without one. */
  needsFile: boolean;
};
const blankLine = (): BillLine => ({ label: "", amount: "", account: "", accountName: "", needsFile: false });
const started = (l: BillLine) => !!(l.label.trim() || Number(l.amount) || l.account);
const complete = (l: BillLine) => Number(l.amount) > 0 && !!l.account;

const accountName = (r: Record<string, unknown>) =>
  `${r.code}: ${readerName(r.label_en as string, r.label_fr as string)}`;

/** Costs first: a deposit, an asset or money advanced for a client is one click away. */
const COST_CLASS = 6;

function AccountCell({ line, onPick }: { line: BillLine; onPick: (patch: Partial<BillLine>) => void }) {
  const [costsOnly, setCostsOnly] = React.useState(true);
  return (
    <Field label={tr("Account")}>
      <SearchSelect
        path={`/chart-of-accounts?purpose=rule${costsOnly ? `&class=${COST_CLASS}` : ""}`}
        value={line.accountName || null}
        label={tr("Account")}
        placeholder={tr("Search account…")}
        getKey={(r) => String(r.code)}
        getLabel={accountName}
        onSelect={(r) =>
          onPick({ account: String(r.code), accountName: accountName(r), needsFile: r.requires_analytic === true })
        }
      />
      <button
        type="button"
        onClick={() => setCostsOnly((v) => !v)}
        className="mt-1 text-xs text-muted-foreground underline"
      >
        {costsOnly
          ? tv("Showing class {{n}} only: browse all", { n: COST_CLASS })
          : tv("Show class {{n}} only", { n: COST_CLASS })}
      </button>
    </Field>
  );
}

export function SupplierInvoiceForm({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const { rows: entities } = useList<Entity>("/entities");
  const { rows: suppliers } = useList<Supplier>("/suppliers?limit=200");
  const usableSuppliers = (suppliers || []).filter(
    (s) => s.registration_status === "ACTIVE" && s.verification_status === "VERIFIED" && s.avl_status === "APPROVED",
  );
  const [f, setF] = React.useState({
    entity_id: "",
    supplier_id: "",
    dossier_id: "",
    supplier_ref: "",
    due_on: "",
    vat: "",
    withheld: "",
  });
  const set = (k: keyof typeof f, v: string) => setF((s) => ({ ...s, [k]: v }));
  // One company: nothing to choose.
  const onlyEntity = entities?.length === 1 ? entities[0].entity_id : "";
  const entityId = f.entity_id || onlyEntity;

  const [lines, setLines] = React.useState<BillLine[]>([blankLine()]);
  const setLine = (i: number, p: Partial<BillLine>) =>
    setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...p } : l)));

  const billed = lines.filter(started);
  const needsFile = billed.some((l) => l.needsFile);
  const beforeVat = billed.reduce((sum, l) => sum + (Number(l.amount) || 0), 0);
  const toPay = beforeVat + (Number(f.vat) || 0) - (Number(f.withheld) || 0);
  const ready =
    !!entityId && !!f.supplier_id && billed.length > 0 && billed.every(complete) && toPay > 0 && (!needsFile || !!f.dossier_id);

  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!ready || busy) return;
    setBusy(true);
    setError(null);
    try {
      await api.createSupplierInvoice({
        entity_id: entityId,
        supplier_id: f.supplier_id,
        dossier_id: f.dossier_id || undefined,
        supplier_ref: f.supplier_ref || undefined,
        due_on: f.due_on || undefined,
        vat_total: Number(f.vat) || undefined,
        wht_total: Number(f.withheld) || undefined,
        lines: billed.map((l) => ({
          label: l.label.trim() || undefined,
          unit_price: Number(l.amount),
          expense_account: l.account,
        })),
      });
      onSaved();
      onClose();
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title={tr("New Supplier Invoice")}
      description={tr("What a supplier has billed you, entered before it is posted and paid.")}
    >
      <form className="space-y-4" onSubmit={submit}>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={tr("Entity")} required>
            <Select value={entityId} onChange={(e) => set("entity_id", e.target.value)}>
              <option value="">{tr("Select entity…")}</option>
              {(entities || []).map((en) => (
                <option key={en.entity_id} value={en.entity_id}>
                  {en.legal_name || en.code}
                </option>
              ))}
            </Select>
          </Field>
          <Field
            label={tr("Supplier")}
            about={tr("Only suppliers who are active, verified and approved are listed.")}
            required
          >
            <Select value={f.supplier_id} onChange={(e) => set("supplier_id", e.target.value)}>
              <option value="">{tr("Select supplier…")}</option>
              {usableSuppliers.map((s) => (
                <option key={s.supplier_id} value={s.supplier_id}>
                  {s.name}
                </option>
              ))}
            </Select>
          </Field>
          <OperationsFilePicker
            about={tr("Transport, handling, port and customs costs are followed file by file, so their bill names its file.")}
            required={needsFile}
            hint={needsFile && !f.dossier_id ? tr("The account chosen is followed file by file: choose the file.") : undefined}
            value={f.dossier_id || null}
            onSelect={(picked, file) => {
              set("dossier_id", picked.dossier_id);
              if (!f.entity_id && file.entity_id) set("entity_id", String(file.entity_id));
            }}
            onClear={() => set("dossier_id", "")}
          />
          <Field label={tr("Supplier's Invoice Number")}>
            <Input value={f.supplier_ref} onChange={(e) => set("supplier_ref", e.target.value)} />
          </Field>
          <Field label={tr("Due On")}>
            <DateField value={f.due_on} onChange={(iso) => set("due_on", iso)} />
          </Field>
        </div>

        <div>
          <div className="mb-2 flex items-center justify-between">
            <span className="text-sm font-medium text-foreground">{tr("Lines")}</span>
            <Button type="button" size="sm" variant="outline" onClick={() => setLines((l) => [...l, blankLine()])}>
              {tr("Add Line")}
            </Button>
          </div>
          <div className="space-y-3">
            {lines.map((l, i) => (
              <div
                key={i}
                className="grid grid-cols-[1fr_auto] items-start gap-2 border-t border-border pt-3 sm:grid-cols-[1fr_1.3fr_8.5rem_auto] sm:border-0 sm:pt-0"
              >
                <Field label={tr("What Is Billed")} className="col-span-2 sm:col-span-1">
                  <Input value={l.label} onChange={(e) => setLine(i, { label: e.target.value })} />
                </Field>
                <div className="col-span-2 min-w-0 sm:col-span-1">
                  <AccountCell line={l} onPick={(p) => setLine(i, p)} />
                </div>
                <Field label={tr("Before VAT")}>
                  <Input
                    type="number"
                    min="0"
                    step="0.01"
                    className="num text-right"
                    value={l.amount}
                    onChange={(e) => setLine(i, { amount: e.target.value })}
                  />
                </Field>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="mt-7"
                  aria-label={tr("Remove Line")}
                  disabled={lines.length === 1}
                  onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))}
                >
                  ✕
                </Button>
              </div>
            ))}
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={tr("VAT")} about={tr("The VAT printed on the supplier's invoice.")}>
            <Input
              type="number"
              min="0"
              step="0.01"
              className="num text-right"
              value={f.vat}
              onChange={(e) => set("vat", e.target.value)}
            />
          </Field>
          <Field
            label={tr("Tax Withheld")}
            about={tr("What you keep back from the supplier and pay to the tax office for them.")}
          >
            <Input
              type="number"
              min="0"
              step="0.01"
              className="num text-right"
              value={f.withheld}
              onChange={(e) => set("withheld", e.target.value)}
            />
          </Field>
        </div>

        {beforeVat > 0 && (
          <p className="flex items-baseline justify-between rounded-lg border border-border bg-card/40 px-3 py-2 text-sm">
            <span className="font-medium text-foreground">{tr("To Pay the Supplier")}</span>
            <span className="num font-medium text-primary-ink">{figure(toPay, "XAF")}</span>
          </p>
        )}
        {error && <ErrorState message={error} />}
        <FormButtons busy={busy} disabled={!ready || busy} onCancel={onClose} saveLabel={tr("Create Draft")} />
      </form>
    </Modal>
  );
}
