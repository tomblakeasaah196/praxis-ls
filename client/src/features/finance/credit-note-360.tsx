/**
 * One credit note, on its own page (APP-51): where it stands and whose turn it
 * is, then what it takes back, from which invoice, and what became of the money.
 * A page on a desktop (`/billing/credit-notes/:noteId`), a sheet over the list
 * on a phone.
 *
 * What can be DONE is `credit-note-actions.tsx`.
 */
import * as React from "react";
import { useParams } from "react-router-dom";
import { entityRoute } from "@shared";
import { useTrailTitle } from "@/app/layout/nav-trail-context";
import { Record360Card, Record360Page, Record360Rail } from "@/components/record-360";
import { RefusalCallout } from "@/components/refusal-callout";
import { Dialog } from "@/components/ui/dialog";
import { KpiRow, KpiTile } from "@/components/ui/kpi-tile";
import { Panel } from "@/components/ui/panel";
import { Pill } from "@/components/ui/pill";
import { SkeletonTable } from "@/components/ui/skeleton";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { StepBar } from "@/components/ui/workflow";
import { WorksheetHeader } from "@/components/worksheet";
import { Fact } from "@/features/operations/components";
import { approvalTurn } from "@/lib/approval-state";
import * as fin from "@/lib/finance-api";
import { dateFmt, money, todayISO } from "@/lib/format";
import { tr, trc, tv } from "@/lib/i18n";
import { recordPath } from "@/lib/record-360";
import { useCanOpenRoute } from "@/lib/route-access";
import { statusWords } from "@/lib/status-words";
import { useRecordRefresh } from "@/lib/use-record-refresh";
import { useResource } from "@/lib/use-resource";
import { CreditNoteActions } from "./credit-note-actions";
import { InvoiceRecordDetails, PaperLines, type Sum } from "./invoice-parts";
import { CREDIT_NOTES_PATH, creditNoteTitle, INVOICES_PATH, paperPill } from "./invoice-words";
import { useCreditNoteMoves, type CreditNoteMoves } from "./use-credit-note-moves";

const isPosted = (n: fin.CreditNoteRecord) => /LOCKED$/.test(n.status);

/** One sentence, for somebody who has never written a credit note. */
function hint(note: fin.CreditNoteRecord, { draft, waiting, mayRefund }: CreditNoteMoves): string {
  if (draft)
    return note.needs_approval === false
      ? tr("A draft: it can still be corrected. Posting it numbers it and takes it off what the client owes.")
      : tr("A draft: it can still be corrected. It takes nothing off the invoice until it is approved.");
  if (waiting) return note.approval ? approvalTurn(note.approval) : tr("Waiting for approval. It is locked while the approver decides.");
  if (!isPosted(note)) return tr("Cancelled: it takes nothing off what the client owes.");
  if (mayRefund) return tr("In the books. The client paid more than they owe now: ask for the refund, or keep it for their next invoice.");
  if (note.refund_requests.length) return tr("In the books. The refund is requested, and Finance pays it.");
  return tr("In the books, and taken off what the client owes.");
}

function Standing({ note, moves }: { note: fin.CreditNoteRecord; moves: CreditNoteMoves }) {
  const onRoad = moves.draft || moves.waiting || isPosted(note);
  return (
    <div className="space-y-4">
      <div className="space-y-2 rounded-xl border bg-card p-4">
        {onRoad ? (
          <StepBar
            current={moves.draft ? "PREPARE" : moves.waiting ? "APPROVE" : "POSTED"}
            steps={[
              { key: "PREPARE", label: tr("Prepare") },
              { key: "APPROVE", label: tr("Approve") },
              { key: "POSTED", label: trc("In the Books", "credit") },
            ]}
          />
        ) : null}
        <p className="text-sm text-foreground">{hint(note, moves)}</p>
      </div>
      <RefusalCallout refusal={note.refusal} />
    </div>
  );
}

/** Its VAT is counted when it is posted: until then the server is asked what it would be. */
function useSums(note: fin.CreditNoteRecord, posted: boolean): Sum[] {
  const id = note.invoice_id;
  const day = todayISO();
  const { data } = useResource(() => (posted ? Promise.resolve(null) : fin.getCreditNoteTotals(id, day)), [id, posted, day, note]);
  const of = (services: unknown, disbursements: unknown, vat: unknown, total: unknown): Sum[] => [
    { label: tr("Services (HT)"), value: Number(services) || 0 },
    { label: tr("Disbursements"), value: Number(disbursements) || 0 },
    { label: tr("VAT"), value: Number(vat) || 0 },
    { label: tr("Total TTC"), value: Number(total) || 0, strong: true },
  ];
  if (posted) return of(note.service_ht, note.disbursement_total, note.vat_total, note.total_ttc);
  const totals = data?.totals;
  return totals ? of(totals.subtotal_ht, totals.disbursement_total, totals.tax_total, totals.total) : [{ label: tr("Before VAT"), value: Number(note.lines_ht) || 0, strong: true }];
}

