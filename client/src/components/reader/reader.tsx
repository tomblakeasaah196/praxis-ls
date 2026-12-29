/**
 * Reader — a PDF read over the whole screen (doc/DOCUMENT_LIBRARY.md §12).
 *
 * Chapters and this person's highlights on the left, a search in the text, a jump to a page, dark pages and
 * a zoom; the text opens where this person stopped, on whichever of their
 * devices, or at the exact page of the link that brought them. The same reader
 * opens the Learning texts, a few pages of a large file at a time, and every
 * PDF of the Library.
 *
 * It covers the app's own top bar too: the text and nothing else. It fills the
 * app's window rather than the computer's screen, for the reasons
 * the live map gives (shipment-map.tsx): the other windows stay one key away,
 * and an iPhone has no other full screen. It opens over whatever opened it, a
 * page or a window, and gives the focus back.
 *
 * On a phone its tools are where the thumb is: the pages, the chapters and My
 * Notes at the foot, the search behind its own button.
 *
 * MY NOTES stands beside the page where there is room, and is its own window or
 * the whole screen where there is not. Words selected on a page go into the note
 * being written, with the document and the page; a press on that line comes back
 * here.
 *
 * LISTEN reads the page aloud and goes on to the next, in the language each page is
 * in, with the words lit as they are said (use-listen.ts).
 */
import * as React from "react";
import * as RadixDialog from "@radix-ui/react-dialog";
import { fromNotice } from "@/lib/overlay";
import { cn } from "@/lib/cn";
import { useImmersive } from "@/lib/immersive";
import { percentFmt } from "@/lib/format";
import { screenLang, tr, tv } from "@/lib/i18n";
import { errMsg } from "@/lib/use-resource";
import { useIsDesktop, useMediaQuery } from "@/lib/use-media-query";
import { openPdf, type Lost, type OpenPdf, type PdfSource } from "@/lib/pdf-source";
import { readingApi, type Chapter, type Highlight, type ReadingItem } from "@/lib/reading-api";
import { whyNot } from "@/components/pdf-pages";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { DropdownItem, DropdownMenu } from "@/components/ui/dropdown-menu";
import { ChevronIcon, MoonIcon, MoreIcon, PlusIcon, SearchIcon, SpeakerIcon, StopIcon, SunIcon, XIcon } from "@/components/ui/icons";
import { MoreMenu } from "@/components/ui/more-menu";
import { NotesIcon } from "@/components/quick-actions";
import { withChunkReload } from "@/lib/chunk-reload";
import { besideThePage, closeNotes, getNotesState, noteDown, openNotes, raiseNotes, toggleNotes, turnsPages, useNotes } from "@/features/notes/notes-store";
import { inLive } from "@/features/notes/on-screen";
import { useToast } from "@/components/ui/toast";
import { MenuIcon } from "@/app/layout/nav-icons";
import { Desk, type DeskHandle, type ScanWords } from "./desk";
import { HighlightList } from "./highlight-list";
import { downThePage, useHighlights } from "./highlights";
import { TakeSentence, type TakeHandle } from "./take-sentence";
import { useListen, type Listening } from "./use-listen";
import { useFind, type Search } from "./use-find";
import { chapterAt, outlineOf, quoted } from "./words";
import { reportFailure } from "@/lib/fault-capture";
import { HighlightIcon } from "@/features/notes/note-icons";
import { Segmented } from "@/components/ui/segmented";
import { reference as rules } from "@shared";

const NotesBeside = React.lazy(withChunkReload(() => import(/* @guide:pressed */ "@/features/notes/notes-beside")));

export type ReaderProps = {
  /** The document, and under it its edition. */
  title: string;
  edition?: string;
  /** Beside the title: "Replaced". */
  mark?: React.ReactNode;
  /** FR and EN, where the document has both. */
  languages?: React.ReactNode;
  source: PdfSource;
  /** Names the file: another one is another text, opened at the same page. */
  id: string;
  /** Where this person's place is kept; none for a file outside the Library. */
  place?: ReadingItem;
  /** The exact page a link asked for. */
  page?: number | null;
  /** Words to show on that page: they are looked for as if typed. */
  words?: string | null;
  /** Finds words on the server; without it, in the PDF itself. */
  search?: Search;
  /** Why the words cannot be looked for yet. */
  noSearch?: string | null;
  /** The words read on the pages that are pictures. The same function for as long as the text is. */
  scanWords?: ScanWords;
  /** The language of the file, as whoever added it left it: what a page too short to tell is read in. */
  language?: "fr" | "en" | "both" | null;
  /** Its words are public, as a law's are: a voice that sends them to its maker may read them aloud. Never said of anything else. */
  publicWords?: boolean;
  onDownload: () => void;
  /** Over the pages: what this person was asked to do with it. */
  notice?: React.ReactNode;
  /** Ask others to read it, for whoever may. */
  onAsk?: (page: number) => void;
  /** The address of a page of this text. */
  linkTo?: (page: number) => string;
  onClose: () => void;
};

