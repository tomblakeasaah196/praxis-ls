/**
 * Where a delivery note stands: the four steps of its road, one sentence on the
 * step it is at, how many containers its file has left, what stops it if anything
 * does, and the two signatures it needs. The transit order's own standing, for
 * the paper the client signs when the goods arrive (DEL-01).
 *
 * The same on the note's page and beside its document.
 */
import { Callout } from "@/components/ui/callout";
import { Card } from "@/components/ui/card";
import { StepBar } from "@/components/ui/workflow";
import { ReturnedCopyOnRecord } from "@/features/vault/returned-copy";
import { num } from "@/lib/format";
import { tr, tv } from "@/lib/i18n";
import type { DeliveryNote, DeliveryProgress } from "@/lib/operations-api";
import { noteSignatures, noteStep } from "./delivery-note-model";
import { containersLeft } from "./containers-left";
import { StepsLeft } from "./delivery-note-steps";
import { PaperCallouts } from "./paper-approval";
import { PaperSignatures } from "./paper-signatures";
import { paperHint } from "./paper-words";

export function NoteStanding({
  note,
  progress,
  onChanged,
}: {
  note: DeliveryNote;
  /** The containers of its file, where it has any. */
  progress?: DeliveryProgress | null;
  onChanged: () => void;
}) {
  const step = noteStep(note);
  const counted = progress && progress.captures_containers && progress.total > 0 ? progress : null;
  return (
    <div className="space-y-4">
      <Card className="space-y-2 p-4">
        {step ? (
          <StepBar
            current={step}
            steps={[
              { key: "PREPARE", label: tr("Prepare") },
              { key: "APPROVE", label: tr("Approve") },
              { key: "SEND", label: tr("Send and Sign") },
              { key: "SIGNED", label: tr("Delivered") },
            ]}
          />
        ) : null}
        <p className="text-sm text-foreground">{paperHint("DELIVERY_NOTE", note)}</p>
        {counted ? (
          <p className="text-sm text-muted-foreground">
            {tv("Containers Left: {{left}} of {{total}}", { left: num(containersLeft(counted)), total: num(counted.total) })}
            {counted.in_transit ? ` (${tv("out with a driver: {{n}}", { n: num(counted.in_transit) })})` : ""}
          </p>
        ) : null}
      </Card>

      <StepsLeft note={note} onChanged={onChanged} />
      {/* Waiting for approval is said in the sentence above, with whose turn it is. */}
      {note.approval_state === "PENDING" ? null : <PaperCallouts paper={note} blockers={note.issue_blockers || []} />}
      {note.status === "CANCELLED" && note.cancel_reason ? (
        <Callout tone="bad" title={tr("Cancelled.")}>
          {note.cancel_reason}
        </Callout>
      ) : null}
      <ReturnedCopyOnRecord entityRef={`delivery_note:${note.delivery_note_id}`} asked={Boolean(note.out_for_signature)} onChanged={onChanged} />
      <PaperSignatures order={noteSignatures(note)} />
    </div>
  );
}
