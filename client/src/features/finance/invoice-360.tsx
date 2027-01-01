/**
 * One invoice, on its own page (APP-51): where it stands and whose turn it is,
 * then its two sides. The invoice says what is billed, what paid it and what it
 * is linked to; its supporting bills say what proves each charge, and what the
 * client was given (BIL-05). The side in view is the address (`?tab=bills`).
 *
 * A page on a desktop (`/billing/invoices/:invoiceId`), a sheet over the list on
 * a phone. What can be DONE is `invoice-actions.tsx`, whichever side is open.
 */
import * as React from "react";
import { Navigate, useParams } from "react-router-dom";
import { entityRoute } from "@shared";
import { useTrailTitle } from "@/app/layout/nav-trail-context";
import { Record360Card, Record360Page, Record360Rail } from "@/components/record-360";
import { RefusalCallout } from "@/components/refusal-callout";
import { AccessLink } from "@/components/ui/access-link";
import { Dialog } from "@/components/ui/dialog";
import { KpiRow, KpiTile } from "@/components/ui/kpi-tile";
import { Panel } from "@/components/ui/panel";
import { Pill } from "@/components/ui/pill";
import { SectionTabs } from "@/components/ui/section-tabs";
import { SkeletonTable } from "@/components/ui/skeleton";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { StepBar } from "@/components/ui/workflow";
import { WorksheetHeader } from "@/components/worksheet";
import { Fact } from "@/features/operations/components";
import { approvalTurn } from "@/lib/approval-state";
import * as fin from "@/lib/finance-api";
import { dateFmt, money, todayISO } from "@/lib/format";
import { tn, tr, trc, tv } from "@/lib/i18n";
import { recordPath } from "@/lib/record-360";
import { useCanOpenRoute } from "@/lib/route-access";
import { statusWords } from "@/lib/status-words";
import { useResource } from "@/lib/use-resource";
import { useUrlTab } from "@/lib/use-url-tab";
import { InvoiceActions } from "./invoice-actions";
import { InvoiceRecordDetails, PaperLines, type Sum } from "./invoice-parts";
import { CREDIT_NOTES_PATH, invoicePill, INVOICES_PATH, invoiceTitle, isWaiting } from "./invoice-words";
import { SupportingBills } from "./supporting-bills";
import { stageTone, stageWord } from "./supporting-bills-words";
import { useInvoiceMoves, type InvoiceMoves } from "./use-invoice-moves";
import { useInvoicePack } from "./use-invoice-pack";

const INVOICE_TABS = ["invoice", "bills"] as const;

/* ── Where it stands ───────────────────────────────────────────────────────── */

const settled = (i: fin.InvoiceRecord) => Number(i.owed) <= 0;

type Step = "PREPARE" | "APPROVE" | "SEND" | "COLLECT" | "PAID";
/** Null for one that was cancelled: it is on no road any more. */
function stepOf(invoice: fin.InvoiceRecord, { draft, posted, sent }: InvoiceMoves): Step | null {
  if (draft) return "PREPARE";
  if (isWaiting(invoice.status)) return "APPROVE";
  if (!posted) return null;
  if (settled(invoice)) return "PAID";
  return sent ? "COLLECT" : "SEND";
}

/** One sentence, for somebody who has never sent an invoice. */
function hint(invoice: fin.InvoiceRecord, moves: InvoiceMoves): string {
  const { draft, posted, stage, lacking, sent, approval } = moves;
  if (draft && lacking) return tn(lacking, "A draft: {{n}} thing is still missing in its supporting bills. Complete them, then submit it.", "A draft: {{n}} things are still missing in its supporting bills. Complete them, then submit it.");
  if (draft)
    return invoice.needs_approval === false
      ? tr("A draft: it can still be corrected. Submitting it gives it its number and puts it in the books.")
      : tr("A draft: it can still be corrected. Send it for approval when it is complete.");
  if (isWaiting(invoice.status)) return approval ? approvalTurn(approval) : tr("Waiting for approval. It is locked while the approver decides.");
  if (!posted) return tr("Cancelled: nothing is owed on it, and its bills are kept as they were.");
  if (stage === "PENDING") {
    if (approval?.may_decide) return tr("In the books. Its supporting bills changed and wait for your approval: read them, then approve or reject them.");
    return approval?.waits_for ? tv("In the books. Its supporting bills wait for approval: {{who}}.", { who: approval.waits_for }) : tr("In the books. Its supporting bills wait for approval.");
  }
  if (settled(invoice)) return tr("In the books, and nothing is left to pay on it.");
  if (stage === "REJECTED") return tr("In the books. Its supporting bills were sent back: correct them, then send them for approval again.");
  if (stage === "TO_APPROVE") return tr("In the books. Its supporting bills are still to be approved before both go to the client.");
  if (sent) return tr("Sent to the client. It is still to be paid.");
  return tr("In the books, and approved with its bills. It is still to be sent to the client.");
}

