/**
 * Final-invoice write forms: create draft, submit for approval, edit a draft.
 *
 * Split out of `features/finance/pages.tsx` in Phase 3 (audit F7).
 */
import * as React from "react";
import { OperationsFilePicker } from "@/components/operations/file-picker";
import { tr, tv } from "@/lib/i18n";
import { boxName } from "@/lib/container-types";
import { lineName } from "@/lib/dict-label";
import { amount, money, num, dateFmt } from "@/lib/format";
import { ApiError } from "@/lib/api-client";
import { errMsg } from "@/lib/use-resource";
import { BooksDayNotice } from "@/components/books-day";
import { LoadingRow, ErrorState } from "@/components/ui/states";
import { DateField } from "@/components/ui/date-field";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { AmountInput } from "@/components/amount-input";
import { Textarea } from "@/components/ui/textarea";
import { Modal, Field, Select } from "@/components/ui/modal";
import { useToast } from "@/components/ui/toast";
import { SupplierVatField } from "@/components/supplier-vat";
import { VatReasonField } from "@/components/vat-reason";
import { chargeRefusal, pickCharge } from "@/lib/charge-refusal";
import * as fin from "@/lib/finance-api";
import type { InvoiceLineInput } from "@/lib/finance-api";
import type { PackageBlocker } from "@/lib/invoice-package-api";
import { NO_SUPPLIER_VAT, storedSupplierVat, supplierVatToSave } from "@/lib/supplier-vat";
import { useDecimalsOf } from "@/lib/use-base-currency";
import { vatChoices } from "@/lib/vat";
import {
  useOptions,
  withChosen,
  optionLabel,
  editInvLine,
  expandInvLines,
  netOf,
  blankInvLine,
} from "./shared";
import {
  amountOf, asksReason, atRealCost, codeOf, totalsOf, useAlreadyBilled, useInvoiceVat, useRealCosts, vatAmountOf, vatOfHit, vatToSave,
  type InvoiceLine, type InvoiceVat,
} from "./invoice-lines";
import { AlreadyBilled } from "./already-billed";
import { papersNamed } from "./billed-on";
import { BillsNotReady, FileNotReady, LineBills } from "./invoice-bills";
import { billsRefused, useFileNotReady, useInvoiceBills } from "./invoice-bills-data";
import { QuotedAndReal } from "./quoted-and-real";
import { saveTaxNumber, taxNumberError } from "./client-tax-number";
import { ClientTaxNumberField } from "./client-tax-number-field";
import { Figure, NotReady, PostingFigures } from "./before-posting";
import { stillNeeds } from "./still-needs";
import { DictLineCell } from "./line-picker";
import { useCan } from "@/lib/route-access";

/**
 * A line as both forms send it: the quantity and the UNIT price, which the
 * server extends. Sending one `amount` made every line one unit at its extended
 * total: 40 x 2,000,000 saved again as 1 x 80,000,000.
 */
const payloadOf = (l: InvoiceLine): InvoiceLineInput => ({
  dictionary_item_id: l.dictionary_item_id,
  qty: Number(l.qty) > 0 ? Number(l.qty) : 1,
  unit_price: Number(l.amount),
  ...(l.is_disbursement ? { is_disbursement: true, supplier_vat_amount: supplierVatToSave(l) } : vatToSave(l)),
  label: l.label || undefined,
  container_type_ref_id: l.container_type_ref_id || null,
  client_heading: l.client_heading || null,
});

const billed = (lines: InvoiceLine[]) => lines.filter((l) => l.dictionary_item_id && Number(l.amount) > 0);

/**
 * A line with an amount and no charge, as Sales may type one on a quotation. It
 * cannot be posted without one, and it is asked for by name: it used to be left
 * out of the save, so the client was billed less and nobody was told.
 */
function lineWithoutCharge(lines: InvoiceLine[]): string | null {
  const at = lines.findIndex((l) => !l.dictionary_item_id && Number(l.amount) > 0);
  return at < 0 ? null : pickCharge({ line_no: at + 1, label: lines[at].label.trim() });
}

/** An invoice is in the currency of the books. */
const CCY = "XAF";

