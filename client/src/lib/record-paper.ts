/**
 * The paper of what has already happened: a trip, a repair, goods in, a stock
 * count (SIG-08). The record counts at once; only its paper waits for an
 * approver, on the record's own page.
 *
 * The server sends both halves with the record (`shared/records/record-paper.js`):
 * `paper`, where it stands, and `approval`, whose turn it is while it waits.
 */
import { askPaperApproval, type PaperApproval } from "@/lib/document-api";
import type { PendingApproval } from "@/lib/approval-state";
import { dateFmt } from "@/lib/format";
import { tr, tv } from "@/lib/i18n";
import type { RecordAct } from "@/lib/use-record-act";
import type { WorksheetStep } from "@/components/worksheet";

export type WithPaper = {
  paper?: PaperApproval | null;
  approval?: PendingApproval | null;
};

/**
 * Sending the paper to its approver, when that is what comes next: it was
 * refused, or it was made before papers of its kind were approved. Null
 * otherwise, and for whoever may not change the record: the server asks for
 * the same grant.
 */
export function paperStep(docType: string, id: string, { paper }: WithPaper, may: boolean, act: RecordAct): WorksheetStep | null {
  if (!may || !paper || (paper.state !== "UNSENT" && paper.state !== "REFUSED")) return null;
  return {
    label: tr("Send for Approval"),
    onSelect: () => void act(() => askPaperApproval(docType, id), { done: tr("Sent for approval") }),
  };
}

/** For the grey line under the title: "Approved by … on 05 Jan 2027". */
export const approvedLine = ({ paper }: WithPaper): string | null =>
  paper && paper.state === "APPROVED" && paper.by ? tv("Approved by {{name}} on {{date}}", { name: paper.by, date: dateFmt(paper.at) }) : null;
