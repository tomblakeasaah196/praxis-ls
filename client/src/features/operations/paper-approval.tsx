/**
 * Where a paper of the file stands, on the transit order and on the delivery
 * note: its state and its approval, what to do about it, and where it was sent.
 */
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { Panel } from "@/components/ui/panel";
import { Pill } from "@/components/ui/pill";
import { approvalLabel, approvalTone } from "@/lib/approval-state";
import { dateTimeFmt } from "@/lib/format";
import { tr, tv } from "@/lib/i18n";
import type { PaperKind, PaperTrail } from "@/lib/operations-api";
import { Fact } from "./components";
import { paperStatus, paperTone } from "./paper-words";

type Paper = PaperTrail & { status: string };

/** Its state, and for a draft where its approval stands. */
export function PaperPills({ kind, paper }: { kind: PaperKind; paper: Paper }) {
  return (
    <>
      <Pill tone={paperTone(paper.status)}>{paperStatus(kind, paper.status)}</Pill>
      {paper.status === "DRAFT" && paper.approval_state ? (
        <Pill tone={approvalTone(paper.approval_state)}>{approvalLabel(paper.approval_state)}</Pill>
      ) : null}
    </>
  );
}

/** What a draft waits for: the approver, a correction, or a field nobody has filled. */
export function PaperCallouts({
  paper,
  blockers,
  onComplete,
}: {
  paper: Paper;
  /** What is still missing, as the server names it. */
  blockers: string[];
  /** Opens the form, for a reader who may change the paper. */
  onComplete?: () => void;
}) {
  // On a closed file a draft waits for nothing any more: its own line says so.
  if (paper.status !== "DRAFT" || paper.file_closed) return null;
  if (paper.approval_state === "PENDING")
    return (
      <Callout tone="info" title={tr("Waiting for approval.")}>
        {tr("It is locked while the approver decides. Withdraw it to change it.")}
      </Callout>
    );
  return (
    <>
      {paper.approval_state === "REJECTED" ? (
        <Callout tone="warn" title={tr("Not approved.")}>
          {paper.approval_note || tr("The approver gave no reason.")}
        </Callout>
      ) : null}
      {paper.approval_state === "APPROVED" ? (
        <Callout tone="ok" title={tr("Approved.")}>
          {tr("Send it to the client when you are ready.")}
        </Callout>
      ) : null}
      {blockers.length ? (
        <Callout
          tone="warn"
          title={tr("Not complete yet.")}
          action={
            onComplete ? (
              <Button size="sm" variant="outline" onClick={onComplete}>
                {tr("Complete It")}
              </Button>
            ) : undefined
          }
        >
          {tv("Still needed: {{what}}.", { what: blockers.map((b) => tr(b)).join(", ") })}
        </Callout>
      ) : null}
    </>
  );
}

/** Who it was emailed to, and when. Nothing at all until it has been sent. */
export function SentPanel({ paper }: { paper: PaperTrail }) {
  if (!paper.sent_at) return null;
  return (
    <Panel title={tr("Sent to the Client")}>
      <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
        <Fact label={tr("To")} value={paper.sent_to} />
        {paper.sent_cc?.length ? <Fact label={tr("Cc")} value={paper.sent_cc.join(", ")} /> : null}
        <Fact label={tr("Date")} value={dateTimeFmt(paper.sent_at)} />
        <Fact label={tr("Sent By")} value={paper.sent_by_name} />
      </dl>
    </Panel>
  );
}
