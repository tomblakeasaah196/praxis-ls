/**
 * One transfer between two of the company's own accounts, on its own page
 * (APP-51): where the money is and whose turn it is, then the amounts, the slips
 * and the payment requests it raised. A page on a desktop
 * (`/treasury/transfers/:transferId`), a sheet over the list on a phone.
 *
 * What can be DONE is `transfer-actions.tsx`.
 */
import * as React from "react";
import { useParams } from "react-router-dom";
import { entityRoute } from "@shared";
import { useTrailTitle } from "@/app/layout/nav-trail-context";
import { Record360Card, Record360Page, Record360Rail } from "@/components/record-360";
import { RecordDetails } from "@/components/record-details";
import { RefusalCallout } from "@/components/refusal-callout";
import { Callout } from "@/components/ui/callout";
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
import { dateFmt, money } from "@/lib/format";
import { tr, trc, tv } from "@/lib/i18n";
import { useCanOpenRoute } from "@/lib/route-access";
import { statusWords } from "@/lib/status-words";
import * as api from "@/lib/treasury-transfers-api";
import { useRecordRefresh } from "@/lib/use-record-refresh";
import { useResource } from "@/lib/use-resource";
import { TransferActions } from "./transfer-actions";
import { TransferSlips } from "./transfer-slips";
import { transferPill, transferRoute, TRANSFERS_PATH, transferTitle } from "./transfer-words";
import { useTransferMoves, type TransferMoves } from "./use-transfer-moves";

type Step = "PREPARE" | "APPROVE" | "SEND" | "RECEIVE" | "DONE";
/** Null for one that was cancelled: it is on no road any more. */
const STEP: Record<api.TransferStatus, Step | null> = {
  DRAFT: "PREPARE", REJECTED: "PREPARE", SUBMITTED: "APPROVE", APPROVED: "SEND", IN_TRANSIT: "RECEIVE", RECEIVED: "DONE", CANCELLED: null,
};

/** One sentence, for somebody who has never moved money between two accounts. */
function hint(t: api.TransferRecord, moves: TransferMoves): string {
  const way = { amount: money(t.amount, t.currency), from: t.source_label, to: t.target_label };
  switch (t.status) {
    case "DRAFT":
      return tr("A draft: it can still be corrected. No money moves before somebody else approves it.");
    case "SUBMITTED":
      if (moves.mine) return tr("You raised this transfer, so someone else approves it.");
      return approvalTurn({ waits_for: moves.approval?.waits_for ?? null, may_decide: Boolean(moves.approval?.may_decide) });
    case "REJECTED":
      return tr("It was refused, and no money has moved. Reopen it to correct it and send it again.");
    case "APPROVED":
      return tv("Approved. {{amount}} is still to be sent from {{from}}.", way);
    case "IN_TRANSIT":
      return tv("{{amount}} left {{from}}. It is in transit until somebody confirms that it arrived in {{to}}.", way);
    case "RECEIVED":
      return tv("The money arrived in {{to}}.", way);
    default:
      return tr("Cancelled before any money moved.");
  }
}

function Standing({ t, moves }: { t: api.TransferRecord; moves: TransferMoves }) {
  const step = STEP[t.status];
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
              { key: "RECEIVE", label: trc("Receive", "transfer") },
              { key: "DONE", label: trc("Arrived", "transfer") },
            ]}
          />
        ) : null}
        <p className="text-sm text-foreground">{hint(t, moves)}</p>
      </div>
      {t.status === "REJECTED" ? <RefusalCallout refusal={{ by: t.rejected_by_name, at: t.rejected_at, note: t.rejection_reason }} /> : null}
      {(t.warnings || []).some((w) => w.code === "ABOVE_FLOAT") ? (
        <Callout tone="warn">{tr("The receiving cash box will hold more than its float once this arrives.")}</Callout>
      ) : null}
    </div>
  );
}

/** A day, and whose it was. */
const dayBy = (day?: string | null, name?: string | null) => (day ? [dateFmt(day), name].filter(Boolean).join(" · ") : null);

function Details({ t }: { t: api.TransferRecord }) {
  return (
    <Panel title={tr("Transfer Details")}>
      <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
        <Fact label={tr("Planned On")} value={t.planned_on ? dateFmt(t.planned_on) : null} />
        <Fact label={tr("Raised By")} value={t.created_by_name} />
        {t.approved_by_name ? <Fact label={tr("Approved By")} value={dayBy(t.approved_at, t.approved_by_name)} /> : null}
        {t.sent_on ? <Fact label={tr("Sent On")} value={dayBy(t.sent_on, t.sent_by_name)} /> : null}
        {t.received_on ? <Fact label={tr("Received On")} value={dayBy(t.received_on, t.received_by_name)} /> : null}
        {t.counted_amount !== null && t.counted_amount !== undefined ? <Fact label={tr("Cash Counted")} value={money(t.counted_amount, t.target_currency)} /> : null}
        {t.count_note ? <Fact wide label={tr("Count Note")} value={t.count_note} /> : null}
        <Fact wide label={tr("Purpose")} value={t.purpose} />
        {t.cancelled_at ? <Fact label={tr("Cancelled On")} value={dayBy(t.cancelled_at, t.cancelled_by_name)} /> : null}
        {t.cancel_reason ? <Fact wide label={tr("Why Cancelled")} value={t.cancel_reason} /> : null}
      </dl>
    </Panel>
  );
}