type Side = "chapters" | "highlights";

const NIGHT_KEY = "praxis.reader.night";
/** Dark pages: this person's own choice on this device, else what the app is. */
function nightAtFirst(): boolean {
  try {
    const own = localStorage.getItem(NIGHT_KEY);
    if (own) return own === "1";
  } catch {
    /* @silent:storage private mode: follow the app */
  }
  return document.documentElement.classList.contains("dark");
}
function keepNight(on: boolean) {
  try {
    localStorage.setItem(NIGHT_KEY, on ? "1" : "0");
  } catch {
    /* @silent:storage private mode: it lasts until the reader closes */
  }
}

const ZOOMS = [0.5, 0.67, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3];
const zoomed = (now: number, by: 1 | -1) => (by > 0 ? ZOOMS.find((z) => z > now + 0.01) : [...ZOOMS].reverse().find((z) => z < now - 0.01)) ?? now;
/** Past any honest wait for a first page: say so, and offer the file itself. */
const LATE_MS = 12_000;
/** A page stayed on this long is where the reader stopped. */
const STOPPED_MS = 1500;

const tool = "grid h-9 min-w-9 shrink-0 place-items-center rounded-md px-1.5 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:pointer-events-none disabled:opacity-40 aria-pressed:bg-accent aria-pressed:text-primary-ink";

/** The text reads on without it: it opens at its first page, or where they last stopped. We are told. */
const missed = (e: unknown, about: { where: string }) => {
  reportFailure(e, about);
  return null;
};

/** At the foot of a phone: the picture, and its name under it. */
const footTool = "flex min-h-11 flex-col items-center justify-center gap-0.5 px-3 text-xs text-muted-foreground";

