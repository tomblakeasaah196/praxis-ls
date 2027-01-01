/**
 * One leave request, opened: everything the person deciding it needs, and the
 * decision itself (TIM-18).
 *
 * Whoever approves leave used to see a name and two dates. The type, the
 * number of days, the balance, the reason ("Helps whoever decides this", said
 * the form) and the document were shown to nobody. It opens from the Leave
 * queue and from Approvals; there it is read through the approval itself, so a
 * line manager with no Leave permission can read the request that waits for
 * them, and only that one.
 *
 * Every act on a request is here since 31/12/2026 (APP-51): the row of the queue
 * carries no button and opens this. Stopping leave that is approved is HR's, so
 * it is offered from the queue and never through an approval.
 */
import * as React from "react";
import { tr, tv } from "@/lib/i18n";
import { dateFmt, money } from "@/lib/format";
import { useResource, errMsg } from "@/lib/use-resource";
import * as api from "@/lib/hr-api";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { Pill } from "@/components/ui/pill";
import { ErrorState } from "@/components/ui/states";
import { SkeletonTable } from "@/components/ui/skeleton";
import { RecordDetails } from "@/components/record-details";
import {
  daysText,
  isLeave,
  isShort,
  leaveKindLabel,
  leavePhase,
  leaveStatusLabel,
  leaveStatusTone,
  periodText,
  standingText,
  waitingText,
} from "./leave-model";
import { AccessLink } from "@/components/ui/access-link";
import { useCan } from "@/lib/route-access";
import { CancelLeaveDialog } from "./leave-cancel";
import { useLeaveDecision, type LeaveVerdict } from "./use-leave-decision";

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  if (children === null || children === undefined || children === "") return null;
  return (
    <div className="min-w-0">
      <dt className="micro">{label}</dt>
      <dd className="break-words text-sm text-foreground">{children}</dd>
    </div>
  );
}

