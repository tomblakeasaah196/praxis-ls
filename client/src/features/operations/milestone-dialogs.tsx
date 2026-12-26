/**
 * The windows a stage of a file opens: complete it, reopen it, word what the
 * public tracking page says about it, add another stage after it. The one that
 * asks for its document is milestone-document.tsx.
 */
import * as React from "react";
import { Checkbox } from "@/components/ui/checkbox";
import { ConfirmDialog, Dialog } from "@/components/ui/dialog";
import { FormButtons } from "@/components/ui/form-buttons";
import { Input } from "@/components/ui/input";
import { Field, Select } from "@/components/ui/modal";
import { ErrorState } from "@/components/ui/states";
import { Textarea } from "@/components/ui/textarea";
import { focusFirstInvalid } from "@/lib/focus-first-invalid";
import { currentLocale, tr, tv } from "@/lib/i18n";
import { useMilestoneOwners } from "@/lib/milestone-owners";
import { errMsg } from "@/lib/use-resource";
import { useCloseGuard } from "@/lib/use-close-guard";
import * as api from "@/lib/operations-api";
import { AskDialog } from "./ask-dialog";
import { shareBeside, stageCode, stageName } from "./milestone-words";
import { StartNext } from "./start-next";

type Milestone = api.MilestoneInstance;
type StageWindow = { milestone: Milestone; onClose: () => void; onDone: () => void };

/** Completing a stage that waits for nothing: only what comes next is asked. */
export function CompleteDialog({ milestone, next, onClose, onDone }: StageWindow & { next: Milestone | null }) {
  const [start, setStart] = React.useState(true);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  async function confirm() {
    setBusy(true);
    setError(null);
    try {
      await api.advanceMilestone(milestone.milestone_instance_id, {
        to: "DONE",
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

/** What anybody holding the tracking link reads: never an internal note. */
export function PublicDetailsDialog({ milestone, onClose, onDone }: StageWindow) {
  const saved = {
    location: milestone.public_location || "",
    reference: milestone.public_stage_reference || "",
    note: milestone.public_progress_note || "",
  };
  const [location, setLocation] = React.useState(saved.location);
  const [reference, setReference] = React.useState(saved.reference);
  const [note, setNote] = React.useState(saved.note);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const dirty = location !== saved.location || reference !== saved.reference || note !== saved.note;
  const [close, closeDialog] = useCloseGuard(dirty, onClose);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.updateMilestonePublicDetails(milestone.milestone_instance_id, {
        public_location: location.trim() || null,
        public_stage_reference: reference.trim() || null,
        public_progress_note: note.trim() || null,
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
        <Field label={tr("Progress Note")}>
          <Textarea
            maxLength={1000}
            rows={4}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder={tr("Cargo discharged, waiting for the terminal to release it.")}
          />
        </Field>
        {error && <ErrorState message={error} />}
        <FormButtons busy={busy} onCancel={close} saveLabel={tr("Save Public Details")} />
      </form>
      {closeDialog}
    </Dialog>
  );
}

/** Something this file needs that its template did not foresee. */
export function InsertStageDialog({
  dossierId,
  after,
  chain,
  onClose,
  onDone,
}: {
  dossierId: string;
  after: Milestone;
  /** Every stage the file has. */
  chain: Milestone[];
  onClose: () => void;
  onDone: () => void;
}) {
  const owners = useMilestoneOwners();
  const french = currentLocale().startsWith("fr");
  const [mine, setMine] = React.useState("");
  const [other, setOther] = React.useState("");
  const [owner, setOwner] = React.useState<api.OwnerTier>("INTERNAL");
  const { others, even } = shareBeside(chain, after);
  const [share, setShare] = React.useState(String(even));
  const [visible, setVisible] = React.useState(true);
  const [tried, setTried] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const formRef = React.useRef<HTMLFormElement>(null);
  const [close, closeDialog] = useCloseGuard(!!mine || !!other, onClose);

  // Every other stage keeps at least one percent.
  const most = 100 - others;
  const tooMuch = Number(share) > most;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const name = mine.trim();
    if (!name || tooMuch) {
      setTried(true);
      focusFirstInvalid(formRef.current);
      return;
    }
    // `label` is the chain's French name and the server needs one, so a stage
    // named in English only is read by that name in both languages.
    const [fr, en] = french ? [name, other.trim()] : [other.trim() || name, name];
    setBusy(true);
    setError(null);
    try {
      await api.addDossierMilestone(dossierId, {
        after_seq: Number(after.stage_seq || 0),
        code: stageCode(en || fr, chain.map((m) => m.code)),
        label: fr,
        label_en: en || undefined,
        owner_tier: owner,
        weight: Number(share) || 0,
        is_client_visible: visible,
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
      title={tv("Add a Stage After {{stage}}", { stage: stageName(after) })}
      description={tr("For something this file needs that its service did not foresee. The dates still to come are worked out again.")}
    >
      <form ref={formRef} className="space-y-4" onSubmit={submit} noValidate>
        <Field
          label={french ? tr("Name (French)") : tr("Name (English)")}
          required
          error={tried && !mine.trim() ? tr("Name the stage.") : undefined}
        >
          <Input
            autoComplete="off"
            maxLength={200}
            value={mine}
            onChange={(e) => setMine(e.target.value)}
            placeholder={tr("Customs query to answer")}
          />
        </Field>
        <Field
          label={french ? tr("Name (English)") : tr("Name (French)")}
          about={tr("What a colleague or a client reading in the other language sees. Left empty, they read the first name.")}
        >
          <Input autoComplete="off" maxLength={200} value={other} onChange={(e) => setOther(e.target.value)} />
        </Field>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label={tr("Owned By")} about={tr("Who a delay on this stage is charged to.")}>
            <Select value={owner} onChange={(e) => setOwner(e.target.value as api.OwnerTier)}>
              {owners.optionsWith(owner).map((o) => (
                <option key={o.code} value={o.code}>
                  {o.label}
                </option>
              ))}
            </Select>
          </Field>
          {others > 0 && (
            <Field
              label={tr("Share of the Time (%)")}
              about={tr("How much of the time this stage takes. The other stages give it up in proportion, so the total stays 100 %.")}
              error={tooMuch ? tv("At most {{n}} %.", { n: most }) : undefined}
            >
              <Input
                className="num"
                inputMode="numeric"
                maxLength={3}
                value={share}
                onChange={(e) => setShare(e.target.value.replace(/\D/g, ""))}
              />
            </Field>
          )}
        </div>
        <Checkbox checked={visible} onCheckedChange={setVisible} label={tr("Show this stage to the client")} />
        {error && <ErrorState message={error} />}
        <FormButtons busy={busy} onCancel={close} saveLabel={tr("Add Stage")} />
      </form>
      {closeDialog}
    </Dialog>
  );
}