export function Reader(props: ReaderProps) {
  const { title, edition, mark, languages, id, linkTo, onDownload, onClose, noSearch } = props;
  const wide = useIsDesktop();
  // On a tablet the search needs the room: the zoom goes behind More, as on a phone.
  const roomy = useMediaQuery("(min-width: 1280px)", true);
  const toast = useToast();
  // The app's own bars and its round button are away on a phone: closing My Notes put them back over the page.
  useImmersive(!wide);
  const [night, setNight] = React.useState(nightAtFirst);
  const [zoom, setZoom] = React.useState<number | null>(null);
  const [scale, setScale] = React.useState(1);
  const [side, setSide] = React.useState<Side | null>(wide ? "chapters" : null);
  /** The one it opens on again. */
  const lastSide = React.useRef<Side>("chapters");
  if (side) lastSide.current = side;
  const [searching, setSearching] = React.useState(Boolean(props.words));
  const [typed, setTyped] = React.useState(props.words ?? "");

  const desk = React.useRef<DeskHandle>(null);
  const pages = React.useRef<HTMLDivElement>(null);
  const bar = React.useRef<TakeHandle>(null);
  const box = React.useRef<HTMLInputElement>(null);
  const opener = React.useRef(document.activeElement as HTMLElement | null);
  // Another language is another file at the same page.
  const text = useText(props);
  const { doc, first, chapters, highlights: kept, startAt, failed, late, lost, page, pageRef, setPage } = text;
  const find = useFind(noSearch ? "" : typed, { doc, search: props.search, page: pageRef });
  const total = doc?.numPages ?? 0;
  const here = chapterAt(chapters, page);

  const goTo = (n: number, share?: number) => desk.current?.goTo(n, share);
  const listen = useListen({ doc, scanWords: props.scanWords, language: props.language === "fr" || props.language === "en" ? props.language : screenLang(), mayLeave: props.publicWords === true, onTrouble: (words) => toast.info(words) });
  const toggleListen = () => (listen.state === "off" ? listen.start(page) : listen.stop());
  const marks = useHighlights(props.place, kept);
  const notes = useMyNotes({
    wide, roomy, linkTo, goTo, title,
    makeRoom: () => setSide(null),
    text: props.place && props.place.shelf !== "vault" ? props.place.id : null,
    show: (n, words) => {
      goTo(n);
      pageRef.current = n; // the search starts from there, before the page has been drawn
      setTyped(words);
      setSearching(true);
    },
  });
  const openSearch = () => {
    setSearching(true);
    requestAnimationFrame(() => {
      box.current?.focus();
      box.current?.select();
    });
  };
  const closeSearch = () => {
    setTyped("");
    setSearching(false);
    desk.current?.focus();
  };
  // Once the pages are there, the keys move them, unless the person went elsewhere meanwhile.
  React.useEffect(() => {
    if (doc && document.activeElement?.classList.contains("reader")) desk.current?.focus();
  }, [doc]);
  const toggleNight = () => {
    keepNight(!night);
    setNight(!night);
  };
  const copyLink = async () => {
    if (!linkTo) return;
    try {
      await navigator.clipboard.writeText(new URL(linkTo(page), window.location.origin).href);
      toast.success(tv("Link to page {{n}} copied.", { n: page }));
    } catch (e) {
      toast.error(errMsg(e));
    }
  };

  const searchBox = (
    <div className={cn("flex h-9 min-w-0 items-center gap-1 rounded-md border border-input bg-background pl-2.5 pr-1 focus-within:ring-2 focus-within:ring-ring", wide ? "w-56 xl:w-80" : "flex-1")}>
      <SearchIcon width={15} height={15} className="shrink-0 text-muted-foreground" />
      <input
        ref={box}
        type="text"
        value={typed}
        disabled={!doc || Boolean(noSearch)}
        onChange={(e) => setTyped(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            find.step(e.shiftKey ? -1 : 1);
          }
        }}
        placeholder={tr("Search in this text")}
        aria-label={tr("Search in this text")}
        className="min-w-0 flex-1 bg-transparent text-sm text-foreground placeholder:text-muted-foreground focus:outline-none disabled:cursor-not-allowed"
      />
      {typed.trim() && (
        <>
          <span role="status" className="num shrink-0 whitespace-nowrap text-xs text-muted-foreground">
            {find.failed
              ? tr("Not Searched")
              : find.total
                ? tv("{{n}} of {{total}}", { n: find.at, total: find.total })
                : find.busy || find.query !== typed.trim()
                  ? tr("Searching…")
                  : tr("Not Found")}
          </span>
          <button type="button" className="grid h-7 w-6 place-items-center text-muted-foreground hover:text-foreground disabled:opacity-40" disabled={!find.total} onClick={() => find.step(-1)} aria-label={tr("Previous Match")} title={tr("Previous Match")}>
            <ChevronIcon width={14} height={14} className="rotate-180" />
          </button>
          <button type="button" className="grid h-7 w-6 place-items-center text-muted-foreground hover:text-foreground disabled:opacity-40" disabled={!find.total} onClick={() => find.step(1)} aria-label={tr("Next Match")} title={tr("Next Match")}>
            <ChevronIcon width={14} height={14} />
          </button>
        </>
      )}
    </div>
  );

  const moreItems = (
    <>
      {linkTo && <DropdownItem onSelect={() => void copyLink()}>{tr("Copy Link to This Page")}</DropdownItem>}
      {props.onAsk && <DropdownItem onSelect={() => props.onAsk?.(page)}>{tr("Ask to Read")}</DropdownItem>}
      <DropdownItem onSelect={onDownload}>{tr("Download")}</DropdownItem>
      {!wide && <DropdownItem onSelect={toggleNight}>{night ? tr("Light Pages") : tr("Dark Pages")}</DropdownItem>}
      {!(wide && roomy) && (
        <>
          <DropdownItem onSelect={() => setZoom(zoomed(scale, 1))}>{tr("Zoom In")}</DropdownItem>
          <DropdownItem onSelect={() => setZoom(zoomed(scale, -1))}>{tr("Zoom Out")}</DropdownItem>
          {zoom !== null && <DropdownItem onSelect={() => setZoom(null)}>{tr("Fit Width")}</DropdownItem>}
        </>
      )}
    </>
  );
  const sideName = props.place ? tr("Chapters and Highlights") : tr("Chapters");
  /** On a phone each has its own button at the foot; with the room, one opens the panel both are in. */
  const footSide = (which: Side, words: string, icon: React.ReactNode) => (
    <button type="button" className={cn(footTool, "aria-expanded:text-primary-ink")} aria-expanded={side === which} onClick={() => setSide(side === which ? null : which)}>
      {icon}
      <span>{words}</span>
    </button>
  );
  const name = (
    <div className="min-w-0">
      <RadixDialog.Title className="truncate text-sm font-semibold leading-tight">{title}</RadixDialog.Title>
      {(edition || mark) && (
        <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
          {edition && <span className="truncate">{edition}</span>}
          {mark}
        </div>
      )}
    </div>
  );
  const pageBox = <PageBox page={page} total={total} onGo={goTo} />;

  return (
    <RadixDialog.Root open onOpenChange={(o) => !o && onClose()}>
      <RadixDialog.Portal>
        <RadixDialog.Content
          aria-describedby={undefined}
          // The keyboard is the reader's from the start: arrows and Page Down read on, Ctrl+F searches.
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            (e.currentTarget as HTMLElement).focus();
          }}
          onPointerDownOutside={(e) => fromNotice(e) && e.preventDefault()}
          onInteractOutside={(e) => fromNotice(e) && e.preventDefault()}
          onEscapeKeyDown={(e) => {
            // Escape leaves what it is in first: the bar over a selection, My Notes, the search, then the reader.
            const from = e.target instanceof Element ? e.target : null;
            if (from?.closest("[data-notes-beside]")) {
              e.preventDefault();
              if (from instanceof HTMLInputElement && from.type === "search" && from.value) return;
              closeNotes();
              desk.current?.focus();
              return;
            }
            if (bar.current?.close()) return e.preventDefault();
            if (document.activeElement !== box.current && !searching) return;
            e.preventDefault();
            closeSearch();
          }}
          onCloseAutoFocus={(e) => {
            e.preventDefault();
            if (opener.current?.isConnected) opener.current.focus();
          }}
          onKeyDown={(e) => {
            if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "f" && !noSearch) {
              e.preventDefault();
              openSearch();
            }
          }}
          // It covers the bar too, or the app's own menus would sit over the text. The
          // class `reader` keeps a strip that high above its header (client/src/index.css).
          // eslint-disable-next-line praxis/panel-below-titlebar
          className={cn("reader fixed inset-0 z-50 flex flex-col overflow-hidden bg-background text-foreground focus:outline-none", night && "reader-night")}
        >
          {wide ? (
            <div role="toolbar" aria-label={tr("Reading")} className="flex h-14 shrink-0 items-center gap-3 border-b bg-card px-3">
              <div className="flex min-w-0 flex-1 items-center gap-2">
                <button type="button" className={tool} aria-expanded={Boolean(side)} aria-label={sideName} title={sideName} onClick={() => setSide(side ? null : lastSide.current)}>
                  <MenuIcon width={20} height={20} />
                </button>
                {name}
                {languages}
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <button type="button" className={tool} disabled={page <= 1} onClick={() => goTo(page - 1)} aria-label={tr("Previous Page")} title={tr("Previous Page")}>
                  <ChevronIcon width={16} height={16} className="rotate-180" />
                </button>
                {pageBox}
                <button type="button" className={tool} disabled={!doc || page >= total} onClick={() => goTo(page + 1)} aria-label={tr("Next Page")} title={tr("Next Page")}>
                  <ChevronIcon width={16} height={16} />
                </button>
              </div>
              <div className="flex shrink-0 items-center justify-end gap-1">
                {searchBox}
                {roomy && (
                  <>
                    <button type="button" className={tool} disabled={!doc} onClick={() => setZoom(zoomed(scale, -1))} aria-label={tr("Zoom Out")} title={tr("Zoom Out")}>
                      <span aria-hidden className="text-base leading-none">−</span>
                    </button>
                    <button type="button" className={cn(tool, "num w-14 text-[13px]")} disabled={!doc} onClick={() => setZoom(null)} aria-label={tr("Fit Width")} title={tr("Fit Width")}>
                      {doc ? percentFmt(Math.round(scale * 100)) : ""}
                    </button>
                    <button type="button" className={tool} disabled={!doc} onClick={() => setZoom(zoomed(scale, 1))} aria-label={tr("Zoom In")} title={tr("Zoom In")}>
                      <PlusIcon width={16} height={16} />
                    </button>
                  </>
                )}
                {listen.can && (
                  <button type="button" className={tool} disabled={!doc} aria-pressed={listen.state !== "off"} onClick={toggleListen} aria-label={tr("Listen")} title={tr("Listen")}>
                    <SpeakerIcon width={18} height={18} />
                  </button>
                )}
                <button type="button" className={tool} aria-pressed={notes.open} onClick={notes.toggle} aria-label={tr("My Notes")} title={tr("My Notes")}>
                  <NotesIcon width={17} height={17} />
                </button>
                <button type="button" className={tool} aria-pressed={night} onClick={toggleNight} aria-label={tr("Dark Pages")} title={tr("Dark Pages")}>
                  {night ? <SunIcon width={17} height={17} /> : <MoonIcon width={17} height={17} />}
                </button>
                <MoreMenu label={tr("More")} className="border-0">{moreItems}</MoreMenu>
                <Button size="sm" variant="outline" icon={null} onClick={onClose} className="ml-1 shrink-0">
                  {tr("Exit Full Screen")}
                </Button>
              </div>
            </div>
          ) : (
            <header className="flex h-14 shrink-0 items-center gap-2 border-b bg-card px-2">
              {searching ? (
                <>
                  {searchBox}
                  <button type="button" className={cn(tool, "h-11 min-w-11")} onClick={closeSearch} aria-label={tr("Close Search")}>
                    <XIcon width={20} height={20} />
                  </button>
                </>
              ) : (
                <>
                  <button type="button" className={cn(tool, "h-11 min-w-11")} onClick={onClose} aria-label={tr("Exit Full Screen")}>
                    <XIcon width={20} height={20} />
                  </button>
                  <div className="min-w-0 flex-1">{name}</div>
                  {languages}
                  <button type="button" className={cn(tool, "h-11 min-w-11")} disabled={!doc || Boolean(noSearch)} onClick={openSearch} aria-label={tr("Search in this text")}>
                    <SearchIcon width={20} height={20} />
                  </button>
                </>
              )}
            </header>
          )}

          {props.notice}
          {noSearch && (
            <p className="shrink-0 border-b bg-card px-4 py-1.5 text-xs text-muted-foreground">{noSearch}</p>
          )}
          {find.failed && typed.trim() && <Callout tone="warn" className="m-2 shrink-0">{find.failed}</Callout>}
          {lost && (
            <Callout tone="warn" className="m-2 shrink-0" action={<Button size="sm" variant="outline" onClick={lost.retry}>{tr("Try Again")}</Button>}>
              {tr("Some pages did not arrive.")} {errMsg(lost.error)}
            </Callout>
          )}

          <div className="relative flex min-h-0 flex-1">
            {side && (
              <div className={cn("flex min-h-0 flex-col bg-card", wide ? "w-72 shrink-0 border-r xl:w-80" : "absolute inset-0 z-10")}>
                {wide && props.place && (
                  <Segmented
                    label={sideName}
                    value={side}
                    onChange={setSide}
                    options={[
                      { value: "chapters", label: tr("Chapters") },
                      { value: "highlights", label: tr("Highlights") },
                    ]}
                    className="m-3 mb-2 flex shrink-0 [&>button]:flex-1"
                  />
                )}
                {!(wide && props.place) && <h3 className="shrink-0 px-4 pb-2 pt-3 text-sm font-semibold">{side === "chapters" ? tr("Chapters") : tr("Highlights")}</h3>}
                {side === "chapters" ? (
                  <Chapters
                    chapters={chapters}
                    here={here}
                    ready={Boolean(doc)}
                    onOpen={(c) => {
                      goTo(c.page);
                      if (!wide) setSide(null);
                    }}
                  />
                ) : (
                  <HighlightList
                    list={marks.list}
                    ready={marks.on || !doc}
                    onOpen={(h) => {
                      goTo(h.page, downThePage(h));
                      if (!wide) setSide(null);
                    }}
                    onNote={(h) => void notes.take(h.words, h.page)}
                    onColour={marks.recolour}
                    onRemove={(h) => void marks.remove(h)}
                  />
                )}
              </div>
            )}
            <div ref={pages} className="relative min-w-0 flex-1">
              {doc && (
                <TakeSentence
                  ref={bar}
                  within={pages}
                  highlights={marks.list}
                  onNote={(words, on) => void notes.take(words, on)}
                  onListen={listen.can ? listen.say : undefined}
                  onColour={
                    marks.on
                      ? (taken, colour, mark) => {
                          if (mark) marks.recolour(mark, colour);
                          else if (taken.areas.length > rules.HIGHLIGHT_AREAS) toast.info(tr("That is too much for one highlight. Select fewer words."));
                          else marks.add(taken, colour);
                        }
                      : undefined
                  }
                  onRemove={(h) => void marks.remove(h)}
                />
              )}
              {doc && first ? (
                <Desk
                  key={id}
                  ref={desk}
                  doc={doc}
                  first={first}
                  title={title}
                  startAt={startAt}
                  zoom={zoom}
                  night={night}
                  query={find.query}
                  match={find.match}
                  scanWords={props.scanWords}
                  highlights={marks.list}
                  said={listen.at}
                  onPage={setPage}
                  onScale={setScale}
                />
              ) : (
                <div className="mx-auto max-w-md px-6 pt-20 text-center text-sm text-muted-foreground" aria-busy={!failed}>
                  <p role="status">{failed || (late ? tr("The preview is taking too long.") : tr("Preparing the page…"))}</p>
                  {(failed || late) && (
                    <Button size="sm" variant="outline" className="mt-4" onClick={onDownload}>{tr("Download")}</Button>
                  )}
                </div>
              )}
            </div>
            {wide && notes.open && (
              <React.Suspense fallback={<div aria-hidden className="w-[22rem] shrink-0 border-l bg-card xl:w-[25rem]" />}>
                <NotesBeside />
              </React.Suspense>
            )}
          </div>

          {listen.state !== "off" && <ListenBar listen={listen} wide={wide} />}
          {!wide && (
            <footer className="shrink-0 border-t bg-card px-3 pb-[max(0.25rem,env(safe-area-inset-bottom))] pt-1.5">
              <div className="flex items-center gap-3">
                <input
                  type="range"
                  min={1}
                  max={Math.max(1, total)}
                  value={page}
                  disabled={!doc}
                  onChange={(e) => goTo(Number(e.target.value))}
                  aria-label={tr("Page")}
                  aria-valuetext={tv("Page {{n}} of {{total}}", { n: page, total })}
                  className="reader-pages h-8 min-w-0 flex-1 cursor-pointer"
                  style={{ "--read": `${total > 1 ? ((page - 1) / (total - 1)) * 100 : 0}%` } as React.CSSProperties}
                />
                {pageBox}
              </div>
              <div className="flex items-center justify-around">
                {footSide("chapters", tr("Chapters"), <MenuIcon width={20} height={20} />)}
                {listen.can && (
                  <button type="button" className={cn(footTool, "aria-pressed:text-primary-ink")} disabled={!doc} aria-pressed={listen.state !== "off"} onClick={toggleListen}>
                    <SpeakerIcon width={20} height={20} />
                    <span>{tr("Listen")}</span>
                  </button>
                )}
                <button type="button" className={footTool} onClick={notes.toggle}>
                  <NotesIcon width={20} height={20} />
                  <span>{tr("My Notes")}</span>
                </button>
                {props.place && footSide("highlights", tr("Highlights"), <HighlightIcon width={20} height={20} />)}
                <DropdownMenu
                  label={tr("More")}
                  align="end"
                  trigger={
                    <button type="button" className={footTool}>
                      <MoreIcon width={20} height={20} />
                      <span>{tr("More")}</span>
                    </button>
                  }
                >
                  {moreItems}
                </DropdownMenu>
              </div>
            </footer>
          )}
        </RadixDialog.Content>
      </RadixDialog.Portal>
    </RadixDialog.Root>
  );
}

