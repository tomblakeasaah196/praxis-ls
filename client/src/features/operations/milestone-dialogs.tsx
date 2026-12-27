/**
 * The windows a stage of a file opens: complete it, reopen it, write a note on it,
 * take it off the file, word what the public tracking page says about it. The one
 * that asks for its document is milestone-document.tsx; adding a stage or changing
 * one is milestone-stage-form.tsx.
 */
import * as React from "react";
import { Checkbox } from "@/components/ui/checkbox";
import { ConfirmDialog, Dialog } from "@/components/ui/dialog";
import { FormButtons } from "@/components/ui/form-buttons";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/ui/modal";
import { ErrorState } from "@/components/ui/states";
import { Textarea } from "@/components/ui/textarea";
import { tr, tv } from "@/lib/i18n";
import { errMsg } from "@/lib/use-resource";
import { useCloseGuard } from "@/lib/use-close-guard";
import * as api from "@/lib/operations-api";
import { AskDialog } from "./ask-dialog";
import { documentName, stageName } from "./milestone-words";
import { StartNext } from "./start-next";

type Milestone = api.MilestoneInstance;
type StageWindow = { milestone: Milestone; onClose: () => void; onDone: () => void };

/** Whether the client reads it from their portal: the same box for a note and for a document. */
export function ShowToClient({ checked, onChange }: { checked: boolean; onChange: (shown: boolean) => void }) {
  return <Checkbox checked={checked} onCheckedChange={onChange} label={tr("Show to the client")} />;
}

/** Completing a stage that waits for nothing: what comes next is asked, and whether
 *  the client reads the document it is completed with. */
export function CompleteDialog({ milestone, next, onClose, onDone }: StageWindow & { next: Milestone | null }) {
  const paper = milestone.document;
  const asksShown = api.documentToShow(milestone);
  const [shown, setShown] = React.useState(paper?.linked ? !!milestone.document_shown_to_client : true);
  const [start, setStart] = React.useState(true);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  async function confirm() {
    setBusy(true);
    setError(null);
    try {
      await api.advanceMilestone(milestone.milestone_instance_id, {
        to: "DONE",
        ...(paper && asksShown ? { evidence_vault_id: paper.doc_id, show_to_client: shown } : {}),
        ...(next && start ? { start_next_id: next.milestone_instance_id } : {}),
      });
      onDone();
      onClose();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <ConfirmDialog
      open
      busy={busy}
      onClose={onClose}
      title={tv("Complete {{stage}}?", { stage: stageName(milestone) })}
      confirmLabel={tr("Complete")}
      onConfirm={() => void confirm()}
      body={
        <div className="space-y-4">
          {paper && asksShown && (
            <>
              <p className="break-words text-sm text-foreground">{tv("Document: {{name}}", { name: documentName(paper) })}</p>
              <ShowToClient checked={shown} onChange={setShown} />
            </>
          )}
          {next && <StartNext next={next} checked={start} onChange={setStart} />}
          {error && <ErrorState message={error} />}
        </div>
      }
    />
  );
}

/** Completing a stage freezes how late it ran, so undoing it is asked why. */
export function ReopenDialog({ milestone, onClose, onDone }: StageWindow) {
  return (
    <AskDialog
      title={tv("Reopen {{stage}}?", { stage: stageName(milestone) })}
      body={tr("Its completion date and how late it ran are removed, and every stage after it is forecast again. The reason stays on the file.")}
      label={tr("Why Is This Being Reopened?")}
      placeholder={tr("Marked complete on the wrong file")}
      confirmLabel={tr("Reopen")}
      minLength={3}
      act={(reason) => api.reopenMilestone(milestone.milestone_instance_id, reason)}
      onDone={onDone}
      onClose={onClose}
    />
  );
}

/** Not needed on this file: it leaves the list for the client too, and can come back. */
export function TakeOffDialog({ milestone, onClose, onDone }: StageWindow) {
  return (
    <AskDialog
      title={tv("Take {{stage}} Off This File?", { stage: stageName(milestone) })}
      body={tr("It leaves the list for your team and for the client, and the other stages share its time. You can put it back.")}
      label={tr("Why Is It Not Needed?")}
      placeholder={tr("Customs did not ask for an inspection")}
      confirmLabel={tr("Take It Off")}
      destructive
      minLength={3}
      act={(reason) => api.takeStageOff(milestone.milestone_instance_id, reason)}
      onDone={onDone}
      onClose={onClose}
    />
  );
}

/** One note a stage, for the team unless it is ticked for the client (owner, 25/12/2026). */
export function NoteDialog({ milestone: m, onClose, onDone }: StageWindow) {
  const saved = { note: m.public_progress_note || m.team_note || "", shown: !!m.public_progress_note };
  const [note, setNote] = React.useState(saved.note);
  const [shown, setShown] = React.useState(saved.shown);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [close, closeDialog] = useCloseGuard(note !== saved.note || shown !== saved.shown, onClose);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.saveStageNote(m.milestone_instance_id, { note: note.trim(), show_to_client: shown });
      onDone();
      onClose();
    } catch (err) {
      setError(errMsg(err));
      setBusy(false);
    }
  }

  return (
    <Dialog open onClose={close} title={tv("Note on {{stage}}", { stage: stageName(m) })}>
      <form className="space-y-4" onSubmit={submit} noValidate>
        <Field label={tr("Note")}>
          <Textarea
            maxLength={1000}
            rows={4}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder={tr("Terminal closed until Monday.")}
          />
        </Field>
        {/* The client does not see this stage, so there is nowhere to show it. */}
        {(m.is_client_visible || shown) && <ShowToClient checked={shown} onChange={setShown} />}
        {error && <ErrorState message={error} />}
        <FormButtons busy={busy} onCancel={close} saveLabel={tr("Save Note")} />
      </form>
      {closeDialog}
    </Dialog>
  );
}

