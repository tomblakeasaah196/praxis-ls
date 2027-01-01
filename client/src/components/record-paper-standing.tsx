/**
 * Whose turn it is, or why its paper was refused, over the body of a record
 * whose paper is approved after the fact (`lib/record-paper.ts`). The buttons
 * are in `<WorksheetActions>`; this is the sentence beside them. Nothing is
 * drawn when nobody is waited for.
 */
import { Callout } from "@/components/ui/callout";
import { approvalTurn } from "@/lib/approval-state";
import { dateFmt } from "@/lib/format";
import { tr, tv } from "@/lib/i18n";
import type { WithPaper } from "@/lib/record-paper";

export function PaperStanding({ paper, approval }: WithPaper) {
  if (approval)
    return (
      <Callout tone="info" title={tr("Waiting for Approval")}>
        {approvalTurn(approval)}
      </Callout>
    );
  if (paper?.state === "REFUSED")
    return (
      <Callout tone="warn" title={tr("Not Approved")}>
        <p>{paper.by ? tv("Refused by {{name}} on {{date}}.", { name: paper.by, date: dateFmt(paper.at) }) : tr("It was refused.")}</p>
        {paper.note ? <p className="mt-1 break-words">{paper.note}</p> : null}
      </Callout>
    );
  return null;
}
