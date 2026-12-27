/**
 * Adding a stage and changing one: the same four questions, on one file here and on
 * a service in service-stages.tsx, which adds its rules under them (`extra`).
 */
import * as React from "react";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog } from "@/components/ui/dialog";
import { FormButtons } from "@/components/ui/form-buttons";
import { Input } from "@/components/ui/input";
import { Field, Select } from "@/components/ui/modal";
import { ErrorState } from "@/components/ui/states";
import { focusFirstInvalid } from "@/lib/focus-first-invalid";
import { currentLocale, tr, tv } from "@/lib/i18n";
import { useMilestoneOwners } from "@/lib/milestone-owners";
import { errMsg } from "@/lib/use-resource";
import { useCloseGuard } from "@/lib/use-close-guard";
import * as api from "@/lib/operations-api";
import { shareBeside, stageCode, stageName } from "./milestone-words";

type Milestone = api.MilestoneInstance;
type Answers = { fr: string; en: string; owner: api.OwnerTier; share: number; visible: boolean };

export function StageForm({
  title,
  description,
  start,
  others,
  saveLabel,
  extra,
  extraDirty = false,
  act,
  onClose,
  onDone,
}: {
  title: string;
  description?: string;
  start: Answers;
  /** How many other stages share the time with it: none, and it has no share to give. */
  others: number;
  saveLabel: string;
  extra?: React.ReactNode;
  extraDirty?: boolean;
  act: (answers: Answers) => Promise<unknown>;
  onClose: () => void;
  onDone: () => void;
}) {
  const owners = useMilestoneOwners();
  // The reader's own language first: the other name is the one they may leave empty.
  const french = currentLocale().startsWith("fr");
  const [mine, setMine] = React.useState(french ? start.fr : start.en || start.fr);
  const [other, setOther] = React.useState(french ? start.en : start.en ? start.fr : "");
  const [owner, setOwner] = React.useState(start.owner);
  const [share, setShare] = React.useState(String(start.share));
  const [visible, setVisible] = React.useState(start.visible);
  const [tried, setTried] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const formRef = React.useRef<HTMLFormElement>(null);
  const was = React.useRef({ mine, other, owner, share, visible }).current;
  const dirty = extraDirty || mine !== was.mine || other !== was.other || owner !== was.owner || share !== was.share || visible !== was.visible;
  const [close, closeDialog] = useCloseGuard(dirty, onClose);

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
    // The French name is the one the server needs, so a stage named in English
    // only is read by that name in both languages.
    const [fr, en] = french ? [name, other.trim()] : [other.trim() || name, name];
    setBusy(true);
    setError(null);
    try {
      await act({ fr, en, owner, share: Number(share) || 0, visible });
      onDone();
      onClose();
    } catch (err) {
      setError(errMsg(err));
      setBusy(false);
    }
  }

  return (
    <Dialog open onClose={close} title={title} description={description}>
      <form ref={formRef} className="space-y-4" onSubmit={submit} noValidate>
        <Field
          label={french ? tr("Name (French)") : tr("Name (English)")}
          required
          error={tried && !mine.trim() ? tr("Name the stage.") : undefined}
        >
          <Input autoComplete="off" maxLength={200} value={mine} onChange={(e) => setMine(e.target.value)} placeholder={tr("Customs query to answer")} />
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
        {extra}
        {error && <ErrorState message={error} />}
        <FormButtons busy={busy} onCancel={close} saveLabel={saveLabel} />
      </form>
      {closeDialog}
    </Dialog>
  );
}

/** Something this file needs that its service did not foresee. */
export function AddStageDialog({
  dossierId,
  beside,
  before,
  chain,
  onClose,
  onDone,
}: {
  dossierId: string;
  beside: Milestone;
  /** Before `beside`, or after it. */
  before: boolean;
  /** Every stage the file has. */
  chain: Milestone[];
  onClose: () => void;
  onDone: () => void;
}) {
  const { others, even } = shareBeside(chain, beside);
  const after = before ? chain[chain.indexOf(beside) - 1] : beside;
  const stage = stageName(beside);
  return (
    <StageForm
      title={before ? tv("Add a Stage Before {{stage}}", { stage }) : tv("Add a Stage After {{stage}}", { stage })}
      description={tr("For something this file needs that its service did not foresee. The dates still to come are worked out again.")}
      start={{ fr: "", en: "", owner: "INTERNAL", share: even, visible: true }}
      others={others}
      saveLabel={tr("Add Stage")}
      act={({ fr, en, owner, share, visible }) =>
        api.addDossierMilestone(dossierId, {
          after_seq: Number(after?.stage_seq || 0),
          code: stageCode(en || fr, chain.map((m) => m.code)),
          label: fr,
          label_en: en || undefined,
          owner_tier: owner,
          weight: share,
          is_client_visible: visible,
        })
      }
      onClose={onClose}
      onDone={onDone}
    />
  );
}

/** One stage of this file only: what it is called, its share, who owns it, who sees it. */
export function EditStageDialog({
  milestone: m,
  chain,
  onClose,
  onDone,
}: {
  milestone: Milestone;
  chain: Milestone[];
  onClose: () => void;
  onDone: () => void;
}) {
  const start: Answers = {
    fr: m.label_fr ?? m.label ?? "",
    en: m.label_en ?? "",
    owner: m.owner_tier || "INTERNAL",
    share: Number(m.weight) || 0,
    visible: m.is_client_visible !== false,
  };
  return (
    <StageForm
      title={tv("Edit {{stage}}", { stage: stageName(m) })}
      description={tr("Only this file changes. The service and the other files keep theirs.")}
      start={start}
      others={shareBeside(chain.filter((r) => r !== m), m).others}
      saveLabel={tr("Save Changes")}
      act={({ fr, en, owner, share, visible }) =>
        api.editStage(m.milestone_instance_id, {
          label_fr: fr,
          label_en: en || null,
          owner_tier: owner,
          is_client_visible: visible,
          ...(share === start.share ? {} : { weight: share }),
        })
      }
      onClose={onClose}
      onDone={onDone}
    />
  );
}
