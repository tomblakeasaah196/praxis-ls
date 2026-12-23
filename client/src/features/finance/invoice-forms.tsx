/**
 * Final-invoice write forms: create draft, submit for approval, edit a draft.
 *
 * Split out of `features/finance/pages.tsx` in Phase 3 (audit F7).
 */
import * as React from "react";
import { OperationsFilePicker } from "@/components/operations/file-picker";
import { tr, tv } from "@/lib/i18n";
import { amount, money } from "@/lib/format";
import { ApiError } from "@/lib/api-client";
import { errMsg } from "@/lib/use-resource";
import { LoadingRow, ErrorState } from "@/components/ui/states";
import { DateField } from "@/components/ui/date-field";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Modal, Field, Select } from "@/components/ui/modal";
import * as fin from "@/lib/finance-api";
import type { InvoiceLineInput } from "@/lib/finance-api";
import {
  useOptions,
  optionLabel,
  expandInvLines,
  type InvLine,
  blankInvLine,
} from "./shared";
import { DictLineCell } from "./line-picker";
import { useCan } from "@/lib/route-access";

/**
 * A line as both forms send it: the quantity and the UNIT price, which the
 * server extends. Sending one `amount` made every line one unit at its extended
 * total: 40 x 2,000,000 saved again as 1 x 80,000,000.
 */
const payloadOf = (l: InvLine): InvoiceLineInput => ({
  dictionary_item_id: l.dictionary_item_id,
  qty: Number(l.qty) > 0 ? Number(l.qty) : 1,
  unit_price: Number(l.amount),
  is_disbursement: l.is_disbursement || undefined,
  label: l.label || undefined,
  container_type_ref_id: l.container_type_ref_id || null,
  client_heading: l.client_heading || null,
  ...(l.tax_code_id && !l.is_disbursement ? { tax_code_id: l.tax_code_id } : {}),
});

const billed = (lines: InvLine[]) => lines.filter((l) => l.dictionary_item_id && Number(l.amount) > 0);

/**
 * A line with an amount and no charge, as Sales may type one on a quotation. It
 * cannot be posted without one, and it is asked for by name: it used to be left
 * out of the save, so the client was billed less and nobody was told.
 */
function lineWithoutCharge(lines: InvLine[]): string | null {
  const at = lines.findIndex((l) => !l.dictionary_item_id && Number(l.amount) > 0);
  if (at < 0) return null;
  const named = lines[at].label.trim();
  return named
    ? tv("Pick the charge for “{{line}}”, or remove that line.", { line: named })
    : tv("Pick the charge for line {{n}}, or remove that line.", { n: at + 1 });
}

/** One line the accepted quotation does not cover, as the server reports it. */
type Difference = { line_no?: number; label?: string; code?: string; quoted?: number | string; billed?: number | string };
type Refusal = { number: string | null; differences: Difference[] };

const REASON_MIN = 10;

/**
 * An invoice is checked against the quotation its client accepted. The server
 * refuses lines that quotation does not cover; this keeps what it said, and the
 * reason somebody who approves invoices may save them with.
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
    if (!(e instanceof ApiError) || (e.code !== "NOT_PRICED_BY_QUOTATION" && e.code !== "NO_ACCEPTED_QUOTATION")) return false;
    const said = (e.fields || {}) as unknown as { doc_number?: string | null; violations?: Difference[] };
    setRefusal({ number: said.doc_number || null, differences: Array.isArray(said.violations) ? said.violations : [] });
    return true;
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
    return tv("{{line}}: quoted at {{quoted}}, billed at {{billed}}", { line, quoted: money(d.quoted), billed: money(d.billed) });
  }
  if (d.code === "NATURE_MISMATCH") {
    return d.quoted === "disbursement"
      ? tv("{{line}}: quoted as a disbursement, billed as a service", { line })
      : tv("{{line}}: quoted as a service, billed as a disbursement", { line });
  }
  return d.code === "NO_PRICE" ? tv("{{line}}: no price", { line }) : tv("{{line}}: not on the quotation", { line });
}

function OffQuotation({ check, approves }: { check: ReturnType<typeof useQuotationCheck>; approves: boolean }) {
  const { refusal, reason, setReason } = check;
  if (!refusal) return null;
  return (
    <Callout
      tone="warn"
      title={
        refusal.number
          ? tv("This invoice differs from quotation {{number}}, which the client accepted", { number: refusal.number })
          : tr("This operations file has no accepted quotation")
      }
    >
      {refusal.differences.length > 0 && (
        <ul className="list-disc space-y-0.5 pl-4">
          {refusal.differences.map((d, i) => (
            <li key={`${d.line_no ?? i}-${d.code ?? ""}`}>{differenceText(d)}</li>
          ))}
        </ul>
      )}
      {approves ? (
        <Field
          label={tr("Reason for the Difference")}
          about={tr("Whoever approves the invoice reads it. At least 10 characters.")}
          required
          className="mt-3"
        >
          <Textarea rows={2} maxLength={2000} value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
      ) : (
        <p className="mt-2">{tr("Correct it, or ask someone who approves invoices to save it with a reason.")}</p>
      )}
    </Callout>
  );
}

/**
 * The lines both forms edit. On a phone the charge has a row of its own, with
 * the figures under it: side by side, its name was squeezed out of sight.
 */
