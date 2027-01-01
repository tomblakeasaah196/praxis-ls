/**
 * Send for Approval, Withdraw and Issue for a paper of the file: the same three
 * questions on the transit order and on the delivery note, asked before
 * anything happens and answered by one toast.
 */
import * as React from "react";
import { useConfirm } from "@/components/ui/use-confirm";
import { useToast } from "@/components/ui/toast";
import type { ApprovalState } from "@/lib/approval-state";
import { tr } from "@/lib/i18n";
import type { PaperKind } from "@/lib/operations-api";
import { errMsg } from "@/lib/use-resource";
import { paperWord } from "./paper-words";

type Paper = { approval_state?: ApprovalState | null };

export function usePaperApproval({
  kind,
  id,
  submit,
  withdraw,
  issue,
  asks = true,
  caution = "",
  onDone,
}: {
  kind: PaperKind;
  id: string;
  submit: (id: string) => Promise<Paper>;
  withdraw: (id: string) => Promise<Paper>;
  issue: (id: string) => Promise<Paper>;
  /** Whether a chain applies. Without one nobody is asked: it is approved at once, and the question says so. */
  asks?: boolean | null;
  /** What the paper lacks, said in the same question before it goes. */
  caution?: string;
  onDone: () => void;
}) {
  const toast = useToast();
  const [confirm, dialog] = useConfirm();
  const [busy, setBusy] = React.useState(false);

  /** `said` is what the toast says of the paper as it came back. */
  async function act(call: (id: string) => Promise<Paper>, said: (p: Paper) => string) {
    setBusy(true);
    try {
      toast.success(said(await call(id)));
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setBusy(false);
      // On a refusal too: it is most often somebody else's change, and the page
      // has to show it.
      onDone();
    }
  }

  return {
    busy,
    /** Render it once on the page: the questions open in it. */
    dialog,
    async onSubmit() {
      const body = (what: string) => [what, caution].filter(Boolean).join(" ");
      const ok = await confirm(asks === false ? {
        title: paperWord(kind, "issueTitle"),
        body: body(paperWord(kind, "noChain")),
        confirmLabel: paperWord(kind, "issueLabel"),
      } : {
        title: paperWord(kind, "submitTitle"),
        body: body(tr("It goes to the approval chain and is locked while it waits. Once approved, you can send it to the client.")),
        confirmLabel: tr("Send for Approval"),
      });
      // With no chain switched on, a paper is approved as it stands.
      if (ok) await act(submit, (p) => (p.approval_state === "APPROVED" ? tr("Approved") : tr("Sent for approval")));
    },
    async onWithdraw() {
      const ok = await confirm({
        title: tr("Withdraw from approval?"),
        body: paperWord(kind, "withdrawBody"),
        confirmLabel: tr("Withdraw"),
        cancelLabel: tr("Keep Waiting"),
      });
      if (ok) await act(withdraw, () => tr("Withdrawn from approval"));
    },
    async onIssue() {
      const ok = await confirm({
        title: paperWord(kind, "issueTitle"),
        body: tr("It gets its number and can no longer be changed. You can still send it to the client later."),
        confirmLabel: paperWord(kind, "issueLabel"),
      });
      if (ok) await act(issue, () => tr("Issued"));
    },
  };
}
