/**
 * What can be done to a payroll, in the order it happens: compute it, send it
 * for approval, answer that approval, validate it, ask for the money.
 *
 * ── ONE NEXT STEP ───────────────────────────────────────────────────────────
 *
 * The same buttons as every other worksheet (owner, 31/12/2026, APP-50):
 * `<WorksheetActions>` draws them. Moving a button changed nobody's right to
 * press it. A payroll somebody's pay has moved on since is computed again before
 * anything else, because the server refuses to send it (PAY-13).
 *
 * ── WHO ANSWERS IT ──────────────────────────────────────────────────────────
 *
 * On an approval chain, whoever its step waits for. With none, whoever may
 * approve payroll and did not submit this one, the CEO apart. The server says
 * which: Approvals only opens such a run, so an answer that is not offered here
 * is offered nowhere.
 */
import * as React from "react";
import { transitionActions } from "@praxis/shared";
import { RequestPaymentDialog } from "@/components/request-payment-dialog";
import { WorksheetActions, type WorksheetStep } from "@/components/worksheet";
import type { DecideAction } from "@/features/governance/use-decide-approval";
import type { PendingApproval } from "@/lib/approval-state";
import type * as api from "@/lib/hr-api";
import { tr, tv } from "@/lib/i18n";
import { useCan, useCanMove } from "@/lib/route-access";
import { PayListModal } from "./payroll-pay-list";
import { francs } from "./payroll-shared";

export type PayrollAct = "compute" | "submit" | "approve" | "reject" | "validate" | "post" | "restart" | "cancel" | "discard";

export function PayrollRunActions({
  run: d,
  month,
  approval,
  toPost,
  busy,
  onAct,
  onChanged,
}: {
  run: api.PayrollRunDetail;
  /** "January 2027". */
  month: string;
  approval: PendingApproval | null;
  /** Validated without the ledger entry it should have. */
  toPost: boolean;
  /** The act that is running. */
  busy: string | null;
  onAct: (act: PayrollAct) => Promise<void>;
  onChanged: () => void;
}) {
  const can = useCan("MOD-17");
  const mayMove = useCanMove("MOD-17", transitionActions.payrollStatus);
  const finance = useCan("MOD-49");
  // Account numbers in full: the three rights its route asks for (PAY-57).
  const mayReadPayList = can("approve") || finance("approve") || finance("edit");
  const [open, setOpen] = React.useState<"pay" | "pay-list" | null>(null);
  const close = () => setOpen(null);

  const step = (act: PayrollAct, label: string): WorksheetStep => ({ label, onSelect: () => void onAct(act), loading: busy === act });
  const { status } = d;
  const started = status === "OPEN" || status === "COMPUTED";
  const validated = status === "VALIDATED" || status === "DISBURSED";
  // A company payroll cannot prepare is refused every time: not offered.
  const compute = started && can("edit") && d.blocked?.code !== "PAYROLL_COUNTRY" ? step("compute", status === "OPEN" ? tr("Compute Payslips") : tr("Recompute")) : null;
  const moved = Boolean(d.changed?.length || d.blocked);
  const left = d.payment ? d.payment.left : (d.summary?.totals.net ?? 0);
  const pay = status === "VALIDATED" && can("approve") && (!d.payment || left > 0) ? { label: tr("Request Payment"), onSelect: () => setOpen("pay") } : null;

  let next: WorksheetStep | null = null;
  if (status === "COMPUTED" && !moved) next = mayMove("SUBMITTED") ? step("submit", tr("Submit for Approval")) : null;
  else if (started) next = compute;
  else if (status === "APPROVED") next = mayMove("VALIDATED") ? step("validate", tr("Validate and Post")) : null;
  else if (toPost && can("approve")) next = step("post", tr("Post to the Ledger"));
  else if (validated) next = pay;
  else if (status === "REJECTED") next = can("create") && d.entity_id ? step("restart", tv("Start {{month}} Again", { month })) : null;

  return (
    <WorksheetActions
      menuLabel={tr("Payroll actions")}
      approval={approval}
      onDecide={approval?.on_record ? (action: DecideAction) => onAct(action === "reject" ? "reject" : "approve") : undefined}
      next={next}
      more={[compute !== next && compute, pay !== next && pay, validated && mayReadPayList && { label: tr("Pay List"), onSelect: () => setOpen("pay-list") }]}
      destructive={[
        status === "APPROVED" && mayMove("REJECTED") && { label: tr("Reject"), onSelect: () => void onAct("reject") },
        status === "VALIDATED" && can("approve") && !(d.payment && d.payment.paid > 0) && { label: tr("Cancel This Payroll"), onSelect: () => void onAct("cancel") },
        started && !d.cancelled_at && can("edit") && { label: tr("Discard Payroll"), onSelect: () => void onAct("discard") },
      ]}
      busy={Boolean(busy)}
      onChanged={onChanged}
    >
      {open === "pay" ? (
        <RequestPaymentDialog
          source={{ source_kind: "PAYROLL", source_id: d.payroll_run_id }}
          title={tr("Ask for the payment of this payroll?")}
          body={tv("Finance is asked to pay {{amount}} for {{month}}. Nothing leaves until they approve and pay it.", { amount: francs(left), month })}
          onDone={onChanged}
          onClose={close}
        />
      ) : null}
      {open === "pay-list" ? <PayListModal runId={d.payroll_run_id} period={d.period_code} onClose={close} /> : null}
    </WorksheetActions>
  );
}
