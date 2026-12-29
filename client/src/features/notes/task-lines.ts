/** Going to a record from a note, and the lines of a note that became tasks. */
import * as React from "react";
import type { Editor } from "@tiptap/react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import { entityRoute, myNote, type NoteFrom } from "@shared";
import { dateFmt } from "@/lib/format";
import { tr, tv } from "@/lib/i18n";
import * as api from "@/lib/notes-api";
import { useCanOpenRoute } from "@/lib/route-access";
import { STATUS_LABEL, STATUS_TONE } from "@/lib/task-words";
import { useIsCompact } from "@/lib/use-media-query";
import { useToast } from "@/components/ui/toast";
import { NOTES_KEY, settled, type NoteSession } from "./note-sessions";
import { closeNotes, turnTo } from "./notes-store";
import { inLive } from "./on-screen";
import type { TaskSays } from "./task-line";

/** Go to a record from a note. A phone shows one thing at a time, so the note makes way. */
export function useGoTo(): (ref: string) => void {
  const navigate = useNavigate();
  const canOpen = useCanOpenRoute();
  const compact = useIsCompact();
  return React.useCallback(
    (ref) => {
      const url = entityRoute.urlFor(ref);
      if (!url || !canOpen(url.split("?")[0])) return;
      if (compact) closeNotes();
      navigate(url);
    },
    [navigate, canOpen, compact],
  );
}

/** Back to the page a line was taken from: in the text on screen when it is that one. */
export function useOpenFrom(): (from: NoteFrom) => void {
  const navigate = useNavigate();
  const canOpen = useCanOpenRoute();
  const compact = useIsCompact();
  const toast = useToast();
  return React.useCallback(
    ({ to }) => {
      if (!to) return;
      const here = turnTo(to);
      if (!here && !canOpen(to.split("?")[0])) return void toast.info(tr("You can no longer open this document."));
      if (compact) closeNotes();
      if (!here) navigate(to);
    },
    [navigate, canOpen, compact, toast],
  );
}

/** Draws, after each line that became a task, how that task is getting on. */
export function useTaskLines(editor: Editor | null, session: NoteSession): void {
  const go = useGoTo();
  const ids = React.useMemo(() => [...new Set(myNote.linesOf(session.doc).flatMap((l) => (l.task ? [l.task] : [])))].sort().join(), [session.doc]);
  const { data } = useQuery({
    queryKey: [...NOTES_KEY, "tasks", session.id, ids],
    // The server reads the tasks from the note it has: that has to be this one.
    queryFn: async () => api.noteTasks((await settled(session.key)).id),
    enabled: !!ids && inLive(),
    placeholderData: keepPreviousData,
  });
  React.useEffect(() => {
    if (!editor || !data) return;
    const says = new Map<string, TaskSays>();
    // One that was deleted, or that they may no longer read, is still a task they made here.
    for (const id of ids.split(",")) if (id) says.set(id, { words: tr("Task"), about: tr("Open the task"), tone: "mute" });
    for (const t of data) {
      const status = tr(STATUS_LABEL[t.status]);
      const over = t.status === "DONE" || t.status === "CANCELLED";
      says.set(t.task_id, {
        words: t.due_at && !over ? `${status} · ${dateFmt(t.due_at)}` : status,
        about: t.assignee_name
          ? tv("Open the task “{{task}}”: {{status}}, {{person}}", { task: t.title, status, person: t.assignee_name })
          : tv("Open the task “{{task}}”: {{status}}", { task: t.title, status }),
        tone: STATUS_TONE[t.status],
      });
    }
    editor.commands.showTasks(says, (id) => go(`task:${id}`));
  }, [editor, data, ids, go]);
}