function Standing({ invoice, moves, billsRefused }: { invoice: fin.InvoiceRecord; moves: InvoiceMoves; billsRefused?: React.ComponentProps<typeof RefusalCallout>["refusal"] }) {
  const step = stepOf(invoice, moves);
  return (
    <div className="space-y-4">
      <div className="space-y-2 rounded-xl border bg-card p-4">
        {step ? (
          <StepBar
            current={step}
            steps={[
              { key: "PREPARE", label: tr("Prepare") },
              { key: "APPROVE", label: tr("Approve") },
              { key: "SEND", label: tr("Send") },
              { key: "COLLECT", label: trc("Collect", "invoice") },
              { key: "PAID", label: trc("Paid", "invoice") },
            ]}
          />
        ) : null}
        <p className="text-sm text-foreground">{hint(invoice, moves)}</p>
      </div>
      <RefusalCallout refusal={invoice.refusal ?? billsRefused} />
    </div>
  );
}

/* ── What it says ──────────────────────────────────────────────────────────── */

/**
 * What it comes to. Its VAT and its deposits are counted when it is posted: until
 * then the server is asked what they would be. A draft that cannot be counted yet
 * says what its lines add up to; the window that submits it says why.
 */
function useSums(invoice: fin.InvoiceRecord, posted: boolean): Sum[] {
  const id = invoice.invoice_id;
  const day = invoice.issued_on || todayISO();
  const { data } = useResource(() => (posted ? Promise.resolve(null) : fin.getInvoiceTotals(id, day)), [id, posted, day, invoice]);
  if (posted)
    return [
      { label: tr("Services (HT)"), value: Number(invoice.service_ht) || 0 },
      { label: tr("Disbursements"), value: Number(invoice.disbursement_total) || 0 },
      { label: tr("VAT"), value: Number(invoice.vat_total) || 0 },
      { label: tr("Total TTC"), value: Number(invoice.total_ttc) || 0, strong: true },
    ];
  const totals = data?.totals;
  if (!data || !totals) return [{ label: tr("Before VAT"), value: Number(invoice.lines_ht) || 0, strong: true }];
  return [
    { label: tr("Services (HT)"), value: totals.subtotal_ht },
    { label: tr("Disbursements"), value: totals.disbursement_total },
    { label: tr("VAT"), value: totals.tax_total },
    { label: tr("Total TTC"), value: totals.total, strong: true },
    ...(data.advance_applied > 0
      ? [
          { label: tr("Advance to Deduct"), value: -data.advance_applied },
          { label: tr("Still to Pay"), value: data.net_due, strong: true },
        ]
      : []),
  ];
}

function Details({ invoice, posted }: { invoice: fin.InvoiceRecord; posted: boolean }) {
  return (
    <Panel title={tr("Invoice Details")}>
      <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
        <Fact label={tr("Company")} value={invoice.company_name} />
        <Fact label={posted || invoice.issued_on ? tr("Invoice Date") : tr("Draft Saved")} value={invoice.invoice_date ? dateFmt(invoice.invoice_date) : null} />
        <Fact label={tr("Due")} value={invoice.payment_due_on ? dateFmt(invoice.payment_due_on) : null} />
        <Fact wide label={tr("Why It Differs from the Quotation")} value={invoice.pricing_override_reason} />
      </dl>
    </Panel>
  );
}

const paidBy = (p: fin.InvoicePayment) => {
  if (p.kind === "RECEIPT") return p.number ? tv("Receipt {{number}}", { number: p.number }) : tr("Receipt");
  return p.number ? tv("Deposit {{number}}", { number: p.number }) : tr("Deposit");
};

