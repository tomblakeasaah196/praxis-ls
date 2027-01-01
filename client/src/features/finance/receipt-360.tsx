/**
 * One payment received, on its own page (APP-51): whether it is in the books and
 * what is left of it, where the approval of its paper stands, then the invoices it
 * paid and what it is linked to. A page on a desktop (`/billing/receipts/:receiptId`),
 * a sheet over Ageing on a phone.
 *
 * What can be DONE is `receipt-actions.tsx`.
 */
import * as React from "react";
import { useParams } from "react-router-dom";
import { entityRoute } from "@shared";
import { useTrailTitle } from "@/app/layout/nav-trail-context";
import { Record360Card, Record360Page, Record360Rail } from "@/components/record-360";
import { RecordDetails } from "@/components/record-details";
import { RefusalCallout } from "@/components/refusal-callout";
import { AccessLink } from "@/components/ui/access-link";
import { Callout } from "@/components/ui/callout";
import { Dialog } from "@/components/ui/dialog";
import { KpiRow, KpiTile } from "@/components/ui/kpi-tile";
import { Panel } from "@/components/ui/panel";
import { Pill } from "@/components/ui/pill";
import { SkeletonTable } from "@/components/ui/skeleton";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { WorksheetHeader } from "@/components/worksheet";
import { Fact } from "@/features/operations/components";
import * as fin from "@/lib/finance-api";
import { dateFmt, money } from "@/lib/format";
import { tr, trc, tv } from "@/lib/i18n";
import { paperRefusal, paperSentence } from "@/lib/paper-standing";
import { recordPath } from "@/lib/record-360";
import { useCanOpenRoute } from "@/lib/route-access";
import { useRecordRefresh } from "@/lib/use-record-refresh";
import { useResource } from "@/lib/use-resource";
import { INVOICES_PATH } from "./invoice-words";
import { ReceiptActions } from "./receipt-actions";
import { methodName, receiptPill, RECEIPTS_LIST, RECEIPTS_PATH, receiptTitle } from "./receipt-words";

/** Where the money is, for somebody who has never posted a receipt. */
function whereTheMoneyIs(receipt: fin.ReceiptRecord): string {
  if (receipt.status === "DRAFT") return tr("Recorded, and not in the books yet. Posting it gives it its number and settles the client's oldest invoices first.");
  const left = Number(receipt.left_to_use) || 0;
  return left > 0
    ? tv("In the books. {{amount}} of it pays no invoice yet: it stays in the client's favour until you use it on one.", { amount: money(left) })
    : tr("In the books, and nothing is left of it to use.");
}

function Standing({ receipt }: { receipt: fin.ReceiptRecord }) {
  const paper = paperSentence(receipt.paper, receipt.approval);
  return (
    <div className="space-y-4">
      {receipt.status === "REVERSED" ? (
        <Callout tone="warn" title={tr("This Receipt Was Reversed")}>
          {tr("Its money never arrived, so the invoices it paid ask for it again. When it does arrive, record the receipt again.")}
        </Callout>
      ) : (
        <div className="space-y-1.5 rounded-xl border bg-card p-4 text-sm text-foreground">
          <p>{whereTheMoneyIs(receipt)}</p>
          {paper ? <p>{paper}</p> : null}
        </div>
      )}
      <RefusalCallout refusal={paperRefusal(receipt.paper)} />
    </div>
  );
}

