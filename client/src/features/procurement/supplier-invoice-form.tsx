/**
 * Entering a supplier's bill: who billed, on which operations file, for what,
 * and what is really paid them once the tax kept back is taken off.
 */
import * as React from "react";
import { rounding } from "@shared";
import { tr, tv } from "@/lib/i18n";
import { readerName } from "@/lib/dict-label";
import { Button } from "@/components/ui/button";
import { DateField } from "@/components/ui/date-field";
import { FormButtons } from "@/components/ui/form-buttons";
import { Input } from "@/components/ui/input";
import { AmountInput } from "@/components/amount-input";
import { Modal, Field, Select } from "@/components/ui/modal";
import { SearchSelect } from "@/components/ui/search-select";
import { ErrorState } from "@/components/ui/states";
import { DictionaryFinder, FORM_BOX } from "@/components/dictionary-finder";
import { OperationsFilePicker } from "@/components/operations/file-picker";
import { SupplierVatField } from "@/components/supplier-vat";
import { useList, errMsg } from "@/lib/use-resource";
import { useDecimalsOf } from "@/lib/use-base-currency";
import { useSalesTaxCodes } from "@/lib/use-sales-tax-codes";
import { amount as figure, todayISO } from "@/lib/format";
import { followSupplierVat, NO_SUPPLIER_VAT, supplierVatOn, supplierVatToSave, type SupplierVat } from "@/lib/supplier-vat";
import { rateOf } from "@/lib/vat";
import type { Entity, Supplier } from "@/lib/masterdata-api";
import * as api from "@/lib/procurement-api";

type BillLine = {
  /** The charge bought. Empty when the bill names something the dictionary does not have. */
  charge: string;
  /** Its name, or what somebody wrote instead. */
  label: string;
  /** Written by hand: a text box in place of the finder. */
  written: boolean;
  /** Before VAT. */
  amount: string;
  account: string;
  accountName: string;
  /** The account is followed file by file: the ledger refuses it without one. */
  needsFile: boolean;
} & SupplierVat;
const blankLine = (written = false): BillLine => ({
  charge: "", label: "", written, amount: "", account: "", accountName: "", needsFile: false, ...NO_SUPPLIER_VAT,
});
const started = (l: BillLine) => !!(l.label.trim() || Number(l.amount) || l.account);
const complete = (l: BillLine) => Number(l.amount) > 0 && !!l.account;
/** What the VAT is charged on. */
const netOf = (amount: string) => ({ qty: 1, unit_cost: amount });
const sum = (ns: number[]) => ns.reduce((a, b) => a + b, 0);

const accountName = (r: Record<string, unknown>) =>
  `${r.code} · ${readerName(r.label_en as string, r.label_fr as string)}`;

/** A line once its charge is known: the account it is booked on, and the VAT that charge deducts. */
const booked = (l: BillLine, at: api.ChargeBooking, decimals: number): BillLine => ({
  ...l,
  account: at.expense_account ?? "",
  accountName: at.expense_account
    ? accountName({ code: at.expense_account, label_en: at.account_label_en, label_fr: at.account_label_fr })
    : "",
  needsFile: at.requires_analytic === true,
  ...supplierVatOn(netOf(l.amount), rateOf(at.vat_rate_percent) ?? 0, decimals),
});

/** A bill is entered in the currency of the books. */
const CCY = "XAF";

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

/** What the supplier billed: one of our charges, or words for what is not among them. */
function BilledCell({ line, index, dossierId, onCharge, onWrite }: {
  line: BillLine;
  index: number;
  dossierId: string;
  onCharge: (id: string, label: string) => void;
  onWrite: (patch: Partial<BillLine>) => void;
}) {
  return (
    <Field label={tr("What Is Billed")}>
      {line.written ? (
        <Input
          aria-label={tv("What is billed, line {{n}}", { n: index + 1 })}
          value={line.label}
          onChange={(e) => onWrite({ label: e.target.value })}
        />
      ) : (
        <DictionaryFinder
          label={tv("Charge, line {{n}}", { n: index + 1 })}
          placeholder={tr("Pick a charge")}
          value={line.charge}
          valueLabel={line.label}
          dossierId={dossierId || null}
          only="bought"
          onPick={onCharge}
          className={FORM_BOX}
        />
      )}
      {!line.charge && (
        <button
          type="button"
          onClick={() => onWrite(blankLine(!line.written))}
          className="mt-1 text-xs text-muted-foreground underline"
        >
          {line.written ? tr("Pick a charge instead") : tr("Not in the list: write it")}
        </button>
      )}
    </Field>
  );
}

