/**
 * Where the approval of the paper of something that already happened stands, in
 * one sentence (SIG-08): money received, goods in. The record counts whatever is
 * answered, so its page says this beside where the record itself stands, and
 * never in its place. A refusal is not here: `<RefusalCallout>` says why.
 */
import { approvalTurn, type PendingApproval } from "@/lib/approval-state";
import type { PaperApproval } from "@/lib/document-api";
import { dateFmt } from "@/lib/format";
import { tr, tv } from "@/lib/i18n";

export type PaperStanding = Pick<PaperApproval, "state" | "by" | "at" | "note"> | null | undefined;

export function paperSentence(paper: PaperStanding, approval?: PendingApproval | null): string | null {
  switch (paper?.state) {
    case "WAITING":
      if (approval?.may_decide) return approvalTurn(approval);
      return approval?.waits_for ? tv("Its paper waits for approval: {{who}}.", { who: approval.waits_for }) : tr("Its paper waits for approval.");
    case "APPROVED":
      return paper.by && paper.at ? tv("Its paper was approved by {{name}} on {{date}}.", { name: paper.by, date: dateFmt(paper.at) }) : tr("Its paper is approved.");
    default:
      return null;
  }
}

/** Why its paper came back, for `<RefusalCallout>`. */
export const paperRefusal = (paper: PaperStanding) => (paper?.state === "REFUSED" ? { by: paper.by ?? null, at: paper.at ?? null, note: paper.note ?? null } : null);
/** Refused, or made before papers of its kind were approved: whoever keeps the record may send it. */
export const paperToSend = (paper: PaperStanding) => paper?.state === "REFUSED" || paper?.state === "UNSENT";
