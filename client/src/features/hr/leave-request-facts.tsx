/**
 * What whoever decides a leave request has to read (TIM-18): the type, the days,
 * the balance, the reason and the document. In the request's own window and in
 * the Review window of Approvals, where it takes the place of a printed paper.
 */
import * as React from "react";
import { tr, tv } from "@/lib/i18n";
import { dateFmt, money } from "@/lib/format";
import * as api from "@/lib/hr-api";
import { errMsg } from "@/lib/use-resource";
import { Button } from "@/components/ui/button";
import { ErrorState } from "@/components/ui/states";
import { RecordDetails } from "@/components/record-details";
import { daysText, isLeave, isShort, leaveKindLabel, periodText, standingText } from "./leave-model";

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  if (children === null || children === undefined || children === "") return null;
  return (
    <div className="min-w-0">
      <dt className="micro">{label}</dt>
      <dd className="break-words text-sm text-foreground">{children}</dd>
    </div>
  );
}

export function LeaveRequestFacts({
  request: r,
  source,
  deciding = Boolean(r.approval?.can_act),
}: {
  request: api.LeaveRequest;
  /** Where it was read from: its document is fetched the same way. */
  source: { requestId: string } | { taskId: string };
  /** The reader is the one who answers it now: told when the balance would not allow it. */
  deciding?: boolean;
}) {
  const [opening, setOpening] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const short = isShort(r.standing);

  async function openDocument() {
    setOpening(true);
    setError(null);
    try {
      await api.openLeaveDocument(source);
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setOpening(false);
    }
  }

  return (
    <div className="space-y-4">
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
        <Button size="sm" variant="outline" loading={opening} onClick={() => void openDocument()}>
          {tr("Open the Document")}
        </Button>
      )}
      {short && deciding && (
        <p className="text-sm text-destructive">{tr("Approving this would overdraw the balance, so it will be refused.")}</p>
      )}
      {error && <ErrorState message={error} />}
    </div>
  );
}
