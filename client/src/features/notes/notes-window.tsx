/**
 * My Notes as a window over whatever is on screen (owner, 25/12/2026).
 *
 * On a computer it is dragged by its bar and sized from its corner, and comes
 * back where it was left. It never closes by itself: it is there to be written
 * in while the screen behind it is read and used. On a phone it is the whole
 * screen, and does not move.
 *
 * OVER A FORM TOO. It is Radix's Dialog in its non-modal shape, because the
 * windows it has to open over are Radix's: an open form holds the focus and
 * turns off presses outside itself, and only another layer of the same stack is
 * let in. `data-above-windows` tells that form a press in here is not a press
 * outside it (lib/overlay.ts), so noting a figure down never closes the form it
 * is read from.
 */
import * as React from "react";
import * as RadixDialog from "@radix-ui/react-dialog";
import { useNavigate } from "react-router-dom";
import { cn } from "@/lib/cn";
import { useConnection } from "@/lib/connection";
import { tr } from "@/lib/i18n";
import { useImmersive } from "@/lib/immersive";
import { useIsCompact } from "@/lib/use-media-query";
import { ExpandIcon, PanelCloseIcon } from "@/components/ui/icons";
import { BarButton, NotesPanel } from "./notes-panel";
import { sessionOf } from "./note-sessions";
import { NOTES_ROUTE, closeNotes, getNotesState } from "./notes-store";

type Box = { x: number; y: number; w: number; h: number };
const BOX_KEY = "praxis.notes.box";
const MIN = { w: 340, h: 320 };
const GAP = 8;

const barHeight = () => parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--titlebar-h")) || 56;

/** Inside the screen, whatever the screen has become since. */
function fit(b: Box): Box {
  const top = barHeight() + GAP;
  const w = Math.max(MIN.w, Math.min(b.w, window.innerWidth - 2 * GAP));
  const h = Math.max(MIN.h, Math.min(b.h, window.innerHeight - top - GAP));
  return {
    w,
    h,
    x: Math.max(GAP, Math.min(b.x, window.innerWidth - w - GAP)),
    y: Math.max(top, Math.min(b.y, window.innerHeight - h - GAP)),
  };
}
function loadBox(): Box {
  const w = 800;
  const h = 560;
  const first = { w, h, x: window.innerWidth - w - 28, y: window.innerHeight - h - 28 };
  try {
    const v = JSON.parse(localStorage.getItem(BOX_KEY) || "null") as Partial<Box> | null;
    return fit(v && [v.x, v.y, v.w, v.h].every((n) => Number.isFinite(n)) ? (v as Box) : first);
  } catch {
    /* @silent:parse — where it was is lost: it opens where it first did. */
    return fit(first);
  }
}
function keepBox(b: Box): void {
  try {
    localStorage.setItem(BOX_KEY, JSON.stringify(b));
  } catch {
    /* @silent:storage — it opens where it first did next time. */
  }
}

const MOVES: Record<string, [number, number]> = { ArrowLeft: [-24, 0], ArrowRight: [24, 0], ArrowUp: [0, -24], ArrowDown: [0, 24] };

