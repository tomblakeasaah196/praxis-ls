/**
 * My Notes in the shell: whose notes they are, the shortcut, and the window
 * when it is open. The window itself, with its editor, is loaded the first time
 * it is asked for.
 *
 * Alt+N opens it from anywhere, a field included, because the moment to note
 * something down is while doing something else. With a form open over it, it
 * comes back on top of the form.
 */
import * as React from "react";
import { useLocation } from "react-router-dom";
import { useAuth } from "@/app/auth/auth-context";
import { withChunkReload } from "@/lib/chunk-reload";
import { tr } from "@/lib/i18n";
import { useToast } from "@/components/ui/toast";
import { onNoteEvent, startNotes } from "./note-sessions";
import { isNotesPage, openNotes, resetNotes, restoreNotes, setNearby, toggleNotes, useNotes } from "./notes-store";
import { useAround } from "./on-screen";

const NotesWindow = React.lazy(withChunkReload(() => import("./notes-window")));

export function NotesHost() {
  const { user } = useAuth();
  const toast = useToast();
  const { open } = useNotes();
  const { pathname } = useLocation();
  const id = user?.user_id;
  const around = useAround(open || isNotesPage(pathname));
  React.useEffect(() => setNearby(around), [around]);
  // Moves when the window has to be laid over a form opened after it.
  const [layer, setLayer] = React.useState(0);

  React.useEffect(() => {
    if (!id) return undefined;
    const stop = startNotes(id);
    restoreNotes();
    return () => {
      stop();
      resetNotes();
    };
  }, [id]);

  React.useEffect(
    () =>
      onNoteEvent((e) => {
        if (e.type === "split") toast.info(tr("This note was changed on another device. What you wrote here is kept as a second note."), { duration: 10_000 });
        else if (e.type === "notice") toast.info(e.words, { duration: 8_000 });
        else if (e.again) toast.info(e.words, { duration: 20_000, open: { label: tr("Try Again"), onOpen: e.again } });
        else toast.error(e.words);
      }),
    [toast],
  );

  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // `code`, because Alt+N is a dead key on a Mac and types ñ's tilde.
      if (e.code !== "KeyN" || !e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || e.repeat) return;
      e.preventDefault();
      const window_ = document.querySelector("[data-notes-window]");
      const covered = window_ && !window_.contains(document.activeElement) && document.body.style.pointerEvents === "none";
      if (covered) {
        setLayer((n) => n + 1);
        openNotes();
      } else toggleNotes();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  // The full page is My Notes already: the window stands aside for it.
  if (!open || isNotesPage(pathname)) return null;
  return (
    <React.Suspense fallback={null}>
      <NotesWindow key={layer} />
    </React.Suspense>
  );
}
