/**
 * Deciding a leave request, the same way from the Leave queue, the request's
 * own dialog and Approvals (TIM-01, TIM-26).
 *
 * A request in an approval chain is decided by acting on the person's OWN step
 * of it: Approve on the Leave screen used to try to jump the chain, and was
 * refused every time. With no chain on, HR decides here. A rejection asks why
 * on both paths, and the employee reads the answer.
 */
import * as React from "react";
import { tr } from "@/lib/i18n";
import * as api from "@/lib/hr-api";
import { usePrompt } from "@/components/ui/use-prompt";
import { useDecideApproval } from "@/features/governance/use-decide-approval";

export type LeaveVerdict = "approve" | "reject";

export function useLeaveDecision(): [
  (r: api.LeaveRequest, verdict: LeaveVerdict) => Promise<boolean>,
  React.ReactNode,
] {
  const [act, actDialogs] = useDecideApproval();
  const [prompt, promptDialog] = usePrompt();

  const decide = React.useCallback(
    async (r: api.LeaveRequest, verdict: LeaveVerdict) => {
      const step = r.approval;
      if (step?.on_chain && step.approval_task_id) {
        return act(
          { approval_task_id: step.approval_task_id, can_override: step.can_override },
          // A step that checks rather than approves is validated.
          verdict === "reject" ? "reject" : step.action,
        );
      }
      if (verdict === "approve") {
        await api.decideLeave(r.leave_request_id, "APPROVED");
        return true;
      }
      const note = await prompt({
        title: tr("Reject this request?"),
        description: tr("The employee reads this reason."),
        label: tr("Reason for Rejection"),
        multiline: true,
        validate: (v) => (v.trim().length < 3 ? tr("Say why this is rejected.") : null),
        confirmLabel: tr("Reject Request"),
        cancelLabel: tr("Cancel"),
      });
      if (note === null) return false;
      await api.decideLeave(r.leave_request_id, "REJECTED", note);
      return true;
    },
    [act, prompt],
  );

  return [
    decide,
    <>
      {actDialogs}
      {promptDialog}
    </>,
  ];
}