function InvoicesPaid({ receipt }: { receipt: fin.ReceiptRecord }) {
  const paid = receipt.allocations ?? [];
  if (receipt.status === "REVERSED") return null;
  return (
    <Panel title={tr("Invoices Paid")}>
      {paid.length ? (
        <ul className="divide-y text-sm">
          {paid.map((a, i) => (
            <li key={a.allocation_id || i} className="flex items-center justify-between gap-3 py-2 first:pt-0 last:pb-0">
              {a.invoice_id ? (
                <AccessLink to={recordPath(INVOICES_PATH, a.invoice_id)} whenDenied="text" className="num font-medium text-primary-ink underline-offset-2 hover:underline">
                  {a.doc_number || tr("Invoice")}
                </AccessLink>
              ) : (
                <span className="num">{a.doc_number || tr("Invoice")}</span>
              )}
              <span className="num">{money(a.amount)}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">
          {receipt.status === "DRAFT" ? tr("None yet. Posting the receipt settles the client's oldest invoices first.") : tr("None. The money stays in the client's favour.")}
        </p>
      )}
    </Panel>
  );
}

function Related({ receipt }: { receipt: fin.ReceiptRecord }) {
  const canOpen = useCanOpenRoute();
  /** Where a card goes, for a reader who may open it. For anybody else it still says the name. */
  const at = (ref: string) => {
    const url = entityRoute.urlFor(ref);
    return url && canOpen(url) ? url : undefined;
  };
  return (
    <Record360Rail>
      {receipt.client_id ? <Record360Card label={tr("Client")} value={receipt.client_name || tr("Open the Client")} to={at(`client:${receipt.client_id}`)} /> : null}
      {receipt.treasury_account_id ? (
        <Record360Card label={tr("Receiving Account")} value={receipt.account_label || tr("Open the Account")} hint={receipt.entity_name || undefined} to={at(`treasury_account:${receipt.treasury_account_id}`)} />
      ) : null}
      {receipt.entry_id && at(`journal_entry:${receipt.entry_id}`) ? <Record360Card label={tr("Ledger Entry")} value={tr("Open the Entry")} to={at(`journal_entry:${receipt.entry_id}`)} /> : null}
    </Record360Rail>
  );
}

export function Receipt360({
  id,
  variant = "page",
  onChanged,
  onRead,
}: {
  id: string;
  variant?: "page" | "modal";
  /** The list behind a sheet reads again too. */
  onChanged?: () => void;
  onRead?: (receipt: fin.ReceiptRecord) => void;
}) {
  const { data: receipt, loading, error, reload } = useResource(() => fin.getReceipt(id), [id]);
  const refresh = useRecordRefresh([reload], onChanged);
  useTrailTitle(variant === "page" && receipt ? receiptTitle(receipt) : null);
  React.useEffect(() => {
    if (receipt) onRead?.(receipt);
  }, [receipt, onRead]);

  if (loading) return <SkeletonTable rows={5} cols={4} />;
  if (error) return <ErrorState message={error} />;
  if (!receipt) return <EmptyState title={tr("Not found")} hint={tr("This receipt could not be loaded.")} />;

  const { tone, word } = receiptPill(receipt.status);
  const left = Number(receipt.left_to_use) || 0;
  return (
    <div className="space-y-5">
      <WorksheetHeader
        variant={variant}
        title={receiptTitle(receipt)}
        titleClassName={receipt.doc_number ? "num" : undefined}
        pills={<Pill tone={tone}>{word}</Pill>}
        meta={[receipt.doc_number && receipt.client_name, methodName(receipt.method), tv("Received on {{date}}", { date: dateFmt(receipt.received_on) })]}
        actions={<ReceiptActions receipt={receipt} onChanged={refresh} />}
      />
      <Standing receipt={receipt} />
      <KpiRow stack>
        <KpiTile label={tr("Amount")} value={money(receipt.amount)} />
        {left > 0 ? <KpiTile label={tr("Left to Use")} value={money(left)} tone="warn" /> : null}
      </KpiRow>
      <InvoicesPaid receipt={receipt} />
      <Panel title={tr("Receipt Details")}>
        <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
          <Fact label={tr("Company")} value={receipt.entity_name} />
          <Fact label={tr("Received On")} value={dateFmt(receipt.received_on)} />
          <Fact label={trc("Method", "payment")} value={methodName(receipt.method)} />
          {receipt.account_amount ? <Fact label={tr("Received in the Account")} value={money(receipt.account_amount, receipt.account_currency)} /> : null}
        </dl>
      </Panel>
      <Related receipt={receipt} />
      <RecordDetails kind="payment_receipt" id={id} readWith={receipt} />
    </div>
  );
}

/** The phone shell, opened over the list from `?focus=<id>`. */
export function Receipt360Modal({
  id,
  row,
  onClose,
  onChanged,
}: {
  id: string;
  /** The list's row when it holds it, so the sheet has its name at once. */
  row?: fin.Receipt | null;
  onClose: () => void;
  onChanged?: () => void;
}) {
  const [read, setRead] = React.useState<fin.ReceiptRecord>();
  const receipt = read ?? row;
  return (
    <Dialog open onClose={onClose} size="xl" title={receipt ? receiptTitle(receipt) : tr("Receipt")} description={receipt?.client_name || undefined}>
      <Receipt360 id={id} variant="modal" onChanged={onChanged} onRead={setRead} />
    </Dialog>
  );
}

/** `/billing/receipts/:receiptId`: the desktop shell. */
export function Receipt360Page() {
  const { receiptId = "" } = useParams();
  return (
    <Record360Page basePath={RECEIPTS_PATH} listPath={RECEIPTS_LIST} backLabel={tr("Ageing")} id={receiptId}>
      <Receipt360 id={receiptId} />
    </Record360Page>
  );
}
