/**
 * The list side of My Notes. It sorts itself (owner, 25/12/2026): the starred
 * notes on top, then Today, This Week, and one group a month. There is nothing
 * to file; the search reads every word.
 */
import * as React from "react";
import { keepPreviousData, useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { cn } from "@/lib/cn";
import { dateFmt } from "@/lib/format";
import { tr, trc, tv } from "@/lib/i18n";
import * as api from "@/lib/notes-api";
import type { NoteRow } from "@/lib/notes-api";
import { errMsg } from "@/lib/use-resource";
import { useCanOpenRoute } from "@/lib/route-access";
import { useIsCompact } from "@/lib/use-media-query";
import { useAiEnabled } from "@/components/ai-actions";
import { Button } from "@/components/ui/button";
import { ArrowLeftIcon, ClockIcon, PlusIcon, SearchIcon, SparklesIcon, TrashIcon } from "@/components/ui/icons";
import { Input } from "@/components/ui/input";
import { Segmented } from "@/components/ui/segmented";
import { Skeleton } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/states";
import { useToast } from "@/components/ui/toast";
import { useConfirm } from "@/components/ui/use-confirm";
import { useDebounced } from "@/lib/use-debounced";
import { ringsAt } from "./remind-times";
import { groupNotes, whenOf } from "./note-groups";
import { StarIcon } from "./note-icons";
import { LINES_KEY, LIST_KEY, refreshLists } from "./note-sessions";
import { closeNotes, newNote, openNote, showView, useNearby, type NotesView } from "./notes-store";

function Row({ note, current, onOpen }: { note: NoteRow; current: boolean; onOpen: () => void }) {
  return (
    <li>
      <button
        type="button"
        onClick={onOpen}
        aria-current={current ? "true" : undefined}
        className={cn(
          "block w-full rounded-md px-2.5 py-2 text-left transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
          current && "bg-card ring-1 ring-inset ring-border hover:bg-card",
        )}
      >
        <span className="flex items-center gap-1.5">
          <span className="min-w-0 flex-1 truncate text-sm font-medium text-foreground">{note.label}</span>
          {ringsAt(note.remind_at) && <ClockIcon width={13} height={13} aria-label={tr("Has a reminder")} className="shrink-0 text-muted-foreground" />}
          {note.is_starred && <StarIcon filled width={13} height={13} className="shrink-0 text-primary-mark" />}
        </span>
        <span className="mt-0.5 block truncate text-xs text-muted-foreground">
          <span className="mr-1.5 text-foreground">{whenOf(note.updated_at)}</span>
          {note.todo_total > 0 ? tv("{{done}} of {{total}} done", { done: note.todo_done, total: note.todo_total }) : note.snippet}
        </span>
      </button>
    </li>
  );
}

const Group = ({ label, children }: { label: string; children: React.ReactNode }) => (
  <section aria-label={label} className="mb-2">
    <h3 className="px-2.5 pb-1 pt-2 text-xs font-medium text-muted-foreground">{label}</h3>
    <ul>{children}</ul>
  </section>
);

const Nothing = ({ children }: { children: React.ReactNode }) => <p className="px-3 py-6 text-center text-sm text-muted-foreground">{children}</p>;

function Loading() {
  return (
    <div role="status" aria-label={tr("Loading")} className="space-y-3 p-2.5">
      {[0, 1, 2].map((i) => (
        <Skeleton key={i} className="h-9 w-full" />
      ))}
    </div>
  );
}

function Notes({ q, trash, currentId }: { q: string; trash: boolean; currentId: string | null }) {
  const toast = useToast();
  const [confirm, confirmDialog] = useConfirm();
  const record = useNearby()?.record;
  const list = useInfiniteQuery({
    queryKey: [...LIST_KEY, trash ? "trash" : "notes", q],
    queryFn: ({ pageParam }) => api.listMyNotes({ q, view: trash ? "trash" : "notes", before: pageParam }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.next,
    placeholderData: keepPreviousData,
  });

  // The next page comes as the end of this one nears, or at once when there is
  // not enough here to scroll.
  const box = React.useRef<HTMLDivElement>(null);
  const { hasNextPage, isFetchingNextPage, fetchNextPage } = list;
  const more = React.useCallback(() => {
    const el = box.current;
    if (el && hasNextPage && !isFetchingNextPage && el.scrollHeight - el.scrollTop - el.clientHeight < 300) void fetchNextPage();
  }, [hasNextPage, isFetchingNextPage, fetchNextPage]);
  React.useEffect(more, [more, list.data]);

  const act = async (run: () => Promise<unknown>, done: string) => {
    try {
      await run();
      toast.success(done);
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      void refreshLists();
    }
  };
  const erase = async (n: NoteRow) => {
    const yes = await confirm({
      title: tr("Delete this note for good?"),
      body: tv("“{{note}}” cannot be brought back.", { note: n.label }),
      confirmLabel: tr("Delete for Good"),
      destructive: true,
    });
    if (yes) await act(() => api.eraseNote(n.note_id), tr("Note deleted for good."));
  };

  if (list.isPending) return <Loading />;
  if (list.isError && !list.data) return <ErrorState message={errMsg(list.error)} />;
  const pages = list.data.pages;
  // What was written about the record on the screen behind comes first: it is
  // most likely what the window was opened for.
  const about = !q && !trash && record?.notes.length ? record : null;
  const above = new Set(about?.notes.map((n) => n.note_id));
  const starred = pages[0].starred.filter((n) => !above.has(n.note_id));
  // A starred note is on top, and not a second time under its date.
  const rest = pages.flatMap((p) => p.notes).filter((n) => q || trash || (!n.is_starred && !above.has(n.note_id)));

  return (
    <div ref={box} onScroll={more} className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-1.5 pb-2">
      {confirmDialog}
      {!about && !starred.length && !rest.length && (
        <Nothing>{q ? tr("No note holds these words.") : trash ? tr("Nothing here.") : tr("Your notes will show here as you write them.")}</Nothing>
      )}
      {trash ? (
        <ul>
          {rest.map((n) => (
            <li key={n.note_id} className="px-2.5 py-2">
              <span className="block truncate text-sm font-medium text-foreground">{n.label}</span>
              <span className="mt-0.5 block text-xs text-muted-foreground">{tv("Deleted {{date}}", { date: dateFmt(n.deleted_at) })}</span>
              <span className="mt-1.5 flex gap-1">
                <Button size="sm" variant="outline" className="whitespace-nowrap" onClick={() => void act(() => api.restoreNote(n.note_id), tr("Note put back."))}>
                  {tr("Put Back")}
                </Button>
                {/* @access:open a person's own note: nobody else can reach it, whatever their role */}
                <Button size="sm" variant="ghost" icon={null} className="whitespace-nowrap" onClick={() => void erase(n)}>
                  {tr("Delete for Good")}
                </Button>
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <>
          {about && (
            <Group label={tv("About {{name}}", { name: about.label })}>
              {about.notes.map((n) => (
                <Row key={n.note_id} note={n} current={n.note_id === currentId} onOpen={() => openNote(n.note_id)} />
              ))}
            </Group>
          )}
          {starred.length > 0 && (
            <Group label={trc("Starred", "note")}>
              {starred.map((n) => (
                <Row key={n.note_id} note={n} current={n.note_id === currentId} onOpen={() => openNote(n.note_id)} />
              ))}
            </Group>
          )}
          {groupNotes(rest).map((g) => (
            <Group key={g.key} label={g.label}>
              {g.notes.map((n) => (
                <Row key={n.note_id} note={n} current={n.note_id === currentId} onOpen={() => openNote(n.note_id)} />
              ))}
            </Group>
          ))}
        </>
      )}
    </div>
  );
}

/** Every starred line, under the note it is in. */
function StarredLines() {
  const lines = useQuery({ queryKey: LINES_KEY, queryFn: api.starredLines });
  if (lines.isPending) return <Loading />;
  if (lines.isError) return <ErrorState message={errMsg(lines.error)} />;
  return (
    <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-1.5 pb-2">
      {!lines.data.length && <Nothing>{tr("Star a line in a note and it shows here.")}</Nothing>}
      {lines.data.map((n) => (
        <Group key={n.note_id} label={n.label}>
          {n.starred_lines.map((l) => (
            <li key={l.n}>
              <button
                type="button"
                onClick={() => openNote(n.note_id)}
                className="flex w-full items-start gap-2 rounded-md px-2.5 py-1.5 text-left text-sm text-foreground transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <StarIcon filled width={13} height={13} className="mt-1 shrink-0 text-primary-mark" />
                <span className={cn("min-w-0 break-words", l.done && "text-muted-foreground line-through")}>{l.text}</span>
              </button>
            </li>
          ))}
        </Group>
      ))}
    </div>
  );
}

/** Its own, not the workspace's: the window is in the frame, and the frame does not depend on a page. */
function SearchBox({ q, onQ }: { q: string; onQ: (q: string) => void }) {
  const [text, setText] = React.useState(q);
  const settled = useDebounced(text, 250);
  React.useEffect(() => onQ(settled), [settled, onQ]);
  return (
    <div role="search" className="relative">
      <SearchIcon width={14} height={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
      <Input
        type="search"
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Escape") setText(""); }}
        aria-label={tr("Search your notes")}
        placeholder={tr("Search your notes")}
        autoComplete="off"
        className="pl-9"
      />
    </div>
  );
}

const FOOT =
  "flex w-full items-center gap-2 px-4 py-2.5 text-left text-xs text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring";

/**
 * Opens Praxis AI with the question begun, for the person to finish: it finds
 * the note by what it says, in their own notes only (notes.ai.js).
 */
function AskAi({ q }: { q: string }) {
  const ai = useAiEnabled();
  const canOpen = useCanOpenRoute();
  const compact = useIsCompact();
  if (!ai || !canOpen("/ai")) return null;
  const ask = () => {
    if (compact) closeNotes();
    window.dispatchEvent(new CustomEvent("praxis:open-copilot", { detail: { draft: `${tr("In my notes:")} ${q}` } }));
  };
  return (
    <button type="button" onClick={ask} className={FOOT}>
      <SparklesIcon width={14} height={14} />
      {tr("Ask Praxis AI About My Notes")}
    </button>
  );
}

export function NotesList({ view, q, onQ, currentId }: { view: NotesView; q: string; onQ: (q: string) => void; currentId: string | null }) {
  if (view === "trash") {
    return (
      <>
        <div className="flex shrink-0 items-center gap-1 px-2 pt-2">
          <Button size="sm" variant="ghost" icon={<ArrowLeftIcon width={16} height={16} />} onClick={() => showView("notes")}>
            {trc("All Notes", "note")}
          </Button>
        </div>
        <h3 className="px-4 pt-2 text-sm font-semibold text-foreground">{tr("Recently Deleted")}</h3>
        <p className="px-4 pb-1 text-xs text-muted-foreground">{tr("Kept for 30 days, then deleted for good.")}</p>
        <Notes q="" trash currentId={null} />
      </>
    );
  }
  return (
    <>
      <div className="flex shrink-0 flex-col gap-2 p-2.5 pb-1.5">
        <Button icon={<PlusIcon width={16} height={16} />} onClick={newNote} className="w-full">
          {trc("New Note", "note")}
        </Button>
        <Segmented
          label={tr("Show")}
          value={view}
          onChange={showView}
          options={[
            { value: "notes", label: trc("All Notes", "note") },
            { value: "starred", label: tr("Starred Lines") },
          ]}
          className="w-full [&>*]:flex-1"
        />
        {view === "notes" && <SearchBox q={q} onQ={onQ} />}
      </div>
      {view === "starred" ? <StarredLines /> : <Notes q={q} trash={false} currentId={currentId} />}
      <div className="shrink-0 border-t border-border py-0.5">
        <AskAi q={q} />
        <button type="button" onClick={() => showView("trash")} className={FOOT}>
          <TrashIcon width={14} height={14} />
          {tr("Recently Deleted")}
        </button>
      </div>
    </>
  );
}
