/**
 * What holds a delivery note (owner decision, 31/12/2026): the steps its file has
 * to finish before the goods leave, which each service says itself in Service
 * Stages. Said on the page, before anybody presses Send for Approval, with the
 * way to them.
 *
 * Only the CEO lets a note through without them, with a reason that its history
 * and its file's keep. Until it is sent for approval the page says that too, so
 * its approver knows what they are signing.
 */
import * as React from "react";
import { useShell } from "@/app/layout/shell-context";
import { AccessLink } from "@/components/ui/access-link";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { dateFmt } from "@/lib/format";
import { tr, tv } from "@/lib/i18n";
import * as api from "@/lib/operations-api";
import { AskDialog } from "./ask-dialog";
import { milestonesAreNext, milestonesPath, stepNames } from "./delivery-note-model";

type Note = api.DeliveryNote;

/** To the milestones of its file, where the steps are finished. */
function MilestonesLink({ note }: { note: Note }) {
  if (!note.dossier_id) return null;
  return (
    <AccessLink
      to={milestonesPath(note)}
      className="btn-surface inline-flex h-9 items-center rounded-lg px-3 text-[13px] no-underline"
    >
      {tr("Open the Milestones")}
    </AccessLink>
  );
}

export function StepsLeft({ note, onChanged }: { note: Note; onChanged: () => void }) {
  const { access } = useShell();
  const [asking, setAsking] = React.useState(false);
  if (note.status !== "DRAFT" || note.file_closed) return null;
  const steps = stepNames(note);
  if (!steps)
    return note.let_through_at ? (
      <Callout
        tone="info"
        title={
          note.let_through_by_name
            ? tv("Let through by {{name}} on {{date}}, before the steps of its file were done.", { name: note.let_through_by_name, date: dateFmt(note.let_through_at) })
            : tv("Let through on {{date}}, before the steps of its file were done.", { date: dateFmt(note.let_through_at) })
        }
      >
        {note.let_through_reason}
      </Callout>
    ) : null;
  return (
    <>
      <Callout
        tone="warn"
        title={tr("The goods cannot leave yet.")}
        action={
          <div className="flex flex-wrap gap-2">
            {milestonesAreNext(note) ? null : <MilestonesLink note={note} />}
            {access.isCeo ? (
              <Button size="sm" variant="outline" onClick={() => setAsking(true)}>
                {tr("Let It Through")}
              </Button>
            ) : null}
          </div>
        }
      >
        {tv("Still to be done on the file: {{steps}}.", { steps })}{" "}
        {access.isCeo ? tr("You can let this note through before, with a reason.") : tr("Only the CEO can let this note through before.")}
      </Callout>
      {asking ? (
        <AskDialog
          title={tr("Let This Delivery Note Through")}
          body={tv("Still to be done on the file: {{steps}}. The note can be sent for approval all the same. Your reason stays in the history of the note and of its file.", { steps })}
          label={tr("Reason")}
          placeholder={tr("e.g. The shipping line released the goods by phone")}
          confirmLabel={tr("Let It Through")}
          act={(reason) => api.letDeliveryNoteThrough(note.delivery_note_id, reason)}
          onDone={onChanged}
          onClose={() => setAsking(false)}
        />
      ) : null}
    </>
  );
}