function InvoiceLineRows({ lines, setLines, dossierId }: {
  lines: InvLine[];
  setLines: React.Dispatch<React.SetStateAction<InvLine[]>>;
  /** What pre-fills the finder's equipment step, from the file's own boxes. */
  dossierId: string | null;
}) {
  const setLine = (i: number, patch: Partial<InvLine>) =>
    setLines((ls) => ls.map((l, idx) => (idx === i ? { ...l, ...patch } : l)));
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
          className="grid grid-cols-[5rem_minmax(0,1fr)_auto] items-start gap-2 border-t border-border pt-2 sm:grid-cols-[minmax(0,1fr)_5rem_8rem_auto_auto] sm:border-t-0 sm:pt-0"
        >
          <div className="order-1 col-span-2 min-w-0 sm:order-none sm:col-span-1">
            <DictLineCell
              line={l}
              index={i}
              dossierId={dossierId}
              // Another charge brings its own box, and its own VAT.
              onPick={(id, label) =>
                setLine(i, {
                  dictionary_item_id: id,
                  label,
                  container_type_ref_id: undefined,
                  container_type_label: undefined,
                  tax_code_id: null,
                })
              }
              onPickMulti={(id, label, _hit, picks) => setLines((ls) => expandInvLines(ls, i, id, label, picks))}
            />
          </div>
          <Input
            type="number"
            min="0"
            step="any"
            className="num order-3 text-right sm:order-none"
            placeholder={tr("Qty")}
            aria-label={tv("Quantity, line {{n}}", { n: i + 1 })}
            value={l.qty ?? "1"}
            onChange={(e) => setLine(i, { qty: e.target.value })}
          />
          <Input
            type="number"
            min="0"
            step="0.01"
            className="num order-3 text-right sm:order-none"
            placeholder={tr("Unit price")}
            aria-label={tv("Unit price, line {{n}}", { n: i + 1 })}
            value={l.amount}
            onChange={(e) => setLine(i, { amount: e.target.value })}
          />
          <label className="order-3 flex h-10 items-center gap-1.5 whitespace-nowrap text-xs text-muted-foreground sm:order-none">
            <input
              type="checkbox"
              checked={l.is_disbursement}
              onChange={(e) => setLine(i, { is_disbursement: e.target.checked })}
            />
            {tr("Disbursement")}
          </label>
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
        </div>
      ))}
    </div>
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
  const [dossierId, setDossierId] = React.useState("");
  const [lines, setLines] = React.useState<InvLine[]>([blankInvLine()]);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const check = useQuotationCheck();
  const { clear } = check;

  React.useEffect(() => {
    if (!open) return;
    setEntityId("");
    setClientId("");
    setDossierId("");
    setLines([blankInvLine()]);
    setError(null);
    clear();
  }, [open, clear]);

  const canSubmit = !!entityId && !busy;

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
      if (!check.takes(e)) setError(errMsg(e));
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
              {clients.map((o) => (
                <option key={o.id} value={o.id}>
                  {optionLabel(o)}
                </option>
              ))}
            </Select>
          </Field>
          <OperationsFilePicker
            label={tr("Operations file")}
            hint={tr("The invoice takes the file's service, and the advances paid on it are deducted.")}
            value={dossierId || null}
            onSelect={(picked) => setDossierId(picked.dossier_id)}
            onClear={() => setDossierId("")}
          />
        </div>

        <InvoiceLineRows lines={lines} setLines={setLines} dossierId={dossierId || null} />

        <OffQuotation check={check} approves={can("approve")} />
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

