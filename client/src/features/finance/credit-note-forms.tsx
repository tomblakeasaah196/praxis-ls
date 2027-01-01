/**
 * Credit-note write surfaces: line editor, create, edit and post.
 *
 * Split from `./credit-notes` in Phase 3 (audit F7) so neither file carries a
 * screen and its four forms at once.
 *
 * A note starts from the invoice it credits: that invoice says which client and
 * which operations file it is for (E2E-77), and hands over its lines to be
 * lowered or removed. A note against no invoice names its client itself.
 */
import * as React from "react";
import { tr, tv } from "@/lib/i18n";
import { boxName } from "@/lib/container-types";
import { lineName } from "@/lib/dict-label";
import { dateFmt, money } from "@/lib/format";
import { creditAbove, creditRefusal } from "@/lib/charge-refusal";
import { useDecimalsOf } from "@/lib/use-base-currency";
import { errMsg } from "@/lib/use-resource";
import { BooksDayNotice } from "@/components/books-day";
import { LoadingRow, ErrorState } from "@/components/ui/states";
import { DateField } from "@/components/ui/date-field";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { Input } from "@/components/ui/input";
import { AmountInput } from "@/components/amount-input";
import { Modal, Field } from "@/components/ui/modal";
import { SearchSelect, type Row } from "@/components/ui/search-select";
import { OperationsFilePicker } from "@/components/operations/file-picker";
import * as fin from "@/lib/finance-api";
import type { CreditNote, CreditNoteLineInput } from "@/lib/finance-api";
import { expandInvLines, type InvLine, blankInvLine, useOptions } from "./shared";
import { DictLineCell } from "./line-picker";
import { Figure, NotReady, PostingFigures } from "./before-posting";
import { stillNeeds } from "./still-needs";
import { useCan } from "@/lib/route-access";
import { useToast } from "@/components/ui/toast";

const text = (v: unknown) => (v === null || v === undefined ? "" : String(v));

/* ── the invoice a note credits ─────────────────────────────────────────── */

/** What the form needs to know of it. What is left to pay is missing on a note opened to be edited. */
type Credited = {
  id: string;
  number: string;
  entityId: string;
  clientId: string;
  clientName: string;
  dossierId: string;
  dossierRef: string;
  total?: number | string | null;
  credited?: number | string | null;
  owed?: number | string | null;
};

const invoiceKey = (r: Row) => text(r.invoice_id);
/** The three things the server searches, so what it finds is never narrowed away here. */
const invoiceLabel = (r: Row) => [text(r.doc_number), text(r.client_name), text(r.dossier_ref)].filter(Boolean).join(" · ");
const invoiceRow = (r: Row) => (
  <span className="flex items-baseline justify-between gap-3">
    <span className="min-w-0 truncate">{invoiceLabel(r)}</span>
    <span className="num shrink-0 text-xs text-muted-foreground">
      {dateFmt(text(r.invoice_date) || null)} · {money(r.total_ttc as number | string | null)}
    </span>
  </span>
);

const creditedFrom = (r: Row): Credited => ({
  id: text(r.invoice_id),
  number: text(r.doc_number),
  entityId: text(r.entity_id),
  clientId: text(r.client_id),
  clientName: text(r.client_name),
  dossierId: text(r.dossier_id),
  dossierRef: text(r.dossier_ref),
  total: r.total_ttc as number | string | null,
  credited: r.credited as number | string | null,
  owed: r.owed as number | string | null,
});