/** My Notes, from the page being read: beside it with the room, over it without. */
function useMyNotes({ wide, roomy, linkTo, goTo, title, makeRoom, text, show }: Pick<ReaderProps, "linkTo" | "title"> & {
  wide: boolean;
  roomy: boolean;
  goTo: (page: number) => void;
  /** The chapters go: a narrow screen has no room for both and the page. */
  makeRoom: () => void;
  /** This file in Learning. */
  text: string | null;
  /** Turn to a page with these words lit on it. */
  show: (page: number, words: string) => void;
}) {
  const { open } = useNotes();
  const toast = useToast();
  React.useEffect(() => {
    besideThePage(wide);
    // Open already, and now under this: it comes back over it.
    if (!wide && getNotesState().open) raiseNotes();
  }, [wide]);
  React.useEffect(() => () => besideThePage(false), []);

  const now = React.useRef({ linkTo, goTo, makeRoom, text, show });
  now.current = { linkTo, goTo, makeRoom, text, show };
  // A line of a note that leads to this text turns to its page, and does not open it again.
  React.useEffect(
    () =>
      turnsPages((to) => {
        const [, link, n, words] = /^(.*[?&]page=(\d+))(?:&find=([^&]+))?$/.exec(to) ?? [];
        const page = Number(n);
        if (!page || now.current.linkTo?.(page) !== link) return false;
        if (words) now.current.show(page, decodeURIComponent(words));
        else now.current.goTo(page);
        return true;
      }, () => now.current.text),
    [],
  );
  React.useEffect(() => {
    if (open && wide && !roomy) now.current.makeRoom();
  }, [open, wide, roomy]);

  const take = async (words: string, page: number) => {
    // One notebook for both sides, and a document of TEST is not there in LIVE: no way back to it.
    const to = inLive() ? linkTo?.(page) : undefined;
    const done = await noteDown({ text: quoted(words), from: { name: title, page, to } }, { show: wide });
    if (!done) toast.info(tr("Your note is being put in order. Add the sentence in a moment."));
    else if (!wide) toast.info(tr("Added to My Notes."), { open: { label: tr("Open"), onOpen: openNotes } });
  };
  return { open, toggle: toggleNotes, take };
}