export default function NotesWindow() {
  const compact = useIsCompact();
  const { status: connection } = useConnection();
  const navigate = useNavigate();
  const panel = React.useRef<HTMLDivElement>(null);
  const [box, setBox] = React.useState(loadBox);
  const now = React.useRef(box);
  now.current = box;
  // A phone's own bars go while it is open, and its height follows the keyboard.
  useImmersive(compact);

  // Back to what opened it, unless the person has gone on to something else.
  const opener = React.useRef<Element | null>(null);
  React.useLayoutEffect(() => {
    const el = panel.current;
    opener.current = document.activeElement;
    return () => {
      const at = document.activeElement;
      const back = opener.current;
      if ((at === document.body || (el && el.contains(at))) && back instanceof HTMLElement && document.contains(back)) {
        window.setTimeout(() => back.focus({ preventScroll: true }), 0);
      }
    };
  }, []);

  React.useEffect(() => {
    const onResize = () => setBox((b) => fit(b));
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  // The corner is the browser's own (CSS `resize`), which writes the element's
  // size and tells nobody: read it back when the press ends.
  const settle = () => {
    const el = panel.current;
    if (!el || compact) return;
    const b = fit({ ...now.current, w: el.offsetWidth, h: el.offsetHeight });
    setBox(b);
    keepBox(b);
  };

  const drag = (e: React.PointerEvent<HTMLDivElement>) => {
    if (compact || e.button !== 0 || (e.target as Element).closest("button")) return;
    const from = { px: e.clientX, py: e.clientY, ...now.current };
    const bar = e.currentTarget;
    bar.setPointerCapture(e.pointerId);
    const move = (ev: PointerEvent) => setBox(fit({ ...now.current, x: from.x + ev.clientX - from.px, y: from.y + ev.clientY - from.py }));
    const end = () => {
      bar.removeEventListener("pointermove", move);
      bar.removeEventListener("pointerup", end);
      bar.removeEventListener("pointercancel", end);
      keepBox(now.current);
    };
    bar.addEventListener("pointermove", move);
    bar.addEventListener("pointerup", end);
    bar.addEventListener("pointercancel", end);
  };
  const nudge = (e: React.KeyboardEvent) => {
    const by = MOVES[e.key];
    if (!by || compact) return;
    e.preventDefault();
    const b = fit({ ...now.current, x: now.current.x + by[0], y: now.current.y + by[1] });
    setBox(b);
    keepBox(b);
  };

  const full = () => {
    const s = sessionOf(getNotesState().key);
    // The note goes with it: the page and the window hold the same one.
    navigate(s && s.rev > 0 ? `${NOTES_ROUTE}?note=${s.id}` : NOTES_ROUTE);
    closeNotes();
  };

  return (
    <RadixDialog.Root open modal={false} onOpenChange={(o) => !o && closeNotes()}>
      <RadixDialog.Portal>
        <RadixDialog.Content
          ref={panel}
          data-above-windows=""
          data-notes-window=""
          aria-describedby={undefined}
          onOpenAutoFocus={(e) => e.preventDefault()}
          onCloseAutoFocus={(e) => e.preventDefault()}
          onInteractOutside={(e) => e.preventDefault()}
          onEscapeKeyDown={(e) => {
            const at = e.target as Element | null;
            const inside = !!at && (panel.current?.contains(at) || at === document.body);
            // Esc in the page belongs to the page; in a search with words it clears them.
            if (!inside || e.isComposing || (at instanceof HTMLInputElement && at.type === "search" && at.value)) e.preventDefault();
            // It closes My Notes and nothing else: the Meeting View and the full-screen map
            // listen for Esc on the document, and left with it (PPL-10).
            else e.stopImmediatePropagation();
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape") e.stopPropagation();
          }}
          onPointerUp={settle}
          style={compact ? undefined : { left: box.x, top: box.y, width: box.w, height: box.h }}
          className={cn(
            "fixed z-50 flex flex-col overflow-hidden bg-background text-foreground focus:outline-none",
            // On a phone, room for the "You're offline" pill (offline-indicator.tsx): it covered the bar, and
            // with it the words that say the note is kept, and the note's own buttons.
            compact && connection === "unreachable" && "[&>*]:mt-11",
            compact
              ? "inset-x-0 top-[max(var(--titlebar-h),var(--immersive-top,0px))] h-[calc(var(--immersive-h,100dvh)-var(--titlebar-h))] pb-[var(--immersive-safe-bottom,env(safe-area-inset-bottom))]"
              : "min-h-[320px] min-w-[340px] resize rounded-xl border border-border shadow-[var(--shadow-l)] animate-fade-in",
          )}
        >
          <NotesPanel
            bar={{
              props: {
                onPointerDown: drag,
                className: compact ? "pt-[calc(0.375rem+var(--below-titlebar-pad))]" : "cursor-move touch-none select-none bg-card",
              },
              title: (words) => (
                <RadixDialog.Title asChild>
                  <h2
                    className="ml-1.5 shrink-0 rounded-sm text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    // @prose:keep how to move the window, said on hover: a sentence, not a name
                    {...(compact ? {} : { tabIndex: 0, onKeyDown: nudge, title: tr("Drag to move, or use the arrow keys") })}
                  >
                    {words}
                  </h2>
                </RadixDialog.Title>
              ),
              controls: (
                <>
                  <BarButton label={tr("Open Full Page")} onClick={full} className="max-md:hidden">
                    <ExpandIcon width={17} height={17} />
                  </BarButton>
                  <BarButton label={tr("Close")} onClick={closeNotes}>
                    <PanelCloseIcon width={17} height={17} />
                  </BarButton>
                </>
              ),
            }}
          />
        </RadixDialog.Content>
      </RadixDialog.Portal>
    </RadixDialog.Root>
  );
}
