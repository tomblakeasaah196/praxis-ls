/**
 * Deciding one approval, the same way from every surface that offers it: the
 * Approvals queue and the Awaiting Me panel on Today.
 *
 * Two rules live here so that neither surface can forget them:
 *
 *  - A rejection always says why (owner, 10/12/2026). The requester reads the
 *    reason to know what to change, so the prompt will not submit without one,
 *    and the server refuses a rejection without one too.
 *  - The CEO may decide an item they raised (APR-01), but is asked once first:
 *    "You raised this. Approve it as CEO?". The decision is then written to the
 *    audit log as a CEO override. When the row already says so (`can_override`)
 *    the question comes before the request; otherwise the server's
 *    CEO_OVERRIDE_CONFIRM answer asks it, and the decision is sent again.
 */
import * as React from "react";
import { tr } from "@/lib/i18n";
import { ApiError, tenant } from "@/lib/api-client";
import { useToast } from "@/components/ui/toast";
import { useConfirm } from "@/components/ui/use-confirm";
import { usePrompt } from "@/components/ui/use-prompt";

export type DecideAction = "validate" | "approve" | "reject";

export type DecidableTask = {
  approval_task_id?: string;
  id?: string;
  can_override?: boolean | null;
};

/** Written out whole, so each one is a dictionary key and reads in French. */
const OVERRIDE_TITLE: Record<DecideAction, string> = {
  validate: "You raised this. Validate it as CEO?",
  approve: "You raised this. Approve it as CEO?",
  reject: "You raised this. Reject it as CEO?",
};
const OVERRIDE_BUTTON: Record<DecideAction, string> = {
  validate: "Validate as CEO",
  approve: "Approve as CEO",
  reject: "Reject as CEO",
};

export function useDecideApproval(): [
  (task: DecidableTask, action: DecideAction) => Promise<boolean>,
  React.ReactNode,
] {
  const [prompt, promptDialog] = usePrompt();
  const [confirm, confirmDialog] = useConfirm();
  const toast = useToast();

  const askOverride = React.useCallback(
    (action: DecideAction) =>
      confirm({
        title: tr(OVERRIDE_TITLE[action]),
        body: tr("Someone else would normally decide it. Your decision is recorded in the audit ledger as a CEO decision on your own item."),
        confirmLabel: tr(OVERRIDE_BUTTON[action]),
        cancelLabel: tr("Leave It"),
      }),
    [confirm],
  );

  const decide = React.useCallback(
    async (task: DecidableTask, action: DecideAction) => {
      const id = String(task.approval_task_id || task.id || "");
      if (!id) return false;
      let note: string | undefined;
      if (action === "reject") {
        const typed = await prompt({
          title: tr("Reject this request?"),
          description: tr("The requester reads this reason to know what to change."),
          label: tr("Reason for Rejection"),
          multiline: true,
          validate: (v) => (v.trim().length < 3 ? tr("Say why this is rejected.") : null),
          confirmLabel: tr("Reject Request"),
        });
        if (typed === null) return false;
        note = typed;
      }
      let override = false;
      if (task.can_override) {
        if (!(await askOverride(action))) return false;
        override = true;
      }
      const send = (ceo: boolean) =>
        tenant<{ advanced?: boolean } | null>(`/approvals/${id}/act`, {
          method: "POST",
          body: { action, note, ...(ceo ? { ceo_override: true } : {}) },
        });
      let done: { advanced?: boolean } | null;
      try {
        done = await send(override);
      } catch (e) {
        if (!override && e instanceof ApiError && e.code === "CEO_OVERRIDE_CONFIRM") {
          if (!(await askOverride(action))) return false;
          done = await send(true);
        } else {
          throw e;
        }
      }
      // More steps to come: the record still reads as waiting, so say that the
      // answer counted.
      if (done?.advanced) toast.success(tr("Your answer is recorded. The next person in the chain decides now."));
      return true;
    },
    [prompt, askOverride, toast],
  );

  return [
    decide,
    <>
      {promptDialog}
      {confirmDialog}
    </>,
  ];
}