/** What anybody holding the tracking link reads: never an internal note. */
export function PublicDetailsDialog({ milestone, onClose, onDone }: StageWindow) {
  const saved = {
    location: milestone.public_location || "",
    reference: milestone.public_stage_reference || "",
  };
  const [location, setLocation] = React.useState(saved.location);
  const [reference, setReference] = React.useState(saved.reference);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const dirty = location !== saved.location || reference !== saved.reference;
  const [close, closeDialog] = useCloseGuard(dirty, onClose);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.updateMilestonePublicDetails(milestone.milestone_instance_id, {
        public_location: location.trim() || null,
        public_stage_reference: reference.trim() || null,
      });
      onDone();
      onClose();
    } catch (err) {
      setError(errMsg(err));
      setBusy(false);
    }
  }

  return (
    <Dialog
      open
      onClose={close}
      title={tv("Public Tracking: {{stage}}", { stage: stageName(milestone) })}
      description={tr("What the public tracking page says about this stage. Delays, who caused them and internal notes never show there.")}
    >
      <form className="space-y-4" onSubmit={submit} noValidate>
        <Field label={tr("Location")} about={tr("Where the goods are at this stage, as the client may read it.")}>
          <Input
            maxLength={200}
            value={location}
            onChange={(e) => setLocation(e.target.value)}
            placeholder={tr("Port of Douala")}
          />
        </Field>
        <Field label={tr("Stage Reference")} about={tr("A reference that is safe to share, such as the bill of lading number.")}>
          <Input
            maxLength={120}
            value={reference}
            onChange={(e) => setReference(e.target.value)}
            placeholder="MEDU1234567"
          />
        </Field>
        {error && <ErrorState message={error} />}
        <FormButtons busy={busy} onCancel={close} saveLabel={tr("Save Public Details")} />
      </form>
      {closeDialog}
    </Dialog>
  );
}