function Related({ note, currency }: { note: fin.CreditNoteRecord; currency: string }) {
  const canOpen = useCanOpenRoute();
  /** Where a card goes, for a reader who may open it. For anybody else it still says the name. */
  const at = (ref: string) => {
    const url = entityRoute.urlFor(ref);
    return url && canOpen(url) ? url : undefined;
  };
  return (
    <Record360Rail>
      {note.reverses_invoice_id ? (
        <Record360Card
          label={tr("Invoice It Credits")}
          value={note.original_number || tr("Open the Invoice")}
          hint={note.original_total ? money(note.original_total, currency) : undefined}
          to={recordPath(INVOICES_PATH, note.reverses_invoice_id)}
        />
      ) : null}
      {note.client_id ? <Record360Card label={tr("Client")} value={note.client_name || tr("Open the Client")} to={at(`client:${note.client_id}`)} /> : null}
      {note.dossier_id ? <Record360Card label={tr("Operations File")} value={note.dossier_ref || trc("Open the File", "operations")} to={at(`dossier:${note.dossier_id}`)} /> : null}
      {note.refund_requests.map((r) => (
        <Record360Card
          key={r.cash_request_id}
          label={tr("Payment Request")}
          value={r.doc_number || tr("Open the Request")}
          hint={[money(r.amount, currency), statusWords(r.status, "CASH_REQUEST")].join(" · ")}
          to={at(`cash_request:${r.cash_request_id}`)}
        />
      ))}
      {note.entry_id && at(`journal_entry:${note.entry_id}`) ? <Record360Card label={tr("Ledger Entry")} value={tr("Open the Entry")} to={at(`journal_entry:${note.entry_id}`)} /> : null}
    </Record360Rail>
  );
}

export function CreditNote360({
  id,
  variant = "page",
  onChanged,
  onRead,
}: {
  id: string;
  variant?: "page" | "modal";
  /** The list behind a sheet reads again too. */
  onChanged?: () => void;
  onRead?: (note: fin.CreditNoteRecord) => void;
}) {
  const { data: note, loading, error, reload } = useResource(() => fin.getCreditNoteRecord(id), [id]);
  const refresh = useRecordRefresh([reload], onChanged);
  useTrailTitle(variant === "page" && note ? creditNoteTitle(note) : null);
  React.useEffect(() => {
    if (note) onRead?.(note);
  }, [note, onRead]);

  if (loading) return <SkeletonTable rows={5} cols={4} />;
  if (error) return <ErrorState message={error} />;
  if (!note) return <EmptyState title={tr("Not found")} hint={tr("This credit note could not be loaded.")} />;
  return <Read note={note} variant={variant} onChanged={refresh} />;
}

function Read({ note, variant, onChanged }: { note: fin.CreditNoteRecord; variant: "page" | "modal"; onChanged: () => void }) {
  const moves = useCreditNoteMoves(note);
  const posted = isPosted(note);
  const sums = useSums(note, posted);
  const ccy = note.currency || "XAF";
  const pill = paperPill(note.status);
  const refundable = Number(note.refundable) || 0;
  return (
    <div className="space-y-5">
      <WorksheetHeader
        variant={variant}
        title={creditNoteTitle(note)}
        titleClassName={note.doc_number ? "num" : undefined}
        pills={<Pill tone={pill.tone}>{pill.word}</Pill>}
        meta={[
          note.client_name,
          posted && money(note.total_ttc, ccy),
          note.original_number && note.doc_number && tv("on invoice {{number}}", { number: note.original_number }),
          note.dossier_ref && tv("File {{ref}}", { ref: note.dossier_ref }),
        ]}
        actions={<CreditNoteActions note={note} moves={moves} onChanged={onChanged} />}
      />
      <Standing note={note} moves={moves} />
      {posted ? (
        <KpiRow stack>
          <KpiTile label={tr("Total TTC")} value={money(note.total_ttc, ccy)} />
          {note.original_total ? <KpiTile label={tr("Invoice It Credits")} value={money(note.original_total, ccy)} /> : null}
          {refundable > 0 ? <KpiTile label={tr("To Give Back")} value={money(refundable, ccy)} tone="warn" /> : null}
        </KpiRow>
      ) : null}
      <PaperLines title={tr("What Is Taken Back")} lines={note.lines ?? []} currency={ccy} sums={sums} />
      <Panel title={tr("Credit Note Details")}>
        <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
          <Fact label={tr("Company")} value={note.company_name} />
          <Fact label={posted ? tr("Credit Note Date") : tr("Draft Saved")} value={note.invoice_date ? dateFmt(note.invoice_date) : null} />
        </dl>
      </Panel>
      <Related note={note} currency={ccy} />
      <InvoiceRecordDetails id={note.invoice_id} readWith={note} />
    </div>
  );
}

/** The phone shell, opened over the list from `?focus=<id>`. */
export function CreditNote360Modal({
  id,
  row,
  onClose,
  onChanged,
}: {
  id: string;
  /** The list's row when it holds it, so the sheet has its name at once. */
  row?: fin.CreditNote | null;
  onClose: () => void;
  onChanged?: () => void;
}) {
  const [read, setRead] = React.useState<fin.CreditNoteRecord>();
  const note = read ?? row;
  return (
    <Dialog open onClose={onClose} size="xl" title={note ? creditNoteTitle(note) : tr("Credit Note")} description={note?.client_name || undefined}>
      <CreditNote360 id={id} variant="modal" onChanged={onChanged} onRead={setRead} />
    </Dialog>
  );
}

/** `/billing/credit-notes/:noteId`: the desktop shell. */
export function CreditNote360Page() {
  const { noteId = "" } = useParams();
  return (
    <Record360Page basePath={CREDIT_NOTES_PATH} backLabel={tr("Credit Notes")} id={noteId}>
      <CreditNote360 id={noteId} />
    </Record360Page>
  );
}