export function SupplierInvoiceForm({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const { rows: entities } = useList<Entity>("/entities");
  const { rows: suppliers } = useList<Supplier>("/suppliers?limit=200");
  const usableSuppliers = (suppliers || []).filter(
    (s) => s.registration_status === "ACTIVE" && s.verification_status === "VERIFIED" && s.avl_status === "APPROVED",
  );
  const [f, setF] = React.useState(() => ({
    entity_id: "",
    supplier_id: "",
    dossier_id: "",
    supplier_ref: "",
    invoice_date: todayISO(),
    due_on: "",
    withheld: "",
  }));
  const set = (k: keyof typeof f, v: string) => setF((s) => ({ ...s, [k]: v }));
  // One company: nothing to choose.
  const onlyEntity = entities?.length === 1 ? entities[0].entity_id : "";
  const entityId = f.entity_id || onlyEntity;

  const [lines, setLines] = React.useState<BillLine[]>([blankLine()]);
  const setLine = (i: number, p: Partial<BillLine>) =>
    setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...p } : l)));
  const { codes, degraded } = useSalesTaxCodes();
  const decimals = useDecimalsOf()(CCY);

  /** The charge fills the rest of its line: the account it is booked on and its VAT. */
  async function pickCharge(i: number, charge: string, label: string) {
    setLine(i, { ...blankLine(), charge, label, amount: lines[i].amount });
    if (!charge) return;
    setError(null);
    try {
      const at = await api.chargeBooking(charge);
      // Only if the line still holds that charge: another may have been picked meanwhile.
      setLines((ls) => ls.map((l, j) => (j === i && l.charge === charge ? booked(l, at, decimals) : l)));
    } catch (e) {
      setError(errMsg(e));
    }
  }

  const billed = lines.filter(started);
  const needsFile = billed.some((l) => l.needsFile);
  const beforeVat = sum(billed.map((l) => rounding.round(l.amount, decimals)));
  const vat = sum(billed.map((l) => supplierVatToSave(l) ?? 0));
  const withheld = rounding.round(f.withheld, decimals);
  const toPay = beforeVat + vat - withheld;
  const ready =
    !!entityId && !!f.supplier_id && !!f.invoice_date && billed.length > 0 && billed.every(complete) && toPay > 0 && (!needsFile || !!f.dossier_id);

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
        invoice_date: f.invoice_date,
        due_on: f.due_on || undefined,
        wht_total: withheld || undefined,
        lines: billed.map((l) => ({
          dictionary_item_id: l.charge || undefined,
          label: l.label.trim() || undefined,
          unit_price: Number(l.amount),
          vat_amount: supplierVatToSave(l) ?? 0,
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
            hint={needsFile && !f.dossier_id ? tr("This cost is followed file by file: choose the file.") : undefined}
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
          <Field
            label={tr("Invoice Date")}
            about={tr("The date written on the supplier's invoice. It goes into the books on that day.")}
            required
          >
            <DateField value={f.invoice_date} onChange={(iso) => set("invoice_date", iso)} />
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
                <div className="col-span-2 min-w-0 sm:col-span-1">
                  <BilledCell
                    line={l}
                    index={i}
                    dossierId={f.dossier_id}
                    onCharge={(id, label) => pickCharge(i, id, label)}
                    onWrite={(p) => setLine(i, { ...p, amount: l.amount })}
                  />
                </div>
                <div className="col-span-2 min-w-0 sm:col-span-1">
                  <AccountCell line={l} onPick={(p) => setLine(i, p)} />
                </div>
                <Field label={tr("Before VAT")}>
                  <AmountInput
                    className="num text-right"
                    decimals={decimals}
                    value={l.amount}
                    onChange={(amount) => setLine(i, { amount, ...followSupplierVat(l, netOf(amount), decimals) })}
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
                <div className="col-span-full">
                  <SupplierVatField
                    name={l.label || tv("line {{n}}", { n: i + 1 })}
                    vat={l}
                    net={netOf(l.amount)}
                    codes={codes}
                    currency={CCY}
                    onChange={(next) => setLine(i, next)}
                    compact
                  />
                </div>
              </div>
            ))}
          </div>
          {degraded && (
            <p className="mt-2 text-xs text-muted-foreground">{tr("Some VAT codes could not load; the picker is partial.")}</p>
          )}
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label={tr("Tax Withheld")}
            about={tr("What you keep back from the supplier and pay to the tax office for them.")}
          >
            <AmountInput className="num text-right" decimals={decimals} value={f.withheld} onChange={(v) => set("withheld", v)} />
          </Field>
        </div>

        {beforeVat > 0 && (
          <dl className="space-y-1 rounded-lg border border-border bg-card/40 px-3 py-2 text-sm">
            {[
              { label: tr("Before VAT"), value: beforeVat },
              { label: tr("VAT"), value: vat },
              ...(withheld ? [{ label: tr("Tax Withheld"), value: -withheld }] : []),
            ].map((r) => (
              <div key={r.label} className="flex items-baseline justify-between text-muted-foreground">
                <dt>{r.label}</dt>
                <dd className="num">{figure(r.value, CCY)}</dd>
              </div>
            ))}
            <div className="flex items-baseline justify-between border-t border-border pt-1 font-medium">
              <dt className="text-foreground">{tr("To Pay the Supplier")}</dt>
              <dd className="num text-primary-ink">{figure(toPay, CCY)}</dd>
            </div>
          </dl>
        )}
        {error && <ErrorState message={error} />}
        <FormButtons busy={busy} disabled={!ready || busy} onCancel={onClose} saveLabel={tr("Create Draft")} />
      </form>
    </Modal>
  );
}