/** Under the page while it is read aloud: where the voice is, and how to hold it. */
function ListenBar({ listen, wide }: { listen: Listening; wide: boolean }) {
  const paused = listen.state === "paused";
  const size = wide ? undefined : "h-11";
  return (
    <div role="region" aria-label={tr("Reading Aloud")} className="flex shrink-0 items-center gap-2 border-t bg-card px-4 py-2 text-sm">
      <SpeakerIcon width={18} height={18} className={cn("shrink-0 text-primary-mark", !paused && "motion-safe:animate-pulse")} />
      <span className={cn("min-w-0 truncate", !wide && "flex-1")}>
        {!listen.at ? tr("Preparing the page…") : paused ? tv("Paused on page {{n}}", { n: listen.at.page }) : tv("Reading page {{n}} aloud", { n: listen.at.page })}
      </span>
      <Button size="sm" variant="outline" className={size} onClick={paused ? listen.goOn : listen.pause}>{paused ? tr("Go On") : tr("Pause")}</Button>
      <Button size="sm" variant="ghost" className={size} icon={<StopIcon width={14} height={14} />} onClick={listen.stop}>{tr("Stop")}</Button>
    </div>
  );
}

/** "46 of 212": the page being read, and the way to any other. */
function PageBox({ page, total, onGo }: { page: number; total: number; onGo: (n: number) => void }) {
  const [typed, setTyped] = React.useState<string | null>(null);
  const go = () => {
    const n = Number(typed);
    if (typed && n >= 1) onGo(n);
    setTyped(null);
  };
  return (
    <span className="num flex shrink-0 items-center gap-1.5 whitespace-nowrap text-sm text-muted-foreground">
      <input
        type="text"
        inputMode="numeric"
        value={typed ?? String(page)}
        disabled={!total}
        aria-label={tr("Go to Page")}
        onFocus={(e) => e.target.select()}
        onChange={(e) => setTyped(e.target.value.replace(/\D/g, "").slice(0, 5))}
        onBlur={go}
        onKeyDown={(e) => {
          if (e.key === "Enter") go();
        }}
        className="h-9 w-12 rounded-md border border-input bg-background text-center text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      />
      {total ? tv("of {{total}}", { total }) : ""}
    </span>
  );
}

