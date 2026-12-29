/**
 * Where the approval of a paper stands, on its page (SIG-08). Whoever may answer
 * reads Approve and Reject here, as on the Approvals list, and approving signs it.
 *
 * Money received, goods in, a stock count, a trip, a repair: what it records
 * counts whatever is decided here. Only the paper waits, and prints NOT APPROVED
 * until its approver answers.
 *
 * A credit note (`counts` false) has no effect until it is approved. Refused, it
 * is a draft again, corrected and submitted where it is kept. A letter to a bank
 * or a client (`final`) is not corrected: a new one is written.
 *
 * Send for Approval is for a paper that was refused, and for one made before its
 * kind was approved: nobody was ever asked about that one, and it prints as it did.
 */
import * as React from "react";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { InfoHint } from "@/components/ui/info-hint";
import { useToast } from "@/components/ui/toast";
import { useDecideApproval, type DecideAction } from "@/features/governance/use-decide-approval";
import { askPaperApproval, type PaperApproval as Approval } from "@/lib/document-api";
import { dateFmt } from "@/lib/format";
import { tr, tv } from "@/lib/i18n";
import { useCan } from "@/lib/route-access";
import { errMsg } from "@/lib/use-resource";

export function PaperApproval({
  docType,
  id,
  approval,
  moduleKey,
  onChanged,
}: {
  docType: string;
  id: string;
  approval: Approval;
  /** Whose record it is: whoever may change it may send it. */
  moduleKey: string;
  onChanged: () => void;
}) {
  const can = useCan(moduleKey);
  const toast = useToast();
  const [decide, dialogs] = useDecideApproval();
  const [busy, setBusy] = React.useState<DecideAction | "ask" | null>(null);

  async function run(what: NonNullable<typeof busy>, act: () => Promise<unknown>) {
    setBusy(what);
    try {
      await act();
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setBusy(null);
      onChanged();
    }
  }

  const answer = (action: DecideAction) => run(action, () => decide(approval, action));
  const ask = can("edit") && (
    <Button
      variant="outline"
      className="w-full"
      loading={busy === "ask"}
      disabled={!!busy}
      onClick={() => void run("ask", async () => {
        await askPaperApproval(docType, id);
        toast.success(tr("Sent for approval"));
      })}
    >
      {tr("Send for Approval")}
    </Button>
  );
  const counts = approval.counts !== false;
  const about = (
    <InfoHint label={tr("About the Approval of This Paper")} side="left">
      {counts
        ? tr("What this paper records already counts. The paper is what is approved: its approver signs it, and it then prints a code anyone can check.")
        : tr("It has no effect until it is approved. Its approver signs it, and it then prints a code anyone can check.")}
    </InfoHint>
  );

  if (approval.state === "WAITING") {
    return (
      <>
        <Callout tone="info" title={<span className="inline-flex items-center gap-1.5">{tr("Waiting for Approval")} {about}</span>}>
          {approval.may_decide
            ? tr("It is your turn to approve it.")
            : approval.waits_for
              ? tv("Waiting for {{name}}.", { name: approval.waits_for })
              : counts
                ? tr("It prints as not approved until then.")
                : tr("It has no effect until then.")}
        </Callout>
        {approval.may_decide && (
          <div className="grid grid-cols-2 gap-2">
            <Button loading={busy === "approve"} disabled={!!busy} onClick={() => void answer("approve")}>
              {tr("Approve")}
            </Button>
            <Button variant="outline" loading={busy === "reject"} disabled={!!busy} onClick={() => void answer("reject")}>
              {tr("Reject")}
            </Button>
          </div>
        )}
        {dialogs}
      </>
    );
  }
  if (approval.state === "REFUSED") {
    return (
      <>
        <Callout tone="warn" title={<span className="inline-flex items-center gap-1.5">{tr("Not Approved")} {about}</span>}>
          <p>{approval.by ? tv("Refused by {{name}} on {{date}}.", { name: approval.by, date: dateFmt(approval.at) }) : tr("It was refused.")}</p>
          {approval.note && <p className="mt-1 break-words">{approval.note}</p>}
          {!counts && <p className="mt-1">{approval.final ? tr("It stays refused. Write a new one instead.") : tr("Correct it, then submit it again.")}</p>}
        </Callout>
        {counts && ask}
      </>
    );
  }
  if (approval.state === "OPEN") {
    return (
      <Callout tone="info" title={<span className="inline-flex items-center gap-1.5">{tr("Not Approved Yet")} {about}</span>}>
        {tr("It goes for approval once it is finished.")}
      </Callout>
    );
  }
  if (approval.state === "UNSENT" && ask) {
    return (
      <div className="flex items-center gap-2">
        <div className="min-w-0 flex-1">{ask}</div>
        <InfoHint label={tr("About Send for Approval")} side="left">
          {tr("It was made before papers of this kind were approved. Once approved, its approver signs it.")}
        </InfoHint>
      </div>
    );
  }
  return null;
}