/** One line the accepted quotation does not cover, as the server reports it. `on`: the other invoices that bill it already. */
type Difference = {
  line_no?: number; label?: string; code?: string; quoted?: number | string; billed?: number | string; vat_included?: boolean; on?: fin.BilledOn[];
};
type Refusal = { number: string | null; differences: Difference[]; said: string; mayExplain: boolean };

/** What the server said when it refused lines the accepted quotation does not cover. */
function refusedLines(e: unknown): { doc_number?: string | null; violations: Difference[]; mayExplain: boolean } | null {
  if (!(e instanceof ApiError) || (e.code !== "NOT_PRICED_BY_QUOTATION" && e.code !== "NO_ACCEPTED_QUOTATION")) return null;
  const said = (e.fields || {}) as unknown as { doc_number?: string | null; violations?: Difference[]; may_explain?: boolean };
  return { doc_number: said.doc_number, violations: Array.isArray(said.violations) ? said.violations : [], mayExplain: said.may_explain === true };
}

const REASON_MIN = 10;

/**
 * An invoice is checked against the quotation its client accepted. The server
 * refuses lines that quotation does not cover; this keeps what it said, and the
 * reason they may be saved with. The server also says who may write it: whoever
 * prepares the invoice, for a larger quantity that somebody will approve, and
 * only those who approve invoices for anything else (E2E-117).
 */
function useQuotationCheck() {
  const [refusal, setRefusal] = React.useState<Refusal | null>(null);
  const [reason, setReason] = React.useState("");
  const clear = React.useCallback(() => {
    setRefusal(null);
    setReason("");
  }, []);
  /** True when the save failed for that, and the callout says why. */
  const takes = React.useCallback((e: unknown) => {
    const refused = refusedLines(e);
    if (refused) setRefusal({ number: refused.doc_number || null, differences: refused.violations, said: errMsg(e), mayExplain: refused.mayExplain });
    return !!refused;
  }, []);
  const said = reason.trim();
  return {
    refusal, reason, setReason, clear, takes,
    override: refusal && said.length >= REASON_MIN ? { pricing_override: { reason: said } } : {},
  };
}

function differenceText(d: Difference): string {
  const line = d.label || tv("Line {{n}}", { n: d.line_no ?? "" });
  if (d.code === "PRICE_MISMATCH") {
    const figures = { line, quoted: money(d.quoted), billed: money(d.billed) };
    return d.vat_included
      ? tv("{{line}}: quoted at {{quoted}}, billed at {{billed}}, supplier VAT included", figures)
      : tv("{{line}}: quoted at {{quoted}}, billed at {{billed}}", figures);
  }
  if (d.code === "NATURE_MISMATCH") {
    return d.quoted === "disbursement"
      ? tv("{{line}}: quoted as a disbursement, billed as a service", { line })
      : tv("{{line}}: quoted as a service, billed as a disbursement", { line });
  }
  if (d.code === "QUOTED_ONCE") {
    return tv("{{line}}: billed on several lines that together pass the quantity quoted ({{count}}). Remove the extra one, or correct the quantities.", { line, count: num(d.quoted) });
  }
  if (d.code === "ALREADY_BILLED") {
    return tv("{{line}}: already billed on {{papers}}, {{amount}} of the {{quoted}} quoted", { line, papers: papersNamed(d.on ?? []), amount: money(d.billed), quoted: money(d.quoted) });
  }
  if (d.code === "ABOVE_QUOTED") {
    return tv("{{line}}: quoted for {{total}}, billed for {{count}}", { line, total: num(d.quoted), count: num(d.billed) });
  }
  return d.code === "NO_PRICE" ? tv("{{line}}: no price", { line }) : tv("{{line}}: not on the quotation", { line });
}