export function InvoiceSubmitForm({
  invoice,
  onClose,
  onSubmitted,
}: {
  invoice: Record<string, unknown> | null;
  onClose: () => void;
  onSubmitted: () => void;
}) {
  const can = useCan("MOD-51");
  const [entryDate, setEntryDate] = React.useState(fin.today());
  const [sourceRef, setSourceRef] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!invoice) return;
    setEntryDate(fin.today());
    setSourceRef(String(invoice.doc_number ?? invoice.ref ?? ""));
    setError(null);
  }, [invoice]);

  const id = invoice
    ? String(invoice.invoice_id ?? invoice.final_invoice_id ?? invoice.id ?? "")
    : "";
  const canSubmit = !!id && !!entryDate && !!sourceRef && !busy;
  const [totals, setTotals] = React.useState<Awaited<
    ReturnType<typeof fin.getInvoiceTotals>
  > | null>(null);
  React.useEffect(() => {
    if (!id) {
      setTotals(null);
      return;
    }
    let live = true;
    fin
      .getInvoiceTotals(id, entryDate)
      .then((tt) => {
        if (live) setTotals(tt);
      })
      .catch(() => {
        if (live) setTotals(null);
      });
    return () => {
      live = false;
    };
  }, [id, entryDate]);

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      await fin.submitInvoice(id, {
        entry_date: entryDate,
        source_doc_ref: sourceRef,
      });
      onSubmitted();
      onClose();
    } catch (e) {
      setError(errMsg(e));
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
      description={tr("Once approved, the invoice is numbered and posted, and the advances paid on its file are deducted.")}
    >
      <div className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={tr("Posting Date")} required>
            <DateField
              value={entryDate}
              onChange={setEntryDate}
            />
          </Field>
          <Field label={tr("Source Document Ref")} required>
            <Input
              value={sourceRef}
              onChange={(e) => setSourceRef(e.target.value)}
              placeholder="INV-2026-0001"
            />
          </Field>
        </div>
        {totals && (
          <div className="rounded-lg border border-border bg-card/40 p-3 text-sm">
            <div className="micro mb-2 uppercase tracking-wide">
              {tr("Before posting")}
            </div>
            <div className="grid grid-cols-2 gap-y-1">
              <span className="text-muted-foreground">{tr("Services (HT)")}</span>
              <span className="num text-right">
                {amount(totals.totals.subtotal_ht)}
              </span>
              <span className="text-muted-foreground">
                {tr("Disbursements")}
              </span>
              <span className="num text-right">
                {amount(totals.totals.disbursement_total)}
              </span>
              <span className="text-muted-foreground">{tr("VAT")}</span>
              <span className="num text-right">
                {amount(totals.totals.tax_total)}
              </span>
              <span className="font-medium text-foreground">{tr("Total TTC")}</span>
              <span className="num text-right font-medium text-primary-ink">
                {amount(totals.totals.total)}
              </span>
              {totals.advance_open > 0 && (
                <>
                  <span className="text-muted-foreground">
                    {tr("Advance to deduct")}
                  </span>
                  <span className="num text-right">
                    −{amount(totals.advance_open)}
                  </span>
                </>
              )}
            </div>
          </div>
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

  const [clientId, setClientId] = React.useState("");
  /** The draft held a client when it opened. A client can then be swapped for
   *  another but never removed, so "No client" is not offered: an invoice
   *  that has been billed to someone does not go back to billing nobody. */
  const [hadClient, setHadClient] = React.useState(false);
  // Read-only here (the edit form does not move an invoice between files), but
  // it is what pre-fills the finder's equipment step from the dossier's boxes.
  const [dossierId, setDossierId] = React.useState("");
  const [lines, setLines] = React.useState<InvLine[]>([blankInvLine()]);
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
        setClientId(inv.client_id ? String(inv.client_id) : "");
        setHadClient(Boolean(inv.client_id));
        setDossierId(inv.dossier_id ? String(inv.dossier_id) : "");
        const ls = (inv.lines || []).map((l) => ({
          dictionary_item_id: l.dictionary_item_id
            ? String(l.dictionary_item_id)
            : "",
          // The UNIT price and the quantity, read back as stored — not the
          // extended line_ht, which a re-save turned into one unit at the total.
          qty: l.qty !== undefined && l.qty !== null ? String(Number(l.qty)) : "1",
          amount:
            l.unit_price !== undefined && l.unit_price !== null
              ? String(l.unit_price)
              : l.line_ht !== undefined && l.line_ht !== null
                ? String(l.line_ht)
                : "",
          is_disbursement: !!l.is_disbursement,
          label: l.label ? String(l.label) : "",
          // Read back so a re-save does not silently strip the equipment tag
          // off every line on the draft.
          container_type_ref_id: l.container_type_ref_id
            ? String(l.container_type_ref_id)
            : undefined,
          container_type_label:
            l.container_type_en ||
            l.container_type_fr ||
            l.container_type_code ||
            undefined,
          client_heading: l.client_heading ? String(l.client_heading) : null,
          tax_code_id: l.tax_code_id ? String(l.tax_code_id) : null,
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
        lines: billed(lines).map(payloadOf),
        ...check.override,
      });
      onSaved();
      onClose();
    } catch (e) {
      if (!check.takes(e)) setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={tr("Edit Invoice Draft")}
      description={tr("Only a draft can be changed. A posted invoice is corrected with a credit note.")}
      size="xl"
    >
      {loading ? (
        <LoadingRow label={tr("Loading invoice…")} />
      ) : (
        <div className="space-y-4">
          <Field label={tr("Client")} className="sm:max-w-sm">
            <Select
              value={clientId}
              onChange={(e) => setClientId(e.target.value)}
            >
              {!hadClient && <option value="">{tr("No client")}</option>}
              {clients.map((o) => (
                <option key={o.id} value={o.id}>
                  {optionLabel(o)}
                </option>
              ))}
            </Select>
          </Field>

          <InvoiceLineRows lines={lines} setLines={setLines} dossierId={dossierId || null} />

          <OffQuotation check={check} approves={can("approve")} />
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
