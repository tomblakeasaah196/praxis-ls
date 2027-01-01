/**
 * One leave request, opened: everything the person deciding it needs, and the
 * decision itself (TIM-18).
 *
 * Whoever approves leave used to see a name and two dates. The type, the
 * number of days, the balance, the reason ("Helps whoever decides this", said
 * the form) and the document were shown to nobody. It opens from the Leave
 * queue. From Approvals and Today the same facts (`leave-request-facts.tsx`) open
 * in the Review window, read through the approval itself, so a line manager with
 * no Leave permission can read the request that waits for them, and only that one.
 *
 * Every act on a request is here since 31/12/2026 (APP-51): the row of the queue
 * carries no button and opens this. Stopping leave that is approved is HR's, so
 * it is offered here and never through an approval.
 */
import * as React from "react";
import { tr } from "@/lib/i18n";
import { useResource, errMsg } from "@/lib/use-resource";
import * as api from "@/lib/hr-api";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { Pill } from "@/components/ui/pill";
import { ErrorState } from "@/components/ui/states";
import { SkeletonTable } from "@/components/ui/skeleton";
import { isLeave, leavePhase, leaveStatusLabel, leaveStatusTone, waitingText } from "./leave-model";
import { LeaveRequestFacts } from "./leave-request-facts";
import { AccessLink } from "@/components/ui/access-link";
import { useCan } from "@/lib/route-access";
import { CancelLeaveDialog } from "./leave-cancel";
import { useLeaveDecision, type LeaveVerdict } from "./use-leave-decision";

export function LeaveRequestDialog({
  source,
  onClose,
  onDecided,
}: {
  source: { requestId: string };
  onClose: () => void;
  onDecided: () => void;
}) {
  const id = source.requestId;
  const q = useResource<api.LeaveRequest>(() => api.getLeave(id), [id], { fresh: true });
  const [decide, decideDialogs] = useLeaveDecision();
  const [busy, setBusy] = React.useState<LeaveVerdict | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [stopping, setStopping] = React.useState(false);
  const can = useCan("MOD-15");
  const r = q.data;
  // The server says whose step it is; without an answer, HR's own right does.
  const mayDecide = r?.status === "REQUESTED" && (r.approval ? r.approval.can_act : can("approve"));
  // Cancel is `edit` on MOD-15 (POST /leave/:id/cancel).
  const mayStop = r?.status === "APPROVED" && can("edit");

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
          <LeaveRequestFacts request={r} source={source} deciding={mayDecide} />
          {error && <ErrorState message={error} />}
          <div className="flex flex-wrap justify-end gap-2 pt-1">
            {r.status === "REQUESTED" && !mayDecide && r.approval?.on_chain && (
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
