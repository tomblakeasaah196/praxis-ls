/**
 * Team notes on a candidate, and who they have been shown to.
 *
 * A note is visible to everyone who can open the candidate. Typing `@` names a
 * colleague: they get a notification and an email linking here. Someone with
 * no recruitment access is offered too, and mentioning them opens THIS
 * candidate to them, read-only, for fourteen days; the "Shared With" line lists
 * every such opening and lets a recruiter end it early.
 */
import * as React from "react";
import { tr, tv } from "@/lib/i18n";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Pill } from "@/components/ui/pill";
import { EmptyState, ErrorState, LoadingRow } from "@/components/ui/states";
import { MoreMenu } from "@/components/ui/more-menu";
import { DropdownItem } from "@/components/ui/dropdown-menu";
import { useConfirm } from "@/components/ui/use-confirm";
import { useToast } from "@/components/ui/toast";
import { useResource, errMsg } from "@/lib/use-resource";
import { dateFmt, dateTimeFmt } from "@/lib/format";
import { cn } from "@/lib/cn";
import * as api from "@/lib/candidate-api";
import { RichEditor, RichView, type RichEditorHandle } from "./rich-text";

function NoteComposer({
  candidateId,
  people,
  onSaved,
}: {
  candidateId: string;
  people: api.Person[];
  onSaved: () => void;
}) {
  const ref = React.useRef<RichEditorHandle>(null);
  const [mentions, setMentions] = React.useState<string[]>([]);
  const [hasText, setHasText] = React.useState(false);
  const [pinned, setPinned] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const toast = useToast();
  const outsiders = people.filter((p) => mentions.includes(p.user_id) && !p.has_access);

  async function save() {
    const html = ref.current?.getHtml() || "";
    setBusy(true);
    setError(null);
    try {
      const note = await api.addNote(candidateId, { body_html: html, pinned, mention_user_ids: mentions });
      ref.current?.clear();
      setPinned(false);
      setHasText(false);
      const n = note.reached?.length || 0;
      toast.success(n ? tv("Note saved. {{n}} people notified.", { n: String(n) }) : tr("Note saved."));
      onSaved();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-2">
      <RichEditor
        ref={ref}
        ariaLabel={tr("New note")}
        placeholder={tr("Add a note. Type @ to mention a colleague.")}
        people={people}
        onMentionsChange={setMentions}
        onChange={(_html, text) => setHasText(Boolean(text.trim()))}
      />
      {outsiders.length > 0 && (
        <p className="text-sm text-muted-foreground">
          {tv("{{names}} will be able to view this candidate for 14 days.", {
            names: outsiders.map((p) => p.full_name).join(", "),
          })}
        </p>
      )}
      {error && <ErrorState message={error} />}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Checkbox checked={pinned} onCheckedChange={setPinned} label={tr("Pin to Top")} />
        <Button size="sm" loading={busy} disabled={!hasText || busy} onClick={() => void save()}>
          {tr("Add Note")}
        </Button>
      </div>
    </div>
  );
}

function NoteItem({
  candidateId,
  note,
  me,
  canEdit,
  onChanged,
}: {
  candidateId: string;
  note: api.Note;
  me: string | null;
  canEdit: boolean;
  onChanged: () => void;
}) {
  const [editing, setEditing] = React.useState(false);
  const ref = React.useRef<RichEditorHandle>(null);
  const [busy, setBusy] = React.useState(false);
  const [confirm, confirmDialog] = useConfirm();
  const toast = useToast();
  const mine = Boolean(me && note.author_user_id === me);

  async function act(fn: () => Promise<unknown>, done: string) {
    setBusy(true);
    try {
      await fn();
      toast.success(done);
      onChanged();
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    const ok = await confirm({
      title: tr("Delete this note?"),
      body: tr("It is removed from the candidate's page for everyone. The audit trail keeps a record that it existed."),
      confirmLabel: tr("Delete Note"),
      cancelLabel: tr("Keep It"),
      destructive: true,
    });
    if (ok) await act(() => api.deleteNote(candidateId, note.candidate_note_id), tr("Note deleted."));
  }

  const actions = [
    ...(canEdit
      ? [{
          label: note.pinned ? tr("Unpin") : tr("Pin to Top"),
          onSelect: () => void act(() => api.updateNote(candidateId, note.candidate_note_id, { pinned: !note.pinned }), note.pinned ? tr("Note unpinned.") : tr("Note pinned.")),
        }]
      : []),
    ...(canEdit && mine ? [{ label: tr("Edit"), onSelect: () => setEditing(true) }] : []),
    ...(canEdit && mine ? [{ label: tr("Delete"), onSelect: () => void remove(), destructive: true }] : []),
  ];

  return (
    <li className={cn("rounded-lg border bg-card p-3", note.pinned && "border-primary/40")}>
      {confirmDialog}
      <div className="mb-1.5 flex items-start justify-between gap-2">
        <div className="min-w-0">
          <span className="text-sm font-medium text-foreground">{note.author_name || tr("A colleague")}</span>
          <span className="ml-2 micro normal-case">{dateTimeFmt(note.created_at)}</span>
          {note.pinned && <Pill tone="blue" className="ml-2">{tr("Pinned")}</Pill>}
        </div>
        {actions.length > 0 && !editing && (
          <MoreMenu label={tr("Note actions")}>
            {actions.map((a) => (
              <DropdownItem key={a.label} onSelect={a.onSelect} destructive={"destructive" in a ? a.destructive : undefined}>
                {a.label}
              </DropdownItem>
            ))}
          </MoreMenu>
        )}
      </div>
      {editing ? (
        <div className="space-y-2">
          <RichEditor ref={ref} ariaLabel={tr("Edit note")} initialHtml={note.body_html} />
          <div className="flex justify-end gap-2">
            <Button size="sm" variant="outline" onClick={() => setEditing(false)}>
              {tr("Cancel")}
            </Button>
            <Button
              size="sm"
              loading={busy}
              onClick={() =>
                void act(
                  () => api.updateNote(candidateId, note.candidate_note_id, { body_html: ref.current?.getHtml() || "" }),
                  tr("Note updated."),
                ).then(() => setEditing(false))
              }
            >
              {tr("Save")}
            </Button>
          </div>
        </div>
      ) : (
        <RichView html={note.body_html} />
      )}
    </li>
  );
}

function SharedWith({ candidateId, people, canEdit }: { candidateId: string; people: api.Person[]; canEdit: boolean }) {
  const grants = useResource(() => api.listGrants(candidateId), [candidateId]);
  const toast = useToast();
  const [confirm, confirmDialog] = useConfirm();
  const rows = grants.data || [];
  if (!rows.length) return null;
  const nameOf = (id: string) => people.find((p) => p.user_id === id)?.full_name || tr("A colleague");

  async function end(g: api.ViewGrant) {
    const ok = await confirm({
      title: tv("End {{name}}'s access?", { name: nameOf(g.user_id) }),
      body: tr("They will no longer be able to open this candidate. Their notifications stay in their inbox but lead nowhere."),
      confirmLabel: tr("End Access"),
      cancelLabel: tr("Keep Access"),
      destructive: true,
    });
    if (!ok) return;
    try {
      await api.revokeGrant(candidateId, g.candidate_view_grant_id);
      toast.success(tr("Access ended."));
      grants.reload();
    } catch (e) {
      toast.error(errMsg(e));
    }
  }

  return (
    <div className="rounded-lg border bg-muted/30 px-3 py-2">
      {confirmDialog}
      <div className="micro mb-1">{tr("Shared With")}</div>
      <ul className="flex flex-wrap gap-2">
        {rows.map((g) => (
          <li key={g.candidate_view_grant_id} className="flex items-center gap-1.5 rounded-full border bg-card py-0.5 pl-2.5 pr-1 text-sm">
            <span>{nameOf(g.user_id)}</span>
            <span className="micro normal-case">{tv("until {{date}}", { date: dateFmt(g.expires_at) })}</span>
            {canEdit && (
              <button
                type="button"
                className="rounded-full px-1.5 text-muted-foreground hover:bg-accent hover:text-foreground"
                aria-label={tv("End {{name}}'s access", { name: nameOf(g.user_id) })}
                title={tr("End Access")}
                onClick={() => void end(g)}
              >
                ×
              </button>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

export function NotesPanel({
  candidate,
  canEdit,
  people,
  me,
}: {
  candidate: api.Candidate;
  canEdit: boolean;
  people: api.Person[];
  me: string | null;
}) {
  const notes = useResource(() => api.listCandidateNotes(candidate.applicant_id), [candidate.applicant_id]);
  const rows = notes.data || [];
  return (
    <div className="space-y-3">
      {canEdit && <NoteComposer candidateId={candidate.applicant_id} people={people} onSaved={notes.reload} />}
      {canEdit && <SharedWith candidateId={candidate.applicant_id} people={people} canEdit={canEdit} />}
      {notes.loading && <LoadingRow />}
      {notes.error && <ErrorState message={notes.error} />}
      {!notes.loading && !notes.error && rows.length === 0 && (
        <EmptyState title={tr("No notes yet")} hint={canEdit ? tr("The first note you add appears here for the whole team.") : undefined} />
      )}
      <ul className="space-y-2">
        {rows.map((n) => (
          <NoteItem
            key={n.candidate_note_id}
            candidateId={candidate.applicant_id}
            note={n}
            me={me}
            canEdit={canEdit}
            onChanged={notes.reload}
          />
        ))}
      </ul>
    </div>
  );
}
