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
import { withChunkReload } from "@/lib/chunk-reload";
import { timerFmt } from "@/lib/clock-format";
import { cn } from "@/lib/cn";
import { screenLang, tr, trc, tv } from "@/lib/i18n";
import * as api from "@/lib/notes-api";
import { saveBlob } from "@/lib/save-blob";
import { errMsg } from "@/lib/use-resource";
import { Button } from "@/components/ui/button";
import { DropdownItem, DropdownSeparator } from "@/components/ui/dropdown-menu";
import { ArrowLeftIcon, CalendarIcon, ClockIcon, DownloadIcon, LockIcon, RefreshIcon, SendIcon, TrashIcon } from "@/components/ui/icons";
import { MoreMenu } from "@/components/ui/more-menu";
import { Skeleton } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/states";
import { useToast } from "@/components/ui/toast";
import { Tooltip } from "@/components/ui/tooltip";
import { NotesIcon } from "@/components/quick-actions";
import { NoteAbout } from "./note-about";
import NoteEditor from "./note-editor";
import { NotesList } from "./notes-list";
import { LinkIcon, StarIcon } from "./note-icons";
import { isBlankNote, link, putBack, refresh, refreshLists, remove, settled, star, useNoteSession, write, type NoteSession } from "./note-sessions";
import { useSpeech } from "./note-speech";
import { markWriting, newNote, noteGone, openNote, readyToWrite, showList, useNearby, useNotes } from "./notes-store";
import { useWaysToSend } from "./ways-to-send";

const RemindDialog = React.lazy(withChunkReload(() => import(/* @guide:pressed */ "./remind-dialog")));
const SendDialog = React.lazy(withChunkReload(() => import(/* @guide:pressed */ "./send-dialog")));
type Asking = "remind" | "send";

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
function NoteActions({ session, onAsk }: { session: NoteSession; onAsk: (what: Asking) => void }) {
  const toast = useToast();
  const nearby = useNearby();
  const ways = useWaysToSend();
  const canSend = ways.chat || ways.mail;
  if (session.load !== "ready" || isBlankNote(session.key)) return null;
  const to = [nearby?.meeting, nearby?.record].filter((x) => !!x && !session.links.some((l) => l.ref === x.ref));

  const toggleStar = () => star(session.key, !session.starred).catch((e) => toast.error(errMsg(e)));
  const restore = async (id: string) => {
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
      toast.info(tr("Note moved to Recently Deleted."), id ? { open: { label: tr("Undo"), onOpen: () => void restore(id) }, duration: 8000 } : undefined);
    } catch (e) {
      toast.error(errMsg(e));
    }
  };
  const pdf = async () => {
    try {
      const s = await settled(session.key);
      saveBlob(await api.notePdf(s.id, screenLang()), `${s.title.trim().replace(/[\\/:*?"<>|]+/g, " ") || tr("Note")}.pdf`);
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
      <MoreMenu label={tr("Note Actions")} className="border-transparent" disabled={session.tidying}>
        <DropdownItem onSelect={() => onAsk("remind")}>
          <ClockIcon width={16} height={16} />
          {tr("Remind Me…")}
        </DropdownItem>
        {canSend && (
          <DropdownItem onSelect={() => onAsk("send")}>
            <SendIcon width={16} height={16} />
            {tr("Send Note…")}
          </DropdownItem>
        )}
        <DropdownItem onSelect={() => void pdf()}>
          <DownloadIcon width={16} height={16} />
          {tr("Download as PDF")}
        </DropdownItem>
        {to.map(
          (x) =>
            x && (
              // @access:open a person's own note, about a record they can already see
              <DropdownItem key={x.ref} onSelect={() => link(session.key, { ref: x.ref, label: x.label })}>
                {x === nearby?.meeting ? <CalendarIcon width={16} height={16} /> : <LinkIcon width={16} height={16} />}
                <span className="truncate">{tv("Link to {{name}}", { name: x.label })}</span>
              </DropdownItem>
            ),
        )}
        {session.tidy?.kept && (
          <DropdownItem onSelect={() => void putBack(session.key, toast.info).catch((e) => toast.error(errMsg(e)))}>
            <RefreshIcon width={16} height={16} />
            {tr("Undo Tidy Up")}
          </DropdownItem>
        )}
        <DropdownSeparator />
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
  const [width, setWidth] = React.useState(0);
  React.useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [session.title, width]);
  React.useEffect(() => {
    if (!ref.current || typeof ResizeObserver === "undefined") return undefined;
    const seen = new ResizeObserver(([e]) => setWidth(Math.round(e.contentRect.width)));
    seen.observe(ref.current);
    return () => seen.disconnect();
  }, []);
  return (
    <textarea
      ref={ref}
      rows={1}
      value={session.title}
      maxLength={200}
      readOnly={session.tidying}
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

/** Whether it is listening, or saved: one place says how the note is. */
function NoteStatus({ session }: { session: NoteSession }) {
  const speech = useSpeech();
  const here = speech.key === session.key ? speech.state : "off";
  const [, tick] = React.useReducer((n: number) => n + 1, 0);
  React.useEffect(() => {
    if (here !== "listening") return undefined;
    const t = window.setInterval(tick, 1000);
    return () => window.clearInterval(t);
  }, [here]);
  if (here === "listening") {
    return (
      <span className="whitespace-nowrap text-bad">
        <span role="status">{tr("Listening")}</span> <span className="num">{timerFmt(Date.now() - speech.since)}</span>
      </span>
    );
  }
  if (here === "writing") return <span role="status">{tr("Writing it down…")}</span>;
  return <SaveStatus session={session} />;
}

function NotePane({ session, wide, focus, onAsk }: { session: NoteSession; wide: boolean; focus: number; onAsk: (what: Asking) => void }) {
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
        <>
          {/* As tall without its buttons, which come with the first letter: the
              line being typed must not move under the cursor. */}
          <div className="flex min-h-12 items-start gap-1 pl-[46px] pr-3 pt-3">
            <Title session={session} onEnter={() => setEnter((n) => n + 1)} />
            {wide && <NoteActions session={session} onAsk={onAsk} />}
          </div>
          <NoteAbout session={session} alone={!wide} onLinked={() => setEnter((n) => n + 1)} onReminder={() => onAsk("remind")} />
        </>
      }
      status={wide ? <NoteStatus session={session} /> : undefined}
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
  const [asking, setAsking] = React.useState<Asking | null>(null);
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
          <span className={cn("min-w-0 flex-1", note && "px-1 text-xs leading-tight text-muted-foreground")}>{note && session && <NoteStatus session={session} />}</span>
          {note && session && <NoteActions session={session} onAsk={setAsking} />}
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
            {session && <NotePane session={session} wide={wide} focus={focus} onAsk={setAsking} />}
          </section>
        )}
      </div>
      {asking && session && (
        <React.Suspense fallback={null}>
          {asking === "remind" ? <RemindDialog session={session} onClose={() => setAsking(null)} /> : <SendDialog session={session} onClose={() => setAsking(null)} />}
        </React.Suspense>
      )}
    </div>
  );
}