export function LeaveRequestDialog({
  source,
  onClose,
  onDecided,
}: {
  /** The request, or the approval it waits on. */
  source: { requestId: string } | { taskId: string };
  onClose: () => void;
  onDecided: () => void;
}) {
  const id = "taskId" in source ? source.taskId : source.requestId;
  const viaTask = "taskId" in source;
  const q = useResource<api.LeaveRequest>(
    () => (viaTask ? api.leaveForApproval(id) : api.getLeave(id)),
    [viaTask, id],
    { fresh: true },
  );
  const [decide, decideDialogs] = useLeaveDecision();
  const [busy, setBusy] = React.useState<LeaveVerdict | "document" | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [stopping, setStopping] = React.useState(false);
  const can = useCan("MOD-15");
  const r = q.data;
  // The server says whose step it is; without an answer, HR's own right does.
  const mayDecide = r?.status === "REQUESTED" && (r.approval ? r.approval.can_act : !viaTask && can("approve"));
  // Cancel is `edit` on MOD-15 (POST /leave/:id/cancel).
  const mayStop = !viaTask && r?.status === "APPROVED" && can("edit");

  async function run(verdict: LeaveVerdict) {
    if (!r) return;
    setBusy(verdict);
    setError(null);
    try {
      if (await decide(r, verdict)) {
        onDecided();
        onClose();
      }
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(null);
    }
  }
  async function openDocument() {
    setBusy("document");
    setError(null);
    try {
      await api.openLeaveDocument(source);
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(null);
    }
  }

  const short = isShort(r?.standing);
  if (stopping && r)
    return (
      <CancelLeaveDialog
        request={r}
        onClose={() => setStopping(false)}
        onDone={() => {
          onDecided();
          onClose();
        }}
      />
    );
  return (
    <Modal open onClose={onClose} title={r?.employee_name || tr("Leave Request")}>
      {decideDialogs}
      {q.error ? (
        <ErrorState message={q.error} />
      ) : !r ? (
        <SkeletonTable cols={2} rows={4} />
      ) : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <Pill tone={leaveStatusTone(r.status)}>{leaveStatusLabel(r.status)}</Pill>
            {r.status === "REQUESTED" && waitingText(r.approval) && (
              <span className="text-sm text-muted-foreground">{waitingText(r.approval)}</span>
            )}
          </div>
          <dl className="grid gap-3 sm:grid-cols-2">
            <Fact label={tr("Type")}>
              {isLeave(r) && r.leave_type_name ? tr(r.leave_type_name) : leaveKindLabel(r.kind)}
            </Fact>
            <Fact label={tr("Period")}>
              {periodText(r.starts_on, r.ends_on)}
              {(r.half_day_start || r.half_day_end) && (
                <span className="block text-xs text-muted-foreground">
                  {[
                    r.half_day_start ? tr("First day is a half day") : null,
                    r.half_day_end ? tr("Last day is a half day") : null,
                  ].filter(Boolean).join(", ")}
                </span>
              )}
            </Fact>
            {isLeave(r) && Number(r.days) > 0 && <Fact label={tr("Working Days")}>{daysText(r.days)}</Fact>}
            {standingText(r.standing) && (
              <Fact label={tr("Leave Balance")}>
                <span className={short ? "font-semibold text-destructive" : undefined}>{standingText(r.standing)}</span>
              </Fact>
            )}
            {Number(r.amount) > 0 && <Fact label={tr("Amount")}>{money(r.amount)}</Fact>}
            <Fact label={tr("Asked On")}>{r.created_at ? dateFmt(r.created_at) : ""}</Fact>
            <Fact label={tr("Decided By")}>{r.decided_by_name}</Fact>
            {r.booked_ends_on && (
              <Fact label={tr("Ended Early")}>
                {tv("Approved to {{date}}, {{days}}", { date: dateFmt(r.booked_ends_on), days: daysText(r.booked_days) })}
              </Fact>
            )}
          </dl>
          <dl className="space-y-3">
            <Fact label={tr("Reason")}>{r.reason}</Fact>
            <Fact label={tr("Why It Was Rejected")}>{r.decision_note}</Fact>
            <Fact label={r.status === "CANCELLED" ? tr("Why It Was Cancelled") : tr("Why It Ended Early")}>{r.cancel_note}</Fact>
          </dl>
          <RecordDetails kind="leave_allowance" id={r.leave_request_id} readWith={r} />
          {r.document_vault_id && (
            <Button size="sm" variant="outline" loading={busy === "document"} onClick={() => void openDocument()}>
              {tr("Open the Document")}
            </Button>
          )}
          {short && mayDecide && (
            <p className="text-sm text-destructive">{tr("Approving this would overdraw the balance, so it will be refused.")}</p>
          )}
          {error && <ErrorState message={error} />}
          <div className="flex flex-wrap justify-end gap-2 pt-1">
            {r.status === "REQUESTED" && !mayDecide && !viaTask && r.approval?.on_chain && (
              <AccessLink
                to={`/approvals?focus=${r.approval.approval_task_id}`}
                className="mr-auto self-center text-sm font-medium text-primary-ink hover:underline"
              >
                {tr("Open in Approvals")}
              </AccessLink>
            )}
            {mayStop && (
              <Button variant="outline" onClick={() => setStopping(true)}>
                {leavePhase(r) === "running" ? tr("End Early") : isLeave(r) ? tr("Cancel Leave") : tr("Cancel Mission")}
              </Button>
            )}
            {mayDecide ? (
              <>
                <Button variant="outline" disabled={busy !== null} loading={busy === "reject"} onClick={() => void run("reject")}>
                  {tr("Reject")}
                </Button>
                <Button disabled={busy !== null} loading={busy === "approve"} onClick={() => void run("approve")}>
                  {r.approval?.action === "validate" ? tr("Validate") : tr("Approve")}
                </Button>
              </>
            ) : (
              <Button variant="outline" onClick={onClose}>
                {tr("Close")}
              </Button>
            )}
          </div>
        </div>
      )}
    </Modal>
  );
}