function InvoiceToCredit({ value, onPick }: { value: Credited | null; onPick: (picked: Credited) => void }) {
  const credited = Number(value?.credited) || 0;
  const facts = value
    ? [
        { label: tr("Client"), value: value.clientName },
        { label: tr("Operations File"), value: value.dossierRef },
        { label: tr("Invoice Total"), value: value.total == null ? "" : money(value.total) },
        // Said once something was credited: until then it is the whole invoice.
        { label: tr("Left to Credit"), value: credited > 0 ? money(Math.max(Number(value.total) - credited, 0)) : "" },
        { label: tr("Still to Pay"), value: value.owed == null ? "" : money(value.owed) },
      ].filter((f) => f.value)
    : [];
  return (
    <div className="space-y-2">
      <Field
        label={tr("Invoice to Credit")}
        about={tr("The credit note goes to that invoice's client and operations file, and comes off what is left to pay on it.")}
      >
        <SearchSelect
          path="/final-invoices?posted=1"
          label={tr("Invoice to Credit")}
          value={value ? value.number : null}
          placeholder={tr("Search by number, client or file…")}
          getKey={invoiceKey}
          getLabel={invoiceLabel}
          renderRow={invoiceRow}
          onSelect={(r) => onPick(creditedFrom(r))}
        />
      </Field>
      {facts.length > 0 && (
        <dl className="grid grid-cols-2 gap-x-4 gap-y-2 rounded-lg border border-border px-3.5 py-2.5 text-sm sm:grid-cols-4">
          {facts.map((f) => (
            <div key={f.label} className="min-w-0">
              <dt className="micro">{f.label}</dt>
              <dd className="break-words font-medium text-foreground">{f.value}</dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  );
}

/* ── lines ──────────────────────────────────────────────────────────────── */

function cnPayloadLines(lines: InvLine[]): CreditNoteLineInput[] {
  return lines
    .filter((l) => l.label.trim() && Number(l.amount) >= 0 && l.amount !== "")
    .map((l) => ({
      label: l.label.trim(),
      amount: Number(l.amount),
      dictionary_item_id: l.dictionary_item_id || undefined,
      is_disbursement: l.is_disbursement || undefined,
      container_type_ref_id: l.container_type_ref_id || null,
    }));
}

/** An invoice's or a note's stored lines as this editor holds them: one amount each, the line's total. */
const linesOf = (stored: fin.CreditNoteDetail["lines"]): InvLine[] =>
  (stored || []).map((l) => ({
    dictionary_item_id: text(l.dictionary_item_id),
    // "40000", not the "40000.00" the database answers.
    amount: l.amount == null && l.line_ht == null ? "" : String(Number(l.amount ?? l.line_ht)),
    is_disbursement: !!l.is_disbursement,
    label: lineName(l),
    // Read back so re-saving a draft does not strip the equipment tag.
    container_type_ref_id: l.container_type_ref_id ? String(l.container_type_ref_id) : undefined,
    container_type_label: boxName(l) || undefined,
  }));

/**
 * The lines, and who wrote them. Choosing the invoice fills them from it;
 * lines somebody typed or changed are never replaced.
 */
function useNoteLines() {
  const [lines, set] = React.useState<InvLine[]>([blankInvLine()]);
  const typed = React.useRef(false);
  const put = (next: InvLine[]) => set(next.length ? next : [blankInvLine()]);
  const setLines = React.useCallback<React.Dispatch<React.SetStateAction<InvLine[]>>>((next) => {
    typed.current = true;
    set(next);
  }, []);
  /** Start over: with a saved note's own lines, or with a blank one. */
  const reset = React.useCallback((saved: InvLine[] = []) => {
    typed.current = saved.length > 0;
    put(saved);
  }, []);
  const fillFrom = React.useCallback(async (invoiceId: string) => {
    if (typed.current) return;
    const invoice = await fin.getInvoice(invoiceId);
    if (!typed.current) put(linesOf(invoice.lines));
  }, []);
  return { lines, setLines, reset, fillFrom };
}

function CreditNoteLines({
  lines,
  setLines,
  dossierId,
}: {
  lines: InvLine[];
  setLines: React.Dispatch<React.SetStateAction<InvLine[]>>;
  dossierId?: string | null;
}) {
  const decimals = useDecimalsOf()("XAF");
  const setLine = (i: number, patch: Partial<InvLine>) =>
    setLines((ls) => ls.map((l, idx) => (idx === i ? { ...l, ...patch } : l)));
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <span className="text-sm font-medium">{tr("Lines")}</span>
        {/* @access:open adds a blank line on screen; the note is written by the form's own button, which asks. */}
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => setLines((ls) => [...ls, blankInvLine()])}
        >
          {tr("Add Line")}
        </Button>
      </div>
      {lines.map((l, i) => (
        <div
          key={i}
          className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-2 border-t border-border pt-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_8rem_auto] sm:border-t-0 sm:pt-0"
        >
          <Input
            className="order-3 col-span-2 sm:order-none sm:col-span-1"
            placeholder={tr("What is credited")}
            aria-label={tv("Description, line {{n}}", { n: i + 1 })}
            value={l.label}
            onChange={(e) => setLine(i, { label: e.target.value })}
          />
          {/* Picking a charge fills the label too: it is required here, and the
              catalogue's own wording is the one that keeps grouping honest. */}
          <div className="order-1 min-w-0 sm:order-none">
            <DictLineCell
              line={l}
              index={i}
              dossierId={dossierId}
              onPick={(id, label, hit) =>
                setLine(i, {
                  dictionary_item_id: id,
                  label: label || l.label,
                  // The charge says whether it was paid for the client.
                  is_disbursement: hit?.is_disbursement ?? false,
                  container_type_ref_id: undefined,
                  container_type_label: undefined,
                })
              }
              onPickMulti={(id, label, hit, picks) =>
                setLines((ls) => expandInvLines(ls, i, id, label, picks, hit.is_disbursement === true, decimals))
              }
            />
          </div>
          <AmountInput
            className="num order-4 col-span-2 text-right sm:order-none sm:col-span-1"
            placeholder={tr("Amount")}
            aria-label={tv("Amount, line {{n}}", { n: i + 1 })}
            decimals={decimals}
            value={l.amount}
            onChange={(amount) => setLine(i, { amount })}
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
        </div>
      ))}
    </div>
  );
}

/* ── who it is for, when it credits no invoice ──────────────────────────── */

const entityKey = (r: Row) => text(r.entity_id);
const entityName = (r: Row) => text(r.legal_name) || text(r.code);
const clientKey = (r: Row) => text(r.client_id);
const clientName = (r: Row) => text(r.name);

type Picked = { id: string; label: string };
const NOBODY: Picked = { id: "", label: "" };

function PartyFields({
  entity,
  onEntity,
  client,
  onClient,
  dossierId,
  onDossier,
}: {
  /** Left out when the note already has its entity, which does not change. */
  entity?: Picked;
  onEntity?: (picked: Picked) => void;
  client: Picked;
  onClient: (picked: Picked) => void;
  dossierId: string;
  onDossier: (id: string) => void;
}) {
  const { opts: companies } = useOptions(fin.loadEntities, !!onEntity);
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      {entity && onEntity && (
        <Field label={tr("Entity")} required>
          <SearchSelect
            path="/entities"
            label={tr("Entity")}
            value={entity.label || null}
            placeholder={tr("Search entities…")}
            getKey={entityKey}
            getLabel={entityName}
            onSelect={(r) => onEntity({ id: entityKey(r), label: entityName(r) })}
          />
        </Field>
      )}
      <Field label={tr("Client")} required>
        <SearchSelect
          path="/clients"
          label={tr("Client")}
          value={client.label || null}
          placeholder={tr("Search clients…")}
          getKey={clientKey}
          getLabel={clientName}
          onSelect={(r) => onClient({ id: clientKey(r), label: clientName(r) })}
        />
      </Field>
      <OperationsFilePicker
        about={tr("Every credit note is recorded on the file it is for.")}
        value={dossierId || null}
        onSelect={(picked, file) => {
          onDossier(picked.dossier_id);
          // The file says whose it is: its client, and the company that works on it.
          if (file.client_id) onClient({ id: String(file.client_id), label: text(picked.client_name) });
          const company = companies.find((o) => o.id === String(file.entity_id));
          if (company) onEntity?.({ id: company.id, label: company.label });
        }}
        onClear={() => onDossier("")}
      />
    </div>
  );
}

/* ── create ─────────────────────────────────────────────────────────────── */

export function CreditNoteCreateForm({
  open,
  onClose,
  onCreated,
}: {
  open: boolean;
  onClose: () => void;
  /** Opens the note just made. */
  onCreated: (saved: fin.CreditNote) => void;
}) {
  const can = useCan("MOD-51");
  const [invoice, setInvoice] = React.useState<Credited | null>(null);
  const [entity, setEntity] = React.useState<Picked>(NOBODY);
  const [client, setClient] = React.useState<Picked>(NOBODY);
  const [dossierId, setDossierId] = React.useState("");
  const { lines, setLines, reset, fillFrom } = useNoteLines();
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!open) return;
    setInvoice(null);
    setEntity(NOBODY);
    setClient(NOBODY);
    setDossierId("");
    reset();
    setError(null);
  }, [open, reset]);

  const canSubmit = (!!invoice || (!!entity.id && !!client.id)) && !busy;

  function pick(picked: Credited) {
    setInvoice(picked);
    setError(null);
    fillFrom(picked.id).catch((e) => setError(errMsg(e)));
  }

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      const payloadLines = cnPayloadLines(lines);
      const saved = await fin.createCreditNote({
        ...(invoice
          ? { entity_id: invoice.entityId, reverses_invoice_id: invoice.id }
          : { entity_id: entity.id, client_id: client.id, dossier_id: dossierId || undefined }),
        lines: payloadLines.length ? payloadLines : undefined,
      });
      onCreated(saved);
      onClose();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  if (!can("create")) return null;

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={tr("New Credit Note")}
      description={tr("Choose the invoice, then lower or remove the lines that stay billed.")}
      size="xl"
    >
      <div className="space-y-4">
        <InvoiceToCredit value={invoice} onPick={pick} />
        {!invoice && (
          <PartyFields
            entity={entity}
            onEntity={setEntity}
            client={client}
            onClient={setClient}
            dossierId={dossierId}
            onDossier={setDossierId}
          />
        )}

        <CreditNoteLines
          lines={lines}
          setLines={setLines}
          dossierId={(invoice ? invoice.dossierId : dossierId) || null}
        />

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

