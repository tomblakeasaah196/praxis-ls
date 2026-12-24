/**
 * The notes on a task (LED-09): what was done about it, oldest first, each with
 * who wrote it and when. A note Praxis wrote says so. The form's own "Notes" is
 * what the task asks for, so these carry another name.
 *
 * Whoever gave the task reads the last one in the message that says it is done.
 */
import * as React from "react";
import { tr, tv } from "@/lib/i18n";
import { errMsg } from "@/lib/use-resource";
import { dateTimeFmt } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/components/ui/toast";
import { workspaceTask } from "@shared";
import type { Audience, Task } from "../api";
import { useAddTaskNote } from "../hooks";

export function NotesSection({
  task,
  audience,
  readOnly,
  timeZone,
}: {
  task: Task;
  audience?: Audience;
  readOnly?: boolean;
  timeZone?: string;
}) {
  const toast = useToast();
  const add = useAddTaskNote();
  const [draft, setDraft] = React.useState("");
  const notes = task.notes ?? [];
  const parsed = workspaceTask.note.safeParse({ body: draft });

  async function submit() {
    if (!parsed.success) return;
    try {
      await add.mutateAsync({ id: task.task_id, body: parsed.data.body, audience });
      setDraft("");
    } catch (err) {
      toast.error(errMsg(err));
    }
  }

  return (
    <section aria-label={tr("Progress Notes")}>
      <h3 className="mb-2 text-sm font-medium">{tr("Progress Notes")}</h3>
      {notes.length > 0 ? (
        <ul className="space-y-2">
          {notes.map((n) => (
            <li key={n.task_note_id} className="rounded-md border px-3 py-2 text-sm">
              <p className="whitespace-pre-wrap break-words">{n.body}</p>
              <p className="micro mt-1 text-muted-foreground">
                {n.auto
                  ? tv("{{when}}, added automatically", { when: dateTimeFmt(n.created_at, timeZone) })
                  : tv("{{when}}, by {{name}}", { when: dateTimeFmt(n.created_at, timeZone), name: n.created_by_name || tr("Unnamed user") })}
              </p>
            </li>
          ))}
        </ul>
      ) : (
        <p className="micro">{tr("No notes yet.")}</p>
      )}
      {!readOnly && (
        <div className="mt-2 space-y-2">
          <Textarea
            rows={2}
            value={draft}
            maxLength={workspaceTask.NOTE_MAX}
            placeholder={tr("Add a note")}
            aria-label={tr("New note")}
            onChange={(e) => setDraft(e.target.value)}
          />
          <Button size="sm" variant="outline" onClick={() => void submit()} loading={add.isPending} disabled={!parsed.success}>
            {tr("Add Note")}
          </Button>
        </div>
      )}
    </section>
  );
}
