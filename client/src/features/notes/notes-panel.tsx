/**
 * My Notes, whole: the list and the note. The window and the full page both
 * draw this, so there is one My Notes.
 *
 * With room, the list and the note stand side by side. Without it, on a phone
 * or in a window made narrow, it is one of the two, and the note comes first:
 * opening My Notes is opening something to write in.
 */
import * as React from "react";
import type { NoteDoc } from "@shared";
import { cn } from "@/lib/cn";
import { tr, trc } from "@/lib/i18n";
import * as api from "@/lib/notes-api";
import { errMsg } from "@/lib/use-resource";
import { Button } from "@/components/ui/button";
import { DropdownItem } from "@/components/ui/dropdown-menu";
import { ArrowLeftIcon, LockIcon, TrashIcon } from "@/components/ui/icons";
import { MoreMenu } from "@/components/ui/more-menu";
import { Skeleton } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/states";
import { useToast } from "@/components/ui/toast";
import { Tooltip } from "@/components/ui/tooltip";
import { NotesIcon } from "@/components/quick-actions";
import NoteEditor from "./note-editor";
import { NotesList } from "./notes-list";
import { StarIcon } from "./note-icons";
import { isBlankNote, refresh, refreshLists, remove, star, useNoteSession, write, type NoteSession } from "./note-sessions";
import { markWriting, newNote, noteGone, openNote, readyToWrite, showList, useNotes } from "./notes-store";

/** Room for the list beside the note. */
const TWO_PANES_PX = 620;

function useRoom(): [(el: HTMLDivElement | null) => void, boolean] {
  const [wide, setWide] = React.useState(true);
  const seen = React.useRef<ResizeObserver | null>(null);
  const ref = React.useCallback((el: HTMLDivElement | null) => {
    seen.current?.disconnect();
    if (!el) return;
    const measure = () => setWide(el.clientWidth === 0 || el.clientWidth >= TWO_PANES_PX);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    seen.current = new ResizeObserver(measure);
    seen.current.observe(el);
  }, []);
  return [ref, wide];
}

export function BarButton({ label, onClick, children, className, pressed }: { label: string; onClick: () => void; children: React.ReactNode; className?: string; pressed?: boolean }) {
  return (
    <Tooltip content={label} side="bottom">
      <button
        type="button"
        aria-label={label}
        aria-pressed={pressed}
        onClick={onClick}
        className={cn(
          "grid h-9 w-9 shrink-0 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
          className,
        )}
      >
        {children}
      </button>
    </Tooltip>
  );
}

/** Star the whole note, and what else can be done with it. Nothing for a blank one. */
function NoteActions({ session }: { session: NoteSession }) {
  const toast = useToast();
  if (session.load !== "ready" || isBlankNote(session.key)) return null;

  const toggleStar = () => star(session.key, !session.starred).catch((e) => toast.error(errMsg(e)));
  const putBack = async (id: string) => {
    try {
      await api.restoreNote(id);
      openNote(id);
      void refreshLists();
    } catch (e) {
      toast.error(errMsg(e));
    }
  };
  const del = async () => {
    try {
      const id = await remove(session.key);
      noteGone();
      toast.info(tr("Note moved to Recently Deleted."), id ? { open: { label: tr("Undo"), onOpen: () => void putBack(id) }, duration: 8000 } : undefined);
    } catch (e) {
      toast.error(errMsg(e));
    }
  };
  return (
    <>
      <BarButton
        label={session.starred ? tr("Unstar Note") : tr("Star Note")}
        pressed={session.starred}
        onClick={() => void toggleStar()}
        className={session.starred ? "text-primary-mark hover:text-primary-mark" : undefined}
      >
        <StarIcon filled={session.starred} />
      </BarButton>
      <MoreMenu label={tr("Note Actions")} className="border-transparent">
        {/* @access:open a person's own note: nobody else can reach it, whatever their role */}
        <DropdownItem onSelect={() => void del()} destructive>
          <TrashIcon width={16} height={16} />
          {tr("Delete Note")}
        </DropdownItem>
      </MoreMenu>
    </>
  );
}

function Title({ session, onEnter }: { session: NoteSession; onEnter: () => void }) {
  const ref = React.useRef<HTMLTextAreaElement>(null);
  // As tall as its words: a long title wraps, and is never cut on a phone.
  React.useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [session.title]);
  return (
    <textarea
      ref={ref}
      rows={1}
      value={session.title}
      maxLength={200}
      onChange={(e) => {
        write(session.key, { title: e.target.value.replace(/\n/g, " ") });
        markWriting();
      }}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing || (e.key !== "Enter" && e.key !== "ArrowDown")) return;
        e.preventDefault();
        onEnter();
      }}
      aria-label={tr("Title")}
      placeholder={tr("Title")}
      className="min-w-0 flex-1 resize-none overflow-hidden bg-transparent py-1 text-lg font-semibold leading-snug text-foreground placeholder:text-muted-foreground focus:outline-none"
    />
  );
}