function Payments({ invoice, currency }: { invoice: fin.InvoiceRecord; currency: string }) {
  if (!invoice.payments.length) return null;
  return (
    <Panel title={tr("Payments")}>
      <Table>
        <THead>
          <TR>
            <TH>{tr("Date")}</TH>
            <TH>{tr("Paid By")}</TH>
            <TH className="text-right">{tr("Amount")}</TH>
          </TR>
        </THead>
        <TBody>
          {invoice.payments.map((p, i) => {
            const paper = p.id ? entityRoute.urlFor(`${p.kind === "RECEIPT" ? "payment_receipt" : "proforma_advance"}:${p.id}`) : null;
            return (
              <TR key={p.id ?? i}>
                <TD className="whitespace-nowrap">{p.received_on ? dateFmt(p.received_on) : null}</TD>
                <TD>
                  {paper ? (
                    <AccessLink to={paper} whenDenied="text" className="hover:underline">
                      {paidBy(p)}
                    </AccessLink>
                  ) : (
                    paidBy(p)
                  )}
                </TD>
                <TD className="num text-right">{money(p.amount, currency)}</TD>
              </TR>
            );
          })}
        </TBody>
      </Table>
    </Panel>
  );
}

function Related({ invoice, currency }: { invoice: fin.InvoiceRecord; currency: string }) {
  const canOpen = useCanOpenRoute();
  /** Where a card goes, for a reader who may open it. For anybody else it still says the name. */
  const at = (ref: string) => {
    const url = entityRoute.urlFor(ref);
    return url && canOpen(url) ? url : undefined;
  };
  return (
    <Record360Rail>
      {invoice.client_id ? <Record360Card label={tr("Client")} value={invoice.client_name || tr("Open the Client")} to={at(`client:${invoice.client_id}`)} /> : null}
      {invoice.dossier_id ? <Record360Card label={tr("Operations File")} value={invoice.dossier_ref || trc("Open the File", "operations")} to={at(`dossier:${invoice.dossier_id}`)} /> : null}
      {invoice.quotation_id ? <Record360Card label={tr("Quotation")} value={invoice.quotation_ref || tr("Open the Quotation")} to={at(`quotation:${invoice.quotation_id}`)} /> : null}
      {invoice.credit_notes.map((n) => (
        <Record360Card
          key={n.invoice_id}
          label={tr("Credit Note")}
          value={n.doc_number || tr("Draft")}
          hint={[n.doc_number ? money(n.total_ttc, currency) : null, statusWords(n.status)].filter(Boolean).join(" · ")}
          to={recordPath(CREDIT_NOTES_PATH, n.invoice_id)}
        />
      ))}
      {invoice.entry_id && at(`journal_entry:${invoice.entry_id}`) ? <Record360Card label={tr("Ledger Entry")} value={tr("Open the Entry")} to={at(`journal_entry:${invoice.entry_id}`)} /> : null}
    </Record360Rail>
  );
}

function InvoiceSide({ invoice, posted }: { invoice: fin.InvoiceRecord; posted: boolean }) {
  const ccy = invoice.currency || "XAF";
  const sums = useSums(invoice, posted);
  const credited = Number(invoice.credited) || 0;
  return (
    <div className="space-y-5">
      {posted ? (
        <KpiRow stack>
          <KpiTile label={tr("Total TTC")} value={money(invoice.total_ttc, ccy)} />
          <KpiTile label={trc("Paid", "invoice")} value={money(invoice.paid ?? 0, ccy)} tone={Number(invoice.paid) > 0 ? "ok" : undefined} />
          {credited > 0 ? <KpiTile label={trc("Credited", "invoice")} value={money(credited, ccy)} /> : null}
          <KpiTile label={tr("Still to Pay")} value={money(invoice.owed ?? 0, ccy)} tone={settled(invoice) ? "ok" : "warn"} />
        </KpiRow>
      ) : null}
      <PaperLines title={trc("What Is Billed", "invoice")} lines={invoice.lines ?? []} currency={ccy} sums={sums} />
      <Details invoice={invoice} posted={posted} />
      <Payments invoice={invoice} currency={ccy} />
      <Related invoice={invoice} currency={ccy} />
      <InvoiceRecordDetails id={invoice.invoice_id} readWith={invoice} />
    </div>
  );
}

/* ── The page ──────────────────────────────────────────────────────────────── */

