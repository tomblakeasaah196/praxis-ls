/**
 * Entering a supplier's bill, or correcting one that is not in the books yet:
 * on which purchase order or why there is none, who billed, on which operations
 * file, for what, and what is really paid them once the tax kept back is taken
 * off.
 */
import * as React from "react";
import { rounding } from "@shared";
import { tr, tv } from "@/lib/i18n";
import { readerName } from "@/lib/dict-label";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { DateField } from "@/components/ui/date-field";
import { FormButtons } from "@/components/ui/form-buttons";
import { Input } from "@/components/ui/input";
import { AmountInput } from "@/components/amount-input";
import { Modal, Field, Select } from "@/components/ui/modal";
import { SearchSelect } from "@/components/ui/search-select";
import { ErrorState, LoadingRow } from "@/components/ui/states";
import { useConfirm } from "@/components/ui/use-confirm";
import { DictionaryFinder, FORM_BOX } from "@/components/dictionary-finder";
import { OperationsFilePicker } from "@/components/operations/file-picker";
import { SupplierSelect } from "@/components/record-select";
import { SupplierVatField } from "@/components/supplier-vat";
import { useList, errMsg } from "@/lib/use-resource";
import { useDecimalsOf } from "@/lib/use-base-currency";
import { useSalesTaxCodes } from "@/lib/use-sales-tax-codes";
import { ApiError } from "@/lib/api-client";
import { dateFmt, todayISO } from "@/lib/format";
import { followSupplierVat, NO_SUPPLIER_VAT, storedSupplierVat, supplierVatOn, supplierVatToSave, type SupplierVat } from "@/lib/supplier-vat";
import { rateOf } from "@/lib/vat";
import type { Entity } from "@/lib/masterdata-api";
import * as api from "@/lib/procurement-api";
import { pickedOf } from "@/lib/picked";
import { BillFigures } from "./bill-figures";
import { budgetAsStored, budgetLineOf, budgetToSave, useBudgetLines } from "./bill-budget-answer";
import { BudgetLineField, CoveredCallout } from "./bill-budget-line";
import { AgainstOrder, BillOrder } from "./bill-order";
import { reasonSaid } from "./bill-order-reason";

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
  /** The budget line of the file somebody chose, or that it is in none. Empty: the one its charge says. */
  budget: string;
  /** The line as it was read, for what this form does not show. */
  was?: api.StoredBillLine;
} & SupplierVat;
const blankLine = (written = false): BillLine => ({
  charge: "", label: "", written, amount: "", account: "", accountName: "", needsFile: false, budget: "", was: undefined, ...NO_SUPPLIER_VAT,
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

/** What a stored line comes to before VAT. */
const beforeVatOf = (l: api.StoredBillLine, decimals: number) =>
  rounding.round(Number(l.qty) * Number(l.unit_price), decimals);

/** A stored line, as the form holds it. */
function readBack(l: api.StoredBillLine, decimals: number): BillLine {
  const net = String(beforeVatOf(l, decimals));
  return {
    charge: l.dictionary_item_id ?? "",
    label: l.label,
    written: !l.dictionary_item_id,
    amount: net,
    account: l.expense_account ?? "",
    accountName: l.expense_account
      ? accountName({ code: l.expense_account, label_en: l.account_label_en, label_fr: l.account_label_fr })
      : "",
    needsFile: l.requires_analytic === true,
    budget: budgetAsStored(l),
    ...storedSupplierVat(l.vat_amount, netOf(net), decimals),
    was: l,
  };
}

/** Three at 50,000 stay three at 50,000: only a line whose amount was typed again becomes one at that amount. */
const priceOf = ({ was, amount }: BillLine, decimals: number) =>
  was && beforeVatOf(was, decimals) === Number(amount)
    ? { qty: Number(was.qty), unit_price: Number(was.unit_price) }
    : { unit_price: Number(amount) };

/** The tax the order has us keep back, on what this bill comes to before VAT. */
const withheldBy = (order: api.OrderToBill | null | undefined, beforeVat: number, decimals: number) =>
  rounding.percentOf(beforeVat, Number(order?.withheld_rate) || 0, decimals);

/** The amount somebody typed on a stored bill, or null when it is what its order withholds. */
function withheldAsStored(stored: api.StoredSupplierInvoice | undefined, decimals: number) {
  if (!stored) return null;
  const beforeVat = sum(stored.lines.map((l) => beforeVatOf(l, decimals)));
  const kept = Number(stored.wht_total) || 0;
  return kept === withheldBy(stored.order, beforeVat, decimals) ? null : String(kept);
}

/** A bill is entered in the currency of the books, or of its order. */
const CCY = "XAF";

/** Costs first: a deposit, an asset or money advanced for a client is one click away. */
const COST_CLASS = 6;

function AccountCell({ line, onPick }: { line: BillLine; onPick: (patch: Partial<BillLine>) => void }) {
  // Until somebody chooses, it follows the line: a charge booked elsewhere is searched among every account.
  const [chosen, setChosen] = React.useState<boolean | null>(null);
  const costsOnly = chosen ?? (!line.account || line.account.startsWith(String(COST_CLASS)));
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
        onClick={() => setChosen(!costsOnly)}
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

/** Correcting a draft: read as it is stored, then the same form. */
export function EditSupplierInvoice({ id, sentBack, onClose, onSaved }: {
  id: string;
  /** Why its approver sent it back. */
  sentBack?: string | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [stored, setStored] = React.useState<api.SupplierInvoiceRecord | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  React.useEffect(() => {
    let live = true;
    api
      .getSupplierInvoice(id)
      .then((read) => live && setStored(read))
      .catch((e) => live && setError(errMsg(e)));
    return () => {
      live = false;
    };
  }, [id]);

  if (stored) {
    return (
      <SupplierInvoiceForm
        stored={stored}
        sentBack={sentBack}
        onClose={onClose}
        onSaved={onSaved}
      />
    );
  }
  return (
    <Modal open onClose={onClose} size="lg" title={tr("Edit Supplier Invoice")}>
      {error ? <ErrorState message={error} /> : <LoadingRow />}
    </Modal>
  );
}

export function SupplierInvoiceForm({ stored, sentBack, onClose, onSaved }: {
  /** The draft to correct. Left out, a new one is entered. */
  stored?: Omit<api.StoredSupplierInvoice, "approval">;
  /** Why its approver sent it back. */
  sentBack?: string | null;
  onClose: () => void;
  onSaved: (saved: api.SupplierInvoice) => void;
}) {
  const [ccy, setCcy] = React.useState(stored?.currency ?? CCY);
  const [order, setOrder] = React.useState<api.OrderToBill | null>(stored?.order ?? null);
  const [without, setWithout] = React.useState(!!stored?.no_po_reason);
  const [noOrder, setNoOrder] = React.useState({ reason: stored?.no_po_reason ?? "", note: stored?.no_po_note ?? "" });
  const { rows: entities } = useList<Entity>("/entities");
  const [supplier, setSupplier] = React.useState(() => pickedOf(stored?.supplier_id, stored?.supplier_name));
  const decimalsOf = useDecimalsOf();
  const decimals = decimalsOf(ccy);
  const [f, setF] = React.useState(() => ({
    entity_id: stored?.entity_id ?? "",
    dossier_id: stored?.dossier_id ?? "",
    supplier_ref: stored?.supplier_ref ?? "",
    invoice_date: stored ? stored.invoice_date ?? "" : todayISO(),
    due_on: stored?.due_on ?? "",
    // Null until somebody types it: it is then what the order withholds, on these lines.
    withheld: withheldAsStored(stored, decimals),
  }));
  const set = (k: Exclude<keyof typeof f, "withheld">, v: string) => setF((s) => ({ ...s, [k]: v }));
  // One company: nothing to choose.
  const onlyEntity = entities?.length === 1 ? entities[0].entity_id : "";
  const entityId = f.entity_id || onlyEntity;

  const [lines, setLines] = React.useState<BillLine[]>(() =>
    stored?.lines.length ? stored.lines.map((l) => readBack(l, decimals)) : [blankLine()],
  );
  // Lines the order brought and nobody touched are replaced with the next one's; typed ones never are.
  const [asOrdered, setAsOrdered] = React.useState(false);
  const setLine = (i: number, p: Partial<BillLine>) => {
    setAsOrdered(false);
    setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...p } : l)));
  };
  const { codes, degraded } = useSalesTaxCodes();
  const { budget, error: budgetError } = useBudgetLines(f.dossier_id, stored?.supplier_invoice_id);
  /** The line a payment request covers already, and the invoice as it was typed for it. */
  const [covered, setCovered] = React.useState<api.CoveredLine | null>(null);

  /** The order fills what it says: who it was given to, by which company, on which file, and its lines. */
  async function pickOrder(id: string) {
    setError(null);
    try {
      const { lines: ordered, ...picked } = await api.orderToBill(id);
      setOrder(picked);
      setF((s) => ({
        ...s,
        entity_id: picked.entity_id ?? s.entity_id,
        dossier_id: picked.dossier_id ?? s.dossier_id,
        due_on: s.due_on || picked.due_on || "",
      }));
      if (picked.supplier_id) setSupplier(pickedOf(picked.supplier_id, picked.supplier_name));
      // Its invoice is in the currency it was ordered in.
      setCcy(picked.currency);
      if (asOrdered || !lines.some(started)) {
        setLines(ordered.length ? ordered.map((l) => readBack(l, decimalsOf(picked.currency))) : [blankLine()]);
        setAsOrdered(true);
      }
    } catch (e) {
      setError(errMsg(e));
    }
  }
  function leaveOrder() {
    setOrder(null);
    setCcy(CCY);
    if (!asOrdered) return;
    setLines([blankLine()]);
    setAsOrdered(false);
  }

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
  // The order withholds a tax: its bill does too, each part its share, until somebody types another amount.
  const byOrder = withheldBy(without ? null : order, beforeVat, decimals);
  const withheld = f.withheld === null ? byOrder : rounding.round(f.withheld, decimals);
  const toPay = beforeVat + vat - withheld;
  // A bill with no order is a debt to pay later: it says why, and when.
  const restsOnSomething = without ? reasonSaid(noOrder) && !!f.due_on : !!order;
  const ready =
    restsOnSomething && !!entityId && !!supplier && !!f.invoice_date && billed.length > 0 && billed.every(complete) && toPay > 0 && (!needsFile || !!f.dossier_id) &&
    !!budget && (!budget.length || billed.every((l) => !!budgetLineOf(l, budget)));
  const invoiceFor = (line: api.CoveredLine) => {
    const on = billed.filter((l) => budgetLineOf(l, budget) === line.costing_line_id);
    const itsVat = sum(on.map((l) => supplierVatToSave(l) ?? 0));
    return supplier && {
      costing_line_id: line.costing_line_id, supplier, supplier_ref: f.supplier_ref, invoice_date: f.invoice_date,
      amount: String(sum(on.map((l) => rounding.round(l.amount, decimals))) + itsVat), vat: itsVat ? String(itsVat) : "",
    };
  };

  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [confirm, alikeDialog] = useConfirm();

  /** `acceptAlike`: its number looks like one entered already, and it is another invoice (INV-57). */
  async function save(acceptAlike = false) {
    if (!supplier) return;
    setBusy(true);
    setError(null);
    setCovered(null);
    const said = {
      entity_id: entityId,
      supplier_id: supplier.id,
      po_id: without ? null : order?.po_id ?? null,
      no_po_reason: without ? noOrder.reason : null,
      no_po_note: without ? noOrder.note.trim() || null : null,
      currency: ccy,
      invoice_date: f.invoice_date,
      wht_total: withheld,
      ...(acceptAlike ? { accept_alike: true } : {}),
      lines: billed.map((l) => ({
        dictionary_item_id: l.charge || undefined,
        label: l.label.trim() || undefined,
        ...priceOf(l, decimals),
        tax_code_id: l.was?.tax_code_id,
        container_type_ref_id: l.was?.container_type_ref_id,
        vat_amount: supplierVatToSave(l) ?? 0,
        expense_account: l.account,
        ...budgetToSave(budgetLineOf(l, budget)),
      })),
    };
    try {
      let saved: api.SupplierInvoice;
      if (stored) {
        saved = await api.updateSupplierInvoice(stored.supplier_invoice_id, {
          ...said,
          dossier_id: f.dossier_id || null,
          supplier_ref: f.supplier_ref || null,
          due_on: f.due_on || null,
        });
      } else {
        saved = await api.createSupplierInvoice({
          ...said,
          dossier_id: f.dossier_id || undefined,
          supplier_ref: f.supplier_ref || undefined,
          due_on: f.due_on || undefined,
        });
      }
      onClose();
      onSaved(saved);
    } catch (err) {
      if (err instanceof ApiError && err.code === "BILL_NUMBER_ALIKE" && !acceptAlike) {
        const { entered, invoice_date: day, other_year: otherYear } = err.details as api.AlikeNumber;
        const another = await confirm({
          title: otherYear
            ? tv("Is this another invoice than {{entered}} of {{date}}?", { entered, date: dateFmt(day) })
            : tv("Is {{typed}} another invoice than {{entered}}?", { typed: f.supplier_ref, entered }),
          body: otherYear
            ? tv("This supplier's invoice {{entered}} of {{date}} is already entered. Yours has the same number and is dated {{day}}. Look at the date on the paper first: the same invoice entered twice is paid twice.", { entered, date: dateFmt(day), day: dateFmt(f.invoice_date) })
            : tv("This supplier's invoice {{entered}} is already entered, and the two numbers differ only by a dash, a slash or a dot. Look at the paper first: the same invoice entered twice is paid twice.", { entered }),
          confirmLabel: tr("Yes, It Is Another One"),
          cancelLabel: tr("Go Back"),
        });
        if (another) return save(true);
      } else if (err instanceof ApiError && err.code === "BILL_LINE_COVERED") {
        setCovered(err.details as api.CoveredLine);
      } else {
        setError(errMsg(err));
      }
      setBusy(false);
      return;
    }
    setBusy(false);
  }
  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (ready && !busy) void save();
  }

  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title={stored ? tr("Edit Supplier Invoice") : tr("New Supplier Invoice")}
      description={tr("What a supplier has billed you, entered before it is posted and paid.")}
    >
      <form className="space-y-4" onSubmit={submit}>
        {sentBack && (
          <Callout tone="warn" title={tr("Sent Back by Its Approver")}>
            {sentBack}
          </Callout>
        )}
        <BillOrder
          order={order}
          without={without}
          noOrder={noOrder}
          onOrder={pickOrder}
          onClear={leaveOrder}
          onWithout={(next) => {
            setWithout(next);
            if (next) leaveOrder();
          }}
          onNoOrder={setNoOrder}
        />
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={tr("Entity")} required>
            <Select value={entityId} disabled={!!order?.entity_id} onChange={(e) => set("entity_id", e.target.value)}>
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
            <SupplierSelect value={supplier} onChange={setSupplier} disabled={!!order?.supplier_id} />
          </Field>
          <OperationsFilePicker
            about={tr("Transport, handling, port and customs costs are followed file by file, so their bill names its file.")}
            required={needsFile}
            hint={needsFile && !f.dossier_id ? tr("This cost is followed file by file: choose the file.") : undefined}
            value={f.dossier_id || null}
            // The bill is for the company whose file it is on.
            onSelect={(picked, file) =>
              setF((s) => ({ ...s, dossier_id: picked.dossier_id, entity_id: file.entity_id ? String(file.entity_id) : s.entity_id }))
            }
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
          <Field label={tr("Due On")} required={without}>
            <DateField value={f.due_on} onChange={(iso) => set("due_on", iso)} />
          </Field>
        </div>

        <div>
          <div className="mb-2 flex items-center justify-between">
            <span className="text-sm font-medium text-foreground">{tr("Lines")}</span>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => {
                setAsOrdered(false);
                setLines((l) => [...l, blankLine()]);
              }}
            >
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
                  onClick={() => {
                    setAsOrdered(false);
                    setLines((ls) => ls.filter((_, j) => j !== i));
                  }}
                >
                  ✕
                </Button>
                <div className="col-span-full">
                  <SupplierVatField
                    name={l.label || tv("line {{n}}", { n: i + 1 })}
                    vat={l}
                    net={netOf(l.amount)}
                    codes={codes}
                    currency={ccy}
                    onChange={(next) => setLine(i, next)}
                    compact
                  />
                </div>
                {!!budget?.length && started(l) && (
                  <div className="col-span-full sm:max-w-md">
                    <BudgetLineField budget={budget} value={budgetLineOf(l, budget)} onChange={(answer) => setLine(i, { budget: answer })} />
                  </div>
                )}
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
            hint={f.withheld === null && byOrder > 0 ? tv("{{rate}}% of the amount before VAT, as on the order.", { rate: Number(order?.withheld_rate) }) : undefined}
          >
            <AmountInput
              className="num text-right"
              decimals={decimals}
              value={f.withheld ?? (byOrder ? String(byOrder) : "")}
              onChange={(v) => setF((s) => ({ ...s, withheld: v }))}
            />
          </Field>
        </div>

        {beforeVat > 0 && (
          <BillFigures beforeVat={beforeVat} vat={vat} withheld={withheld} currency={ccy} />
        )}
        {order && !without && beforeVat > 0 && <AgainstOrder order={order} beforeVat={beforeVat} currency={ccy} />}
        {budgetError && <ErrorState message={budgetError} />}
        {covered && <CoveredCallout covered={covered} dossierId={f.dossier_id} invoice={invoiceFor(covered)} />}
        {error && <ErrorState message={error} />}
        {alikeDialog}
        <FormButtons busy={busy} disabled={!ready || busy} onCancel={onClose} saveLabel={stored ? tr("Save Changes") : tr("Create Draft")} />
      </form>
    </Modal>
  );
}