/* ── edit ───────────────────────────────────────────────────────────────── */

export function CreditNoteEditForm({
  creditNoteId,
  onClose,
  onSaved,
}: {
  creditNoteId: string | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const can = useCan("MOD-51");
  const open = !!creditNoteId;

  const [invoice, setInvoice] = React.useState<Credited | null>(null);
  const [client, setClient] = React.useState<Picked>(NOBODY);
  const [dossierId, setDossierId] = React.useState("");
  const { lines, setLines, reset } = useNoteLines();
  const [loading, setLoading] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!creditNoteId) return;
    let live = true;
    setLoading(true);
    setError(null);
    fin
      .getCreditNote(creditNoteId)
      .then((cn) => {
        if (!live) return;
        const who = { id: text(cn.client_id), label: text(cn.client_name) };
        setClient(who);
        setDossierId(text(cn.dossier_id));
        setInvoice(
          cn.reverses_invoice_id
            ? {
                id: String(cn.reverses_invoice_id),
                number: text(cn.original_number),
                entityId: text(cn.entity_id),
                clientId: who.id,
                clientName: who.label,
                dossierId: text(cn.dossier_id),
                dossierRef: text(cn.dossier_ref),
                total: cn.original_total,
                credited: cn.original_credited,
              }
            : null,
        );
        reset(linesOf(cn.lines));
      })
      .catch((e) => live && setError(errMsg(e)))
      .finally(() => live && setLoading(false));
    return () => {
      live = false;
    };
  }, [creditNoteId, reset]);

  async function submit() {
    if (!creditNoteId) return;
    setBusy(true);
    setError(null);
    try {
      await fin.updateCreditNote(creditNoteId, {
        ...(invoice
          ? { reverses_invoice_id: invoice.id }
          : { client_id: client.id || undefined, dossier_id: dossierId || undefined }),
        lines: cnPayloadLines(lines),
      });
      onSaved();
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
      open={open}
      onClose={onClose}
      title={tr("Edit Credit Note")}
      description={tr("Only a draft can be changed.")}
      size="xl"
    >
      {loading ? (
        <LoadingRow label={tr("Loading credit note…")} />
      ) : (
        <div className="space-y-4">
          <InvoiceToCredit value={invoice} onPick={setInvoice} />
          {!invoice && (
            <PartyFields client={client} onClient={setClient} dossierId={dossierId} onDossier={setDossierId} />
          )}

          <CreditNoteLines
            lines={lines}
            setLines={setLines}
            dossierId={(invoice ? invoice.dossierId : dossierId) || null}
          />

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

/* ── submit, or post ───────────────────────────────────────────────────────────────── */

/** What a draft note still needs, one sentence each, in the order the edit form asks for it. */
const STILL_NEEDS: Record<"client_id" | "dossier_id", string> = {
  client_id: "It has no client. Choose who it is for.",
  dossier_id: "It has no operations file. Every credit note is recorded on the file it is for.",
};

/**
 * The same window as an invoice's: what it comes to, and what would stop it,
 * before anybody sends it (E2E-100). It goes to its approver (SIG-08). In a
 * company that asks nobody to approve one, whoever approves invoices posts it.
 */
export function CreditNoteSubmitForm({
  creditNote,
  onClose,
  onSubmitted,
  onEdit,
}: {
  creditNote: CreditNote | null;
  onClose: () => void;
  onSubmitted: () => void;
  /** Opens the draft to be completed, when it cannot be posted as it stands. */
  onEdit: (id: string) => void;
}) {
  const can = useCan("MOD-51");
  const [entryDate, setEntryDate] = React.useState(fin.today());
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [before, setBefore] = React.useState<fin.CreditNoteTotals | null>(null);
  const toast = useToast();
  const id = creditNote?.invoice_id ?? "";
  // Until its figures are read, it is what nearly every company does.
  const goesForApproval = before?.needs_approval !== false;
  const books = before?.books ?? null;
  const credit = before?.credit ?? null;
  const needs = [...stillNeeds(before, STILL_NEEDS), ...(credit?.above ? [creditAbove(credit)] : [])];

  React.useEffect(() => {
    if (!creditNote) return;
    setEntryDate(fin.today());
    setError(null);
  }, [creditNote]);

  React.useEffect(() => {
    if (!id) {
      setBefore(null);
      return;
    }
    let live = true;
    setError(null);
    fin
      .getCreditNoteTotals(id, entryDate)
      .then((found) => live && setBefore(found))
      .catch((e) => {
        if (!live) return;
        // Why there are no figures is why it would be refused.
        setBefore(null);
        setError(creditRefusal(e));
      });
    return () => {
      live = false;
    };
  }, [id, entryDate]);

  async function submit() {
    if (!id) return;
    setBusy(true);
    setError(null);
    try {
      if (goesForApproval) await fin.submitCreditNote(id, { entry_date: entryDate });
      else await fin.postCreditNote(id, { entry_date: entryDate });
      toast.success(goesForApproval ? tr("Sent for approval") : tr("Credit note posted"));
      onSubmitted();
      onClose();
    } catch (e) {
      setError(creditRefusal(e));
    } finally {
      setBusy(false);
    }
  }

  if (!can("edit") && !can("approve")) return null;
  const mayGo = can(goesForApproval ? "edit" : "approve");

  return (
    <Modal
      open={!!creditNote}
      onClose={onClose}
      title={goesForApproval ? tr("Submit Credit Note") : tr("Post Credit Note")}
      description={
        goesForApproval
          ? tr("It takes nothing off the invoice until it is approved. It is then numbered, posted and signed by its approver.")
          : tr("It is numbered and posted, and comes off what the client owes. A posted credit note can no longer be changed.")
      }
    >
      <div className="space-y-4">
        <Field
          label={tr("Credit Note Date")}
          about={tr("It dates the credit note and its entry in the books.")}
          required
          className="sm:max-w-xs"
        >
          <DateField value={entryDate} onChange={setEntryDate} />
        </Field>
        {books && <BooksDayNotice books={books} onUse={setEntryDate} />}
        <NotReady
          title={tr("This credit note is not ready to post")}
          needs={needs}
          onEdit={can("edit") ? () => onEdit(id) : undefined}
        />
        {before?.totals && (
          <PostingFigures totals={before.totals}>
            {credit && <Figure label={tv("Left to credit on {{invoice}}", { invoice: credit.number ?? "" })} value={credit.open} />}
          </PostingFigures>
        )}
        {before && !mayGo && <Callout tone="info">{tr("Nobody is asked to approve credit notes here, so somebody who approves invoices posts it.")}</Callout>}
        {error && <ErrorState message={error} />}
        <div className="flex justify-end gap-2 pt-2">
          <Button variant="outline" onClick={onClose} disabled={busy}>
            {tr("Cancel")}
          </Button>
          <Button onClick={submit} loading={busy} disabled={busy || !before || !mayGo || !entryDate || !!books || needs.length > 0}>
            {goesForApproval ? tr("Submit for Approval") : tr("Post Credit Note")}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