function OffQuotation({ check }: { check: ReturnType<typeof useQuotationCheck> }) {
  const { refusal, reason, setReason } = check;
  if (!refusal) return null;
  // One in another currency that kept no rate: there is nothing to compare with, and its sentence says whom to ask.
  const noRate = refusal.number !== null && refusal.differences.length === 0;
  return (
    <Callout
      tone="warn"
      title={
        noRate
          ? tr("These prices cannot be compared with the quotation")
          : refusal.number
            ? tv("This invoice differs from quotation {{number}}, which the client accepted", { number: refusal.number })
            : tr("This operations file has no accepted quotation")
      }
    >
      {noRate ? <p>{refusal.said}</p> : null}
      {refusal.differences.length > 0 && (
        <ul className="list-disc space-y-0.5 pl-4">
          {refusal.differences.map((d, i) => (
            <li key={`${d.line_no ?? i}-${d.code ?? ""}`}>{differenceText(d)}</li>
          ))}
        </ul>
      )}
      {refusal.mayExplain ? (
        <Field
          label={tr("Reason for the Difference")}
          about={tr("Whoever approves the invoice reads it. At least 10 characters.")}
          required
          className="mt-3"
        >
          <Textarea rows={2} maxLength={2000} value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
      ) : noRate ? null : (
        <p className="mt-2">{tr("Correct it, or ask someone who approves invoices to save it with a reason.")}</p>
      )}
    </Callout>
  );
}

/**
 * The lines both forms edit. On a phone the charge has a row of its own, with
 * the figures under it: side by side, its name was squeezed out of sight.
 */
function InvoiceLineRows({ lines, setLines, dossierId, invoiceId = null, vat }: {
  lines: InvoiceLine[];
  setLines: React.Dispatch<React.SetStateAction<InvoiceLine[]>>;
  /** What pre-fills the finder's equipment step, from the file's own boxes. */
  dossierId: string | null;
  /** The draft being edited: what it bills itself is not already billed. */
  invoiceId?: string | null;
  vat: InvoiceVat;
}) {
  const decimals = useDecimalsOf()(CCY);
  const costs = useRealCosts(dossierId ?? "", invoiceId);
  // A draft that is saved has its bills beside its lines.
  const bills = useInvoiceBills(invoiceId);
  const already = useAlreadyBilled(dossierId ?? "", invoiceId);
  const setLine = (i: number, patch: Partial<InvoiceLine>) =>
    setLines((ls) => ls.map((l, idx) => (idx === i ? editInvLine(l, patch, decimals) : l)));
  /** Its figures change: the amount it was saved with no longer stands. */
  const setFigure = (i: number, patch: Partial<InvoiceLine>) => setLine(i, { ...patch, line_ht: null });
  const sums = billed(lines);
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <span className="text-sm font-medium">{tr("Lines")}</span>
        {/* @access:open adds a blank line on screen; the invoice is written by the form's own button, which asks. */}
        <Button type="button" size="sm" variant="outline" onClick={() => setLines((ls) => [...ls, blankInvLine()])}>
          {tr("Add Line")}
        </Button>
      </div>
      {lines.map((l, i) => (
        <div
          key={i}
          className="grid grid-cols-[5rem_minmax(0,1fr)_auto] items-start gap-2 border-t border-border pt-2 sm:grid-cols-[minmax(0,1fr)_5rem_8rem_auto]"
        >
          <div className="order-1 col-span-2 min-w-0 sm:order-none sm:col-span-1">
            <DictLineCell
              line={l}
              index={i}
              dossierId={dossierId}
              // Another charge brings its own box, its own VAT and its own nature.
              onPick={(id, label, hit) =>
                setFigure(i, {
                  dictionary_item_id: id,
                  label,
                  is_disbursement: hit?.is_disbursement ?? false,
                  container_type_ref_id: undefined,
                  container_type_label: undefined,
                  ...vatOfHit(hit),
                  // Nothing is added that nobody typed: an invoice bills what was paid.
                  ...NO_SUPPLIER_VAT,
                })
              }
              onPickMulti={(id, label, hit, picks) =>
                setLines((ls) => {
                  const picked = ls.map((x, at) => (at === i ? { ...x, ...vatOfHit(hit), line_ht: null } : x));
                  return expandInvLines(picked, i, id, label, picks, hit.is_disbursement === true, decimals);
                })
              }
            />
          </div>
          <AmountInput
            measure
            className="num order-3 text-right sm:order-none"
            placeholder={tr("Qty")}
            aria-label={tv("Quantity, line {{n}}", { n: i + 1 })}
            value={l.qty ?? "1"}
            onChange={(qty) => setFigure(i, { qty })}
          />
          {/* The price of one keeps its cents, even in francs: it is the line that is rounded. */}
          <AmountInput
            className="num order-3 col-span-2 text-right sm:order-none sm:col-span-1"
            placeholder={tr("Unit price")}
            aria-label={tv("Unit price, line {{n}}", { n: i + 1 })}
            value={l.amount}
            onChange={(amount) => setFigure(i, { amount })}
          />
          <Button
            type="button"
            size="icon"
            variant="ghost"
            className="order-2 justify-self-end sm:order-none"
            disabled={lines.length <= 1}
            onClick={() => setLines((ls) => ls.filter((_, idx) => idx !== i))}
            aria-label={tr("Remove line")}
          >
            ✕
          </Button>
          {(l.is_disbursement || l.dictionary_item_id) && (
            <div className="order-4 col-span-full space-y-1 text-xs text-muted-foreground sm:order-none">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                {l.is_disbursement ? (
                  <>
                    <span>{tr("Supplier VAT")}</span>
                    <SupplierVatField
                      name={l.label || tv("line {{n}}", { n: i + 1 })}
                      vat={l}
                      net={netOf(l)}
                      codes={vat.codes}
                      prefer={vat.company?.tax_code_id}
                      currency={CCY}
                      onChange={(supplier) => setFigure(i, supplier)}
                      compact
                    />
                  </>
                ) : (
                  <LineVat name={l.label || tv("line {{n}}", { n: i + 1 })} code={codeOf(l, vat)} value={vatAmountOf(l, vat, decimals)} vat={vat} onChange={(tax_code_id) => setLine(i, { tax_code_id })} />
                )}
                <span className="ml-auto whitespace-nowrap">
                  {tr("Amount")} <span className="num font-medium text-foreground">{amount(amountOf(l, decimals), CCY)}</span>
                </span>
              </div>
              {l.is_disbursement && (
                <QuotedAndReal at={i} lines={lines} costs={costs} already={already} decimals={decimals} onBill={(cost) => setFigure(i, atRealCost(l, cost, decimals))} />
              )}
              {l.is_disbursement && <LineBills at={i} lines={lines} pack={bills.pack} decimals={decimals} onPack={bills.setPack} />}
              <AlreadyBilled at={i} lines={lines} already={already} costs={costs} decimals={decimals} />
              {vat.ready && asksReason(l, vat) && (
                <VatReasonField
                  name={l.label || tv("line {{n}}", { n: i + 1 })}
                  value={l.vat_reason}
                  // Writing why makes it a choice, even when the charge itself named no VAT.
                  onChange={(vat_reason) => setLine(i, { tax_code_id: codeOf(l, vat), vat_reason })}
                />
              )}
            </div>
          )}
        </div>
      ))}
      {vat.degraded && <p className="text-xs text-warn">{tr("Some VAT codes could not load; the picker is partial.")}</p>}
      {sums.length > 0 && <PostingFigures title={tr("Totals")} totals={totalsOf(sums, vat, decimals)} />}
    </div>
  );
}