function SaveStatus({ session }: { session: NoteSession }) {
  // Said to a screen reader only when something is wrong: "Saved" after every
  // pause would talk over the person writing.
  if (session.save === "refused") return <span role="alert" className="text-bad">{session.problem}</span>;
  if (session.save === "waiting") return <span role="status">{tr("Kept on this device. It saves when the connection is back.")}</span>;
  if (session.save === "saving") return <>{tr("Saving…")}</>;
  return session.save === "saved" ? <>{tr("Saved")}</> : null;
}

function NotePane({ session, wide, focus }: { session: NoteSession; wide: boolean; focus: number }) {
  const [enter, setEnter] = React.useState(0);
  if (session.load === "loading") {
    return (
      <div role="status" aria-label={tr("Loading")} className="space-y-3 p-6">
        <Skeleton className="h-6 w-1/2" />
        <Skeleton className="h-4 w-full" />
        <Skeleton className="h-4 w-4/5" />
      </div>
    );
  }
  if (session.load !== "ready") {
    const gone = session.load === "missing";
    return (
      <div className="p-4">
        <ErrorState
          message={gone ? tr("This note was deleted.") : tr("This note could not be opened.")}
          action={
            <Button size="sm" variant="outline" onClick={gone ? newNote : () => void refresh(session.key)}>
              {gone ? trc("New Note", "note") : tr("Try Again")}
            </Button>
          }
        />
      </div>
    );
  }
  return (
    <NoteEditor
      key={session.key}
      session={session}
      focus={focus + enter}
      onChange={(doc: NoteDoc) => {
        write(session.key, { doc });
        markWriting();
      }}
      before={
        // As tall without its buttons, which come with the first letter: the
        // line being typed must not move under the cursor.
        <div className="flex min-h-12 items-start gap-1 pl-[46px] pr-3 pt-3">
          <Title session={session} onEnter={() => setEnter((n) => n + 1)} />
          {wide && <NoteActions session={session} />}
        </div>
      }
      status={<SaveStatus session={session} />}
    />
  );
}

export function NotesPanel({
  bar,
  className,
}: {
  /** The window's own bar: its controls, and what is needed to drag it. None on the page. */
  bar?: { props: React.HTMLAttributes<HTMLDivElement>; title: (words: string) => React.ReactNode; controls: React.ReactNode };
  className?: string;
}) {
  const { key, view, pane, focus } = useNotes();
  const session = useNoteSession(key);
  const [q, setQ] = React.useState("");
  const [room, wide] = useRoom();
  // Nothing held yet: the first opening, or the first after signing in again.
  React.useEffect(() => {
    if (!session) readyToWrite();
  }, [session]);

  // Back on this tab after another device: show what it wrote.
  React.useEffect(() => {
    const back = () => {
      if (document.visibilityState === "visible" && key) void refresh(key);
    };
    document.addEventListener("visibilitychange", back);
    return () => document.removeEventListener("visibilitychange", back);
  }, [key]);

  const note = !wide && pane === "note";
  const top = bar || note;
  return (
    <div ref={room} className={cn("flex min-h-0 flex-1 flex-col text-foreground", className)}>
      {top && (
        <div {...bar?.props} className={cn("flex shrink-0 items-center gap-1 border-b border-border px-2 py-1.5", bar?.props.className)}>
          {note && (
            <BarButton label={trc("All Notes", "note")} onClick={showList}>
              <ArrowLeftIcon width={18} height={18} />
            </BarButton>
          )}
          {!note && <NotesIcon width={18} height={18} className="ml-1.5 shrink-0 text-primary-mark" />}
          {bar ? bar.title(tr("My Notes")) : null}
          {!note && (
            <span className="ml-2 flex min-w-0 items-center gap-1 text-xs text-muted-foreground">
              <LockIcon width={12} height={12} className="shrink-0" />
              <span className="truncate">{tr("Only you can see these")}</span>
            </span>
          )}
          <span className="flex-1" />
          {note && session && <NoteActions session={session} />}
          {bar?.controls}
        </div>
      )}
      <div className="flex min-h-0 flex-1">
        {(wide || !note) && (
          <div className={cn("flex min-h-0 min-w-0 flex-col", wide ? "w-[250px] shrink-0 border-r border-border" : "flex-1")}>
            <NotesList view={view} q={q} onQ={setQ} currentId={wide ? (session?.id ?? null) : null} />
          </div>
        )}
        {(wide || note) && (
          <section aria-label={session?.title || tr("Note")} className="flex min-h-0 min-w-0 flex-1 flex-col bg-card">
            {session && <NotePane session={session} wide={wide} focus={focus} />}
          </section>
        )}
      </div>
    </div>
  );
}