function Related({ t }: { t: api.TransferRecord }) {
  const canOpen = useCanOpenRoute();
  /** Where a card goes, for a reader who may open it. For anybody else it still says the name. */
  const at = (ref: string) => {
    const url = entityRoute.urlFor(ref);
    return url && canOpen(url) ? url : undefined;
  };
  const request = (label: string, id: string | null, number: string | null, status: string | null) =>
    id ? <Record360Card label={label} value={number || tr("Open the Request")} hint={status ? statusWords(status, "CASH_REQUEST") : undefined} to={at(`cash_request:${id}`)} /> : null;
  const entry = (label: string, id: string | null) => {
    const to = id ? at(`journal_entry:${id}`) : undefined;
    return to ? <Record360Card label={label} value={tr("Open the Entry")} to={to} /> : null;
  };
  return (
    <Record360Rail>
      <Record360Card label={tr("From")} value={t.source_label} to={at(`treasury_account:${t.source_account_id}`)} />
      <Record360Card label={tr("To")} value={t.target_label} hint={t.target_custodian_name || undefined} to={at(`treasury_account:${t.target_account_id}`)} />
      {request(tr("Fee Request"), t.fee_request_id, t.fee_request_number, t.fee_request_status)}
      {request(tr("Shortfall Request"), t.shortfall_request_id, t.shortfall_request_number, t.shortfall_request_status)}
      {entry(tr("Entry When Sent"), t.send_entry_id)}
      {entry(tr("Entry When Received"), t.receive_entry_id)}
    </Record360Rail>
  );
}

export function Transfer360({
  id,
  variant = "page",
  onChanged,
  onRead,
}: {
  id: string;
  variant?: "page" | "modal";
  /** The list behind a sheet reads again too. */
  onChanged?: () => void;
  onRead?: (t: api.TransferRecord) => void;
}) {
  const { data: t, loading, error, reload } = useResource(() => api.getTransfer(id), [id]);
  const refresh = useRecordRefresh([reload], onChanged);
  useTrailTitle(variant === "page" && t ? transferTitle(t) : null);
  React.useEffect(() => {
    if (t) onRead?.(t);
  }, [t, onRead]);

  if (loading) return <SkeletonTable rows={5} cols={4} />;
  if (error) return <ErrorState message={error} />;
  if (!t) return <EmptyState title={tr("Not found")} hint={tr("This transfer could not be loaded.")} />;
  return <Read t={t} variant={variant} onChanged={refresh} />;
}

function Read({ t, variant, onChanged }: { t: api.TransferRecord; variant: "page" | "modal"; onChanged: () => void }) {
  const moves = useTransferMoves(t);
  const { tone, word } = transferPill(t.status);
  const fee = Number(t.fee_amount) || 0;
  return (
    <div className="space-y-5">
      <WorksheetHeader
        variant={variant}
        title={transferTitle(t)}
        titleClassName={t.doc_number ? "num" : undefined}
        pills={<Pill tone={tone}>{word}</Pill>}
        // Its two accounts are its name until it has a number: said once.
        meta={[t.doc_number && transferRoute(t), money(t.amount, t.currency)]}
        actions={<TransferActions t={t} moves={moves} onChanged={onChanged} />}
      />
      <Standing t={t} moves={moves} />
      <KpiRow stack>
        <KpiTile label={tr("Amount Sent")} value={money(t.amount, t.currency)} />
        {t.target_currency !== t.currency ? <KpiTile label={tr("Amount That Arrives")} value={money(t.target_amount, t.target_currency)} /> : null}
        {fee > 0 ? <KpiTile label={tr("Bank Fee")} value={money(fee, t.currency)} /> : null}
      </KpiRow>
      <Details t={t} />
      <TransferSlips t={t} canAttach={moves.mayAttach} onChanged={onChanged} />
      <Related t={t} />
      <RecordDetails kind="treasury_transfer" id={t.treasury_transfer_id} readWith={t} />
    </div>
  );
}

/** The phone shell, opened over the list from `?focus=<id>`. */
export function Transfer360Modal({
  id,
  row,
  onClose,
  onChanged,
}: {
  id: string;
  /** The list's row when it holds it, so the sheet has its name at once. */
  row?: api.TreasuryTransfer | null;
  onClose: () => void;
  onChanged?: () => void;
}) {
  const [read, setRead] = React.useState<api.TransferRecord>();
  const t = read ?? row;
  return (
    <Dialog open onClose={onClose} size="xl" title={t ? transferTitle(t) : tr("Transfer")} description={t?.doc_number ? transferRoute(t) : undefined}>
      <Transfer360 id={id} variant="modal" onChanged={onChanged} onRead={setRead} />
    </Dialog>
  );
}

/** `/treasury/transfers/:transferId`: the desktop shell. */
export function Transfer360Page() {
  const { transferId = "" } = useParams();
  return (
    <Record360Page basePath={TRANSFERS_PATH} backLabel={tr("Transfers")} id={transferId}>
      <Transfer360 id={transferId} />
    </Record360Page>
  );
}