/** Our VAT on a service: which rate, and what it comes to. */
function LineVat({ name, code, value, vat, onChange }: { name: string; code: string | null; value: number; vat: InvoiceVat; onChange: (code: string | null) => void }) {
  return (
    <>
      <span>{tr("VAT")}</span>
      {/* The list fills whatever holds it: held here, the amount stays beside it. */}
      <span className="w-36 shrink-0">
        <Select value={code ?? ""} aria-label={tv("VAT on {{name}}", { name })} className="h-8 py-0 text-xs" onChange={(e) => onChange(e.target.value || null)}>
          <option value="">{tr("No VAT")}</option>
          {vatChoices(vat.codes, { keep: code, prefer: vat.company?.tax_code_id }).map((c) => (
            <option key={c.tax_code_id} value={c.tax_code_id}>
              {c.label}
            </option>
          ))}
        </Select>
      </span>
      <span className="num whitespace-nowrap text-foreground">{amount(value, CCY)}</span>
    </>
  );
}

export function InvoiceDraftForm({
  open,
  onClose,
  onCreated,
}: {
  open: boolean;
  onClose: () => void;
  onCreated: () => void;
}) {
  const can = useCan("MOD-51");
  const { opts: entities } = useOptions(fin.loadEntities, open);
  const { opts: clients } = useOptions(fin.loadClients, open);
  const [entityId, setEntityId] = React.useState("");
  const [clientId, setClientId] = React.useState("");
  /** The chosen file's client, named even when the list above does not reach it. */
  const [fileClient, setFileClient] = React.useState<fin.Option | null>(null);
  const [dossierId, setDossierId] = React.useState("");
  const [lines, setLines] = React.useState<InvoiceLine[]>([blankInvLine()]);
  const vat = useInvoiceVat(entityId, open);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const check = useQuotationCheck();
  const { clear } = check;

  React.useEffect(() => {
    if (!open) return;
    setFileClient(null);
    setEntityId("");
    setClientId("");
    setDossierId("");
    setLines([blankInvLine()]);
    setError(null);
    clear();
  }, [open, clear]);

  const notReady = useFileNotReady(open ? dossierId : "");
  const canSubmit = !!entityId && !notReady && !busy;

  async function submit() {
    const missing = lineWithoutCharge(lines);
    if (missing) return setError(missing);
    setBusy(true);
    setError(null);
    try {
      const payloadLines = billed(lines).map(payloadOf);
      await fin.createInvoiceDraft({
        entity_id: entityId,
        client_id: clientId || undefined,
        dossier_id: dossierId || undefined,
        lines: payloadLines.length ? payloadLines : undefined,
        ...check.override,
      });
      onCreated();
      onClose();
    } catch (e) {
      if (!check.takes(e)) setError(chargeRefusal(e));
    } finally {
      setBusy(false);
    }
  }

  if (!can("create")) return null;

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={tr("New Invoice Draft")}
      description={tr("Add lines now or later. The invoice is numbered and posted once it is approved.")}
      size="xl"
    >
      <div className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={tr("Entity")} required>
            <Select
              value={entityId}
              onChange={(e) => setEntityId(e.target.value)}
            >
              <option value="">{tr("Select entity…")}</option>
              {entities.map((o) => (
                <option key={o.id} value={o.id}>
                  {optionLabel(o)}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={tr("Client")}>
            <Select
              value={clientId}
              onChange={(e) => setClientId(e.target.value)}
            >
              <option value="">{tr("Select client…")}</option>
              {withChosen(clients, fileClient).map((o) => (
                <option key={o.id} value={o.id}>
                  {optionLabel(o)}
                </option>
              ))}
            </Select>
          </Field>
          <OperationsFilePicker
            about={tr("The invoice takes the file's service, and the advances paid on it are deducted.")}
            value={dossierId || null}
            onSelect={(picked, file) => {
              setDossierId(picked.dossier_id);
              // The file says who it is for and which company runs it, so neither is asked again.
              if (!entityId && file.entity_id) setEntityId(String(file.entity_id));
              if (!clientId && file.client_id) {
                setFileClient({ id: String(file.client_id), label: String(picked.client_name || "") });
                setClientId(String(file.client_id));
              }
            }}
            onClear={() => setDossierId("")}
          />
        </div>

        <FileNotReady dossierId={dossierId} why={notReady} />
        <InvoiceLineRows lines={lines} setLines={setLines} dossierId={dossierId || null} vat={vat} />

        <OffQuotation check={check} />
        {error && <ErrorState message={error} />}

        <div className="flex justify-end gap-2 pt-2">
          <Button variant="outline" onClick={onClose} disabled={busy}>
            {tr("Cancel")}
          </Button>
          <Button onClick={submit} loading={busy} disabled={!canSubmit}>
            {tr("Create Draft")}
          </Button>
        </div>
      </div>
    </Modal>
  );
}

/** What a draft still needs, one sentence each, in the order the edit form asks for it. */
const STILL_NEEDS: Record<"client_id" | "dossier_id", string> = {
  client_id: "It has no client. Choose who is billed.",
  dossier_id: "It has no operations file. Every invoice is recorded on the file it bills.",
};

/** What an invoice takes off, by its number: a deposit, or money paid on an invoice credited since (INV-54). */
function takenOff(d: NonNullable<fin.InvoiceTotals["deposits"]>[number]): string {
  if (d.kind === "RECEIPT") return d.number ? tv("Receipt {{number}}", { number: d.number }) : tv("Receipt of {{date}}", { date: dateFmt(d.received_on) });
  return d.number ? tv("Deposit {{number}}", { number: d.number }) : tv("Deposit of {{date}}", { date: dateFmt(d.received_on) });
}

export function InvoiceSubmitForm({
  invoice,
  onClose,
  onSubmitted,
  onEdit,
}: {
  invoice: Record<string, unknown> | null;
  onClose: () => void;
  onSubmitted: () => void;
  /** Opens the draft to be completed, when it cannot be submitted as it stands. */
  onEdit: (id: string) => void;
}) {
  const can = useCan("MOD-51");
  const toast = useToast();
  const [entryDate, setEntryDate] = React.useState(fin.today());
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  /** The client's tax number, typed here because it is not on record. */
  const [niu, setNiu] = React.useState("");
  const [niuRead, setNiuRead] = React.useState(false);
  /** Billed on another invoice after this window opened: said when it is submitted. */
  const [billedSince, setBilledSince] = React.useState<Difference[] | null>(null);
  /** What opening each bill found as it was submitted: a damaged file, a password. */
  const [refusedBills, setRefusedBills] = React.useState<PackageBlocker[] | null>(null);

  React.useEffect(() => {
    if (!invoice) return;
    // Sent back by its approver, it keeps the date it was submitted with.
    setEntryDate(String(invoice.issued_on || "") || fin.today());
    setError(null);
    setBilledSince(null);
    setRefusedBills(null);
    setNiu("");
    setNiuRead(false);
  }, [invoice]);

  const id = invoice
    ? String(invoice.invoice_id ?? invoice.final_invoice_id ?? invoice.id ?? "")
    : "";
  const [totals, setTotals] = React.useState<Awaited<
    ReturnType<typeof fin.getInvoiceTotals>
  > | null>(null);
  // Known before anyone is asked to approve it. While the figures load, or when
  // they cannot be read, the server still refuses an incomplete invoice.
  const needs = stillNeeds(billedSince ? { ...totals, billed_again: billedSince as fin.BilledAgain[] } : totals, STILL_NEEDS);
  const figures = totals?.totals;
  const books = totals?.books ?? null;
  const noTaxNumber = totals?.tax_number_missing ?? null;
  const niuError = noTaxNumber && taxNumberError(noTaxNumber, niu);
  const { pack } = useInvoiceBills(id || null);
  const billsLack = refusedBills ?? pack?.blockers ?? [];
  const canSubmit = !!id && !!entryDate && needs.length === 0 && billsLack.length === 0 && !books && !busy;
  React.useEffect(() => {
    if (!id) {
      setTotals(null);
      return;
    }
    let live = true;
    setError(null);
    fin
      .getInvoiceTotals(id, entryDate)
      .then((tt) => {
        if (live) setTotals(tt);
      })
      .catch((e) => {
        if (!live) return;
        // Why there are no figures is why it would be refused: a charge with no Sale rule.
        setTotals(null);
        setError(chargeRefusal(e));
      });
    return () => {
      live = false;
    };
  }, [id, entryDate]);

  async function submit() {
    setNiuRead(true);
    if (niuError) return;
    setBusy(true);
    setError(null);
    try {
      if (noTaxNumber && niu.trim()) {
        toast.success(await saveTaxNumber(noTaxNumber, niu));
        // Given now: it is not asked for again if the invoice itself is refused.
        setNiu("");
        setTotals((shown) => shown && { ...shown, tax_number_missing: null });
      }
      await fin.submitInvoice(id, { entry_date: entryDate });
      onSubmitted();
      onClose();
    } catch (e) {
      const refused = refusedLines(e);
      const bills = billsRefused(e);
      if (refused?.violations.length) setBilledSince(refused.violations);
      else if (bills) setRefusedBills(bills);
      else setError(chargeRefusal(e));
    } finally {
      setBusy(false);
    }
  }

  if (!can("edit")) return null;

  return (
    <Modal
      open={!!invoice}
      onClose={onClose}
      title={tr("Submit Invoice")}
      description={tr("Its supporting bills go to the approver with it. Once approved, the invoice is numbered and posted, and the advances paid on its file are deducted.")}
    >
      <div className="space-y-4">
        <Field
          label={tr("Invoice Date")}
          about={tr("It dates the invoice, its entry in the books and its due date, whenever it is approved.")}
          required
          className="sm:max-w-xs"
        >
          <DateField
            value={entryDate}
            onChange={setEntryDate}
          />
        </Field>
        {books && <BooksDayNotice books={books} onUse={setEntryDate} />}
        <NotReady title={tr("This invoice is not ready to submit")} needs={needs} onEdit={() => onEdit(id)} />
        <BillsNotReady invoiceId={id} blockers={billsLack} />
        {noTaxNumber && (
          <ClientTaxNumberField
            missing={noTaxNumber}
            value={niu}
            error={(niuRead && niuError) || undefined}
            onChange={(typed) => {
              setNiu(typed);
              setNiuRead(false);
            }}
            onLeave={() => setNiuRead(true)}
          />
        )}
        {totals?.by_price && totals.by_price.length > 0 && (
          <Callout tone="info" title={tr("Check Against the Quotation")}>
            {totals.by_price.map((l) => (
              <p key={l.line_no}>{tv("“{{line}}” bills “{{quoted}}” of the quotation. Only their price is the same.", { line: l.label, quoted: l.quoted_as })}</p>
            ))}
          </Callout>
        )}
        {totals && figures && (
          <PostingFigures totals={figures}>
            {totals.advance_applied > 0 && (
              <>
                {/* Each deposit it takes off, as its paper will list them (BIL-02). */}
                {totals.deposits?.length ? (
                  totals.deposits.map((d) => <Figure key={d.advance_id ?? d.receipt_id} label={takenOff(d)} value={d.amount} less />)
                ) : (
                  <Figure label={tr("Advance to deduct")} value={totals.advance_applied} less />
                )}
                {!!totals.advance_vat && <Figure label={tr("Of which VAT already declared")} value={totals.advance_vat} />}
                <Figure label={tr("Still to Pay")} value={totals.net_due} strong />
              </>
            )}
          </PostingFigures>
        )}
        {error && <ErrorState message={error} />}
        <div className="flex justify-end gap-2 pt-2">
          <Button variant="outline" onClick={onClose} disabled={busy}>
            {tr("Cancel")}
          </Button>
          <Button onClick={submit} loading={busy} disabled={!canSubmit}>
            {tr("Submit Invoice")}
          </Button>
        </div>
      </div>
    </Modal>
  );
}

export function InvoiceEditForm({
  invoiceId,
  onClose,
  onSaved,
}: {
  invoiceId: string | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const open = !!invoiceId;
  const can = useCan("MOD-51");
  const { opts: clients } = useOptions(fin.loadClients, open);
  const check = useQuotationCheck();
  const { clear } = check;
  const decimals = useDecimalsOf()(CCY);
  // Read when the draft arrives, so that a table of currencies arriving later does not undo what was typed.
  const decimalsRef = React.useRef(decimals);
  decimalsRef.current = decimals;

  const [clientId, setClientId] = React.useState("");
  /** The draft held a client when it opened. A client can then be swapped for
   *  another but never removed, so "No client" is not offered: an invoice
   *  that has been billed to someone does not go back to billing nobody. */
  const [hadClient, setHadClient] = React.useState(false);
  // It also pre-fills the finder's equipment step from the file's own boxes.
  const [dossierId, setDossierId] = React.useState("");
  /** The draft held a file when it opened. An invoice does not move from one
   *  file to another here; one that has none can be given the file it bills. */
  const [hadFile, setHadFile] = React.useState(false);
  const [fileClient, setFileClient] = React.useState<fin.Option | null>(null);
  const [entityId, setEntityId] = React.useState("");
  const [lines, setLines] = React.useState<InvoiceLine[]>([blankInvLine()]);
  const vat = useInvoiceVat(entityId, open);
  const [loading, setLoading] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!invoiceId) return;
    let live = true;
    setLoading(true);
    setError(null);
    clear();
    fin
      .getInvoice(invoiceId)
      .then((inv) => {
        if (!live) return;
        setEntityId(inv.entity_id ? String(inv.entity_id) : "");
        setClientId(inv.client_id ? String(inv.client_id) : "");
        setHadClient(Boolean(inv.client_id));
        setDossierId(inv.dossier_id ? String(inv.dossier_id) : "");
        setHadFile(Boolean(inv.dossier_id));
        setFileClient(null);
        const ls = (inv.lines || []).map((l) => ({
          dictionary_item_id: l.dictionary_item_id
            ? String(l.dictionary_item_id)
            : "",
          // The UNIT price and the quantity, read back as stored — not the
          // extended line_ht, which a re-save turned into one unit at the total.
          qty: l.qty !== undefined && l.qty !== null ? String(Number(l.qty)) : "1",
          amount:
            l.unit_price !== undefined && l.unit_price !== null
              ? String(Number(l.unit_price))
              : l.line_ht !== undefined && l.line_ht !== null
                ? String(l.line_ht)
                : "",
          is_disbursement: !!l.is_disbursement,
          ...(l.is_disbursement ? storedSupplierVat(l.supplier_vat_amount, { qty: l.qty ?? 1, unit_cost: l.unit_price }, decimalsRef.current) : NO_SUPPLIER_VAT),
          // In the reader's language, as the quotation shows it.
          label: lineName(l),
          // Read back so a re-save does not silently strip the equipment tag
          // off every line on the draft.
          container_type_ref_id: l.container_type_ref_id
            ? String(l.container_type_ref_id)
            : undefined,
          container_type_label: boxName(l) || undefined,
          client_heading: l.client_heading ? String(l.client_heading) : null,
          tax_code_id: l.tax_code_id ? String(l.tax_code_id) : typeof l.vat_reason === "string" ? null : undefined,
          vat_reason: l.vat_reason,
          sale_tax_code_id: l.sale_tax_code_id,
          sale_tax_rate_percent: l.sale_tax_rate_percent,
          line_ht: l.line_ht,
        }));
        setLines(ls.length ? ls : [blankInvLine()]);
      })
      .catch((e) => live && setError(errMsg(e)))
      .finally(() => live && setLoading(false));
    return () => {
      live = false;
    };
  }, [invoiceId, clear]);

  async function submit() {
    if (!invoiceId) return;
    const missing = lineWithoutCharge(lines);
    if (missing) return setError(missing);
    setBusy(true);
    setError(null);
    try {
      await fin.updateInvoiceDraft(invoiceId, {
        client_id: clientId || undefined,
        dossier_id: (!hadFile && dossierId) || undefined,
        lines: billed(lines).map(payloadOf),
        ...check.override,
      });
      onSaved();
      onClose();
    } catch (e) {
      if (!check.takes(e)) setError(chargeRefusal(e));
    } finally {
      setBusy(false);
    }
  }

  if (!can("edit")) return null;

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={tr("Edit Invoice Draft")}
      description={tr("Only a draft can be changed. A posted invoice is corrected with a credit note.")}
      size="xl"
    >
      {loading || !vat.ready ? (
        <LoadingRow label={tr("Loading invoice…")} />
      ) : (
        <div className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={tr("Client")}>
              <Select
                value={clientId}
                onChange={(e) => setClientId(e.target.value)}
              >
                {!hadClient && <option value="">{tr("No client")}</option>}
                {withChosen(clients, fileClient).map((o) => (
                  <option key={o.id} value={o.id}>
                    {optionLabel(o)}
                  </option>
                ))}
              </Select>
            </Field>
            <OperationsFilePicker
              about={tr("The invoice takes the file's service, and the advances paid on it are deducted.")}
              value={dossierId || null}
              onSelect={(picked, file) => {
                setDossierId(picked.dossier_id);
                if (!clientId && file.client_id) {
                  setFileClient({ id: String(file.client_id), label: String(picked.client_name || "") });
                  setClientId(String(file.client_id));
                }
              }}
              onClear={hadFile ? undefined : () => setDossierId("")}
            />
          </div>

          <InvoiceLineRows lines={lines} setLines={setLines} dossierId={dossierId || null} invoiceId={invoiceId} vat={vat} />

          <OffQuotation check={check} />
          {error && <ErrorState message={error} />}

          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={onClose} disabled={busy}>
              {tr("Cancel")}
            </Button>
            <Button onClick={submit} loading={busy} disabled={busy}>
              {tr("Save Changes")}
            </Button>
          </div>
        </div>
      )}
    </Modal>
  );
}