function Chapters({ chapters, here, ready, onOpen }: { chapters: readonly Chapter[]; here: number; ready: boolean; onOpen: (c: Chapter) => void }) {
  const now = React.useRef<HTMLButtonElement>(null);
  React.useEffect(() => {
    now.current?.scrollIntoView?.({ block: "nearest" });
  }, [here]);
  return (
    <nav aria-label={tr("Chapters")} className="flex min-h-0 flex-1 flex-col">
      {chapters.length ? (
        <ul className="min-h-0 flex-1 overflow-y-auto px-2 pb-4">
          {chapters.map((c, i) => (
            <li key={i}>
              <button
                ref={i === here ? now : undefined}
                type="button"
                aria-current={i === here ? "true" : undefined}
                onClick={() => onOpen(c)}
                className={cn(
                  "flex min-h-9 w-full scroll-my-24 items-center gap-3 rounded-md border-l-[3px] border-transparent py-1.5 pr-2 text-left text-sm hover:bg-accent",
                  c.depth === 0 && "font-semibold",
                  i === here && "border-primary bg-accent",
                )}
                style={{ paddingLeft: 8 + Math.min(c.depth, 4) * 16 }}
              >
                <span className="min-w-0 flex-1 break-words">{c.title}</span>
                <span className="num shrink-0 text-xs font-normal text-muted-foreground">{c.page}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="px-4 text-sm text-muted-foreground">{ready ? tr("This text has no list of chapters. Search it, or go to a page.") : tr("Loading…")}</p>
      )}
    </nav>
  );
}

/** The text itself: its pages, its chapters, and the page to open at. */
function useText({ source, id, place, page: asked }: ReaderProps) {
  const [open, setOpen] = React.useState<{ id: string; doc: OpenPdf["doc"]; first: { w: number; h: number }; startAt: number } | null>(null);
  const [chapters, setChapters] = React.useState<readonly Chapter[]>([]);
  const [highlights, setHighlights] = React.useState<readonly Highlight[] | null>(null);
  const [failed, setFailed] = React.useState<string | null>(null);
  const [late, setLate] = React.useState(false);
  const [lost, setLost] = React.useState<Lost | null>(null);
  const [page, setShown] = React.useState(asked ?? 1);
  const pageRef = React.useRef(page);
  const setPage = React.useCallback((n: number) => {
    pageRef.current = n;
    setShown(n);
  }, []);
  // Read when a text opens, and not a reason to open it again.
  const now = React.useRef({ source, place, asked });
  now.current = { source, place, asked };
  const opened = React.useRef(false);

  React.useEffect(() => {
    const stop = new AbortController();
    let mine: OpenPdf | null = null;
    // Another language of the text being read: the same page of it.
    const same = opened.current ? pageRef.current : null;
    setOpen(null);
    setChapters([]);
    setHighlights(null);
    setFailed(null);
    setLate(false);
    setLost(null);
    const timer = window.setTimeout(() => setLate(true), LATE_MS);
    (async () => {
      const { source: from, place: at, asked: exact } = now.current;
      const kept = at ? readingApi.open(at).catch((e) => missed(e, { where: "reader.place" })) : null;
      mine = await openPdf(from, (l) => !stop.signal.aborted && setLost(l), stop.signal);
      if (stop.signal.aborted) return mine.close();
      const { doc } = mine;
      const v = (await doc.getPage(1)).getViewport({ scale: 1 });
      const was = await kept;
      if (stop.signal.aborted) return;
      const startAt = Math.min(doc.numPages, Math.max(1, (same ?? exact ?? was?.page) || 1));
      opened.current = true;
      setPage(startAt);
      setHighlights(was?.highlights ?? null);
      setOpen({ id, doc, first: { w: v.width, h: v.height }, startAt });
      const list = was?.chapters ?? (await outlineOf(doc));
      if (!stop.signal.aborted) setChapters(list);
    })()
      .catch((e) => !stop.signal.aborted && setFailed(whyNot(e)))
      .finally(() => window.clearTimeout(timer));
    return () => {
      stop.abort();
      window.clearTimeout(timer);
      mine?.close();
    };
  }, [id, setPage]);

  // Where the reader stops, kept for next time: a page stayed on, or the one they leave from.
  const doc = open?.doc ?? null;
  const startAt = open?.startAt ?? 1;
  const keep = React.useRef<() => void>(() => {});
  React.useEffect(() => {
    if (!doc) return;
    // Of this text, whichever one is open by the time it is left.
    const { place: at } = now.current;
    let saved = startAt;
    const save = () => {
      if (!at || saved === pageRef.current) return;
      saved = pageRef.current;
      readingApi.stop(at, saved).catch((e) => missed(e, { where: "reader.stop" }));
    };
    const leave = () => document.visibilityState === "hidden" && save();
    document.addEventListener("visibilitychange", leave);
    keep.current = save;
    return () => {
      document.removeEventListener("visibilitychange", leave);
      save();
    };
  }, [doc, startAt]);
  React.useEffect(() => {
    const timer = window.setTimeout(() => keep.current(), STOPPED_MS);
    return () => window.clearTimeout(timer);
  }, [page]);

  return { doc, first: open?.first ?? null, startAt, chapters, highlights, failed, late, lost, page, pageRef, setPage };
}
