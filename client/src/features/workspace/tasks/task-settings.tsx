/**
 * My Workspace › Tasks › the settings button (LED-09, owner decisions of
 * 23/12/2026): the tasks Praxis gives out by itself.
 *
 * WHOSE NAME THEY CARRY. Every task somebody gives arrives in Smart Comms from
 * the person who gave it. One Praxis gives out has nobody behind it, so it comes
 * from the head of the company: whoever holds the CEO role, both when there are
 * two. A company with nobody in that role, or that wants another name on it,
 * chooses here.
 *
 * THEN ONE LINE PER TASK: whether it is given at all, who receives it (everyone
 * whose role lets them do the work, or people chosen by name) and how urgent it
 * starts. A new lead's cannot be switched off: an open lead always has a next
 * step, and this is the first one.
 *
 * Shown to a person who may APPROVE in My Workspace (MOD-00A `approve`, the
 * grant `PUT /workspace/task-settings` takes), from the Tasks page and from
 * Leads. The window refuses what the API refuses: the shared
 * `workspaceTask.settings` shape.
 */
import * as React from "react";
import { workspaceTask, type AutoTaskKind } from "@shared";
import { tr, tv } from "@/lib/i18n";
import { errMsg } from "@/lib/use-resource";
import { PRIORITY_LABEL } from "@/lib/task-words";
import { Dialog } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { Field } from "@/components/ui/modal";
import { InfoHint } from "@/components/ui/info-hint";
import { Select } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { ErrorState, LoadingRow } from "@/components/ui/states";
import { useToast } from "@/components/ui/toast";
import type { AutoTask, TaskSender, TaskSettings } from "../api";
import { useSaveTaskSettings, useTaskSettings } from "../hooks";
import { AssigneePicker } from "../assignee-picker";
import { assigneeLabel } from "../assignees";

const nameOf = (p: TaskSender) => p.name || tr("Unnamed user");
const namesOf = (people: TaskSender[]) => people.map(nameOf).join(", ");

/** Each automatic task by name, and what it asks for. */
const KIND: Record<AutoTaskKind, { name: string; about: string }> = {
  LEAD_NEW: {
    name: "New Lead",
    about: "Somebody asks for a quotation on your website, in the client portal or by email. The first person to take the task becomes the owner of the lead. It cannot be switched off: an open lead always needs a next step.",
  },
  ENQUIRY: {
    name: "Website Message",
    about: "Somebody writes through the contact page. The task closes by itself when they are answered or become a lead.",
  },
  QUOTATION_ACCEPTED: {
    name: "Accepted Quotation",
    about: "A client accepts a quotation and its operations file opens. The task says what is still missing on the file.",
  },
  PAYMENT_PROOF: {
    name: "Client Payment",
    about: "A client says in the portal that they have paid. Somebody checks the bank and confirms it.",
  },
  CLIENT_DOCUMENT: {
    name: "Client Document",
    about: "A client sends a document through the portal. Somebody checks it and files it.",
  },
};