export function Invoice360({
  id,
  variant = "page",
  onChanged,
  onRead,
}: {
  id: string;
  variant?: "page" | "modal";
  /** The list behind a sheet reads again too. */
  onChanged?: () => void;
  onRead?: (invoice: fin.InvoiceRecord) => void;
}) {
  const { data: invoice, loading, error, reload } = useResource(() => fin.getInvoiceRecord(id), [id]);
  useTrailTitle(variant === "page" && invoice ? invoiceTitle(invoice) : null);
  React.useEffect(() => {
    if (invoice) onRead?.(invoice);
  }, [invoice, onRead]);

  if (loading) return <SkeletonTable rows={5} cols={4} />;
  if (error) return <ErrorState message={error} />;
  if (!invoice) return <EmptyState title={tr("Not found")} hint={tr("This invoice could not be loaded.")} />;
  // Its approvals and its trail call a credit note an invoice: a link from there opens the note's own page.
  if (invoice.type === "CREDIT_NOTE") return <Navigate replace to={recordPath(CREDIT_NOTES_PATH, id)} />;
  return <Read invoice={invoice} variant={variant} onChanged={onChanged} reload={reload} />;
}

function Read({ invoice, variant, onChanged, reload }: { invoice: fin.InvoiceRecord; variant: "page" | "modal"; onChanged?: () => void; reload: () => void }) {
  const id = invoice.invoice_id;
  const bills = useInvoicePack(id);
  const moves = useInvoiceMoves(invoice, bills.pack);
  const [side, setSide] = useUrlTab(INVOICE_TABS, "invoice");
  const { reload: reloadBills } = bills;
  const refresh = React.useCallback(() => {
    reload();
    reloadBills();
    onChanged?.();
  }, [reload, reloadBills, onChanged]);

  const { posted, stage } = moves;
  const ccy = invoice.currency || "XAF";
  const pill = invoicePill(invoice);
  const late = posted && !settled(invoice) && !!invoice.payment_due_on && invoice.payment_due_on < todayISO();
  return (
    <div className="space-y-5">
      <WorksheetHeader
        variant={variant}
        title={invoiceTitle(invoice)}
        titleClassName={invoice.doc_number ? "num" : undefined}
        pills={
          <>
            <Pill tone={pill.tone}>{pill.word}</Pill>
            {late ? <Pill tone="bad">{trc("Overdue", "invoice")}</Pill> : null}
            {stage && stage !== "APPROVED" && stage !== "CLOSED" ? <Pill tone={stageTone(stage)}>{tv("Bills: {{state}}", { state: stageWord(stage) })}</Pill> : null}
          </>
        }
        meta={[
          invoice.client_name,
          posted && money(invoice.total_ttc, ccy),
          invoice.dossier_ref && tv("File {{ref}}", { ref: invoice.dossier_ref }),
          invoice.payment_due_on && tv("Due {{date}}", { date: dateFmt(invoice.payment_due_on) }),
        ]}
        actions={<InvoiceActions invoice={invoice} bills={bills} moves={moves} onOpenBills={() => setSide("bills")} onChanged={refresh} />}
      />
      <Standing invoice={invoice} moves={moves} billsRefused={bills.pack?.refusal} />
      <SectionTabs
        label={tr("Invoice Views")}
        value={side}
        onChange={setSide}
        tabs={[
          { value: "invoice", label: tr("Invoice") },
          { value: "bills", label: tr("Supporting Bills"), count: bills.pack?.totals.documents },
        ]}
      />
      {side === "bills" ? <SupportingBills id={id} bills={bills} /> : <InvoiceSide invoice={invoice} posted={posted} />}
    </div>
  );
}

/** The phone shell, opened over the list from `?focus=<id>`. */
export function Invoice360Modal({
  id,
  row,
  onClose,
  onChanged,
}: {
  id: string;
  /** The list's row when it holds it, so the sheet has its name at once. */
  row?: fin.InvoiceRow | null;
  onClose: () => void;
  onChanged?: () => void;
}) {
  const [read, setRead] = React.useState<fin.InvoiceRecord>();
  const invoice = read ?? row;
  return (
    <Dialog open onClose={onClose} size="xl" title={invoice ? invoiceTitle(invoice) : tr("Invoice")} description={invoice?.client_name || undefined}>
      <Invoice360 id={id} variant="modal" onChanged={onChanged} onRead={setRead} />
    </Dialog>
  );
}

/** `/billing/invoices/:invoiceId`: the desktop shell. */
export function Invoice360Page() {
  const { invoiceId = "" } = useParams();
  return (
    <Record360Page basePath={INVOICES_PATH} backLabel={tr("Invoices")} id={invoiceId}>
      <Invoice360 id={invoiceId} />
    </Record360Page>
  );
}
