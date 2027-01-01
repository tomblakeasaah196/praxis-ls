/**
 * Where the approval of a paper stands, beside it (SIG-08). It is answered, and
 * sent again, from the buttons at the top of the page (`paper-actions.tsx`).
 *
 * Money received, goods in, a stock count, a trip, a repair: what it records
 * counts whatever is decided here. Only the paper waits, and prints NOT APPROVED
 * until its approver answers.
 *
 * A credit note (`counts` false) has no effect until it is approved. Refused, it
 * is a draft again, corrected and submitted where it is kept. A letter to a bank
 * or a client (`final`) is not corrected: a new one is written.
 */
import { Callout } from "@/components/ui/callout";
import { InfoHint } from "@/components/ui/info-hint";
import { type PaperApproval as Approval } from "@/lib/document-api";
import { dateFmt } from "@/lib/format";
import { tr, tv } from "@/lib/i18n";

export function PaperApproval({ approval }: { approval: Approval }) {
  const counts = approval.counts !== false;
  const about = (
    <InfoHint label={tr("About the Approval of This Paper")} side="left">
      {counts
        ? tr("What this paper records already counts. The paper is what is approved: its approver signs it, and it then prints a code anyone can check.")
        : tr("It has no effect until it is approved. Its approver signs it, and it then prints a code anyone can check.")}
    </InfoHint>
  );

  const title = (words: string) => (
    <span className="inline-flex items-center gap-1.5">
      {words} {about}
    </span>
  );

  if (approval.state === "WAITING") {
    return (
      <Callout tone="info" title={title(tr("Waiting for Approval"))}>
        {approval.may_decide
          ? tr("It is your turn to approve it.")
          : approval.waits_for
            ? tv("Waiting for {{name}}.", { name: approval.waits_for })
            : counts
              ? tr("It prints as not approved until then.")
              : tr("It has no effect until then.")}
      </Callout>
    );
  }
  if (approval.state === "REFUSED") {
    return (
      <Callout tone="warn" title={title(tr("Not Approved"))}>
        <p>{approval.by ? tv("Refused by {{name}} on {{date}}.", { name: approval.by, date: dateFmt(approval.at) }) : tr("It was refused.")}</p>
        {approval.note && <p className="mt-1 break-words">{approval.note}</p>}
        {!counts && <p className="mt-1">{approval.final ? tr("It stays refused. Write a new one instead.") : tr("Correct it, then submit it again.")}</p>}
      </Callout>
    );
  }
  if (approval.state === "OPEN") {
    return (
      <Callout tone="info" title={title(tr("Not Approved Yet"))}>
        {tr("It goes for approval once it is finished.")}
      </Callout>
    );
  }
  return null;
}