/** A search, and the people chosen so far under it, each with a way out. */
function PeopleField({
  id,
  label,
  about,
  people,
  max,
  onChange,
}: {
  id: string;
  label: string;
  about?: string;
  people: TaskSender[];
  max: number;
  onChange: (people: TaskSender[]) => void;
}) {
  const chosen = React.useMemo(() => new Set(people.map((s) => s.user_id)), [people]);
  const full = people.length >= max;
  return (
    <div className="space-y-2">
      <AssigneePicker
        id={id}
        label={label}
        about={about}
        placeholder={full ? tr("Remove somebody to choose another person") : tr("Search staff…")}
        disabled={full}
        exclude={chosen}
        onPick={(a) => onChange([...people, { user_id: a.user_id, name: assigneeLabel(a), active: true }])}
      />
      {people.length > 0 && (
        <ul className="space-y-1.5" aria-label={label}>
          {people.map((s) => (
            <li key={s.user_id} className="flex items-center justify-between gap-2 rounded-md border px-3 py-1.5 text-sm">
              <span className="min-w-0 truncate">{nameOf(s)}</span>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                aria-label={tv("Remove {{name}}", { name: nameOf(s) })}
                onClick={() => onChange(people.filter((p) => p.user_id !== s.user_id))}
              >
                {tr("Remove")}
              </Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function KindCard({ kind, value, onChange }: { kind: AutoTaskKind; value: AutoTask; onChange: (next: AutoTask) => void }) {
  const words = KIND[kind];
  const always = workspaceTask.ALWAYS_ON.includes(kind);
  const nobody = value.receivers === "PEOPLE" && value.people.length === 0;
  const gone = value.receivers === "PEOPLE" ? value.people.filter((p) => !p.active) : [];
  return (
    <li className="rounded-lg border p-3" aria-label={tr(words.name)}>
      <div className="flex items-center justify-between gap-3">
        <span className="flex min-w-0 items-center gap-1.5 text-sm font-medium">
          {tr(words.name)}
          <InfoHint label={tr(words.name)}>{tr(words.about)}</InfoHint>
        </span>
        {always ? (
          <span className="micro shrink-0">{tr("Always on")}</span>
        ) : (
          <Switch checked={value.on} onChange={(on) => onChange({ ...value, on })} label={tr(words.name)} />
        )}
      </div>
      {value.on && (
        <div className="mt-3 space-y-3">
          <div className="grid gap-3 sm:grid-cols-[1fr_9rem]">
            <Field label={tr("Who Receives It")}>
              <Select value={value.receivers} onChange={(e) => onChange({ ...value, receivers: e.target.value as AutoTask["receivers"] })}>
                <option value="TEAM">{tr("Everyone who may do this work")}</option>
                <option value="PEOPLE">{tr("Only the people chosen here")}</option>
              </Select>
            </Field>
            <Field label={tr("Priority")}>
              <Select value={value.priority} onChange={(e) => onChange({ ...value, priority: e.target.value as AutoTask["priority"] })}>
                {workspaceTask.PRIORITIES.map((p) => (
                  <option key={p} value={p}>{tr(PRIORITY_LABEL[p as AutoTask["priority"]])}</option>
                ))}
              </Select>
            </Field>
          </div>
          {value.receivers === "PEOPLE" && (
            <PeopleField
              id={`task-settings-${kind}`}
              label={tr("People Who Receive It")}
              people={value.people}
              max={workspaceTask.RECEIVERS_MAX}
              onChange={(people) => onChange({ ...value, people })}
            />
          )}
          {nobody && <p className="text-sm text-destructive">{tr("Choose at least one person.")}</p>}
          {gone.length > 0 && (
            <Callout tone="warn">
              {tv("{{names}} can no longer sign in, so the task does not go there. If nobody else is chosen, it goes to everyone who may do this work.", { names: namesOf(gone) })}
            </Callout>
          )}
        </div>
      )}
    </li>
  );
}

type Draft = Pick<TaskSettings, "senders" | "kinds">;

const bodyOf = (draft: Draft) => ({
  senders: draft.senders.map((s) => s.user_id),
  kinds: Object.fromEntries(
    Object.entries(draft.kinds).map(([kind, { people, ...rest }]) => [kind, { ...rest, user_ids: people.map((p) => p.user_id) }]),
  ),
});

export function TaskSettingsDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const toast = useToast();
  const q = useTaskSettings(open);
  const save = useSaveTaskSettings();
  const [draft, setDraft] = React.useState<Draft | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!open || !q.data) return;
    setDraft({ senders: q.data.senders, kinds: q.data.kinds });
    setError(null);
  }, [open, q.data]);

  const parsed = draft ? workspaceTask.settings.safeParse(bodyOf(draft)) : null;
  const senders = draft?.senders ?? [];
  const gone = senders.filter((s) => !s.active);
  const standard = q.data?.default_senders ?? [];

  async function submit() {
    if (!parsed?.success) return;
    setError(null);
    try {
      await save.mutateAsync(parsed.data);
      toast.success(tr("Task settings saved"));
      onClose();
    } catch (e) {
      setError(errMsg(e));
    }
  }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      size="lg"
      title={tr("Task Settings")}
      description={tr("The tasks the app gives out by itself: whose name they carry, who receives them and how urgent they are.")}
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={save.isPending}>
            {tr("Cancel")}
          </Button>
          <Button onClick={() => void submit()} loading={save.isPending} disabled={!parsed?.success}>
            {tr("Save")}
          </Button>
        </>
      }
    >
      {q.error ? (
        <ErrorState message={errMsg(q.error)} />
      ) : !draft ? (
        <LoadingRow label={tr("Loading…")} />
      ) : (
        <div className="space-y-5">
          <section className="space-y-3">
            <PeopleField
              id="task-settings-sender"
              label={tr("Automatic Tasks Come From")}
              about={tv("Up to {{n}} people. The task arrives as a direct message from each of them.", {
                n: workspaceTask.SENDERS_MAX,
              })}
              people={senders}
              max={workspaceTask.SENDERS_MAX}
              onChange={(people) => setDraft({ ...draft, senders: people })}
            />
            {senders.length === 0 &&
              (standard.length > 0 ? (
                <p className="text-sm text-muted-foreground">
                  {tv("Nobody chosen: they come from {{names}}.", { names: namesOf(standard) })}
                </p>
              ) : (
                <Callout tone="warn">
                  {tr("Nobody here has the CEO role, so these tasks arrive with no message. Choose who they come from.")}
                </Callout>
              ))}
            {gone.length > 0 && (
              <Callout tone="warn">
                {tv("{{names}} can no longer sign in, so nothing is sent in that name. Remove it to save.", { names: namesOf(gone) })}
              </Callout>
            )}
          </section>

          <section aria-label={tr("Automatic Tasks")}>
            <h3 className="mb-2 flex items-center gap-1.5 text-sm font-medium">
              {tr("Automatic Tasks")}
              <InfoHint label={tr("Automatic Tasks")}>
                {tr("A task sent to several people belongs to the first one who takes it. The others then see who has it.")}
              </InfoHint>
            </h3>
            <ul className="space-y-2">
              {workspaceTask.AUTO_KINDS.map((kind) => (
                <KindCard
                  key={kind}
                  kind={kind}
                  value={draft.kinds[kind]}
                  onChange={(next) => setDraft({ ...draft, kinds: { ...draft.kinds, [kind]: next } })}
                />
              ))}
            </ul>
          </section>
          {error ? <ErrorState message={error} /> : null}
        </div>
      )}
    </Dialog>
  );
}
