/**
 * What can be done with the words just selected on a page: Add to My Notes, Listen,
 * and the four colours of a highlight. A press on a highlight brings the same back,
 * to change its colour or to remove it.
 *
 * It stands under the selection, or above it at the foot of the screen, once the
 * mouse is let go. A finger makes a selection longer by its handles, so there it
 * comes when the selection has stopped moving, clear of them.
 */
import * as React from "react";
import { cn } from "@/lib/cn";
import { tr } from "@/lib/i18n";
import { NotesIcon } from "@/components/quick-actions";
import { Button } from "@/components/ui/button";
import { SpeakerIcon, TrashIcon } from "@/components/ui/icons";
import type { Colour, Highlight } from "@/lib/reading-api";
import { ColourDots } from "./highlight-list";
import { highlightAt } from "./highlights";
import { selectedIn, type Selected } from "./words";

/** A handle under the last word is about this tall. */
const CLEAR = { mouse: 8, touch: 30 };
const STILL_MS = 250;

/** A finger is this much wider than what it presses, in ten-thousandths of the page. */
const FINGER = 80;

type Taken = Selected & {
  /** The highlight that was pressed, when it is one. */
  mark?: Highlight;
};

/** Where a highlight stands on the screen, or null once its page has left. */
function standing(el: HTMLElement, mark: Highlight): Taken | null {
  const boxes = mark.areas.flatMap(([n, x, y, w, h]) => {
    const p = el.querySelector(`[data-page="${n}"]`)?.getBoundingClientRect();
    return p ? [{ left: p.left + (x / 1e4) * p.width, top: p.top + (y / 1e4) * p.height, width: (w / 1e4) * p.width, height: (h / 1e4) * p.height }] : [];
  });
  const last = boxes[boxes.length - 1];
  if (!last) return null;
  return { mark, text: mark.words, page: mark.page, areas: mark.areas, x: last.left + last.width / 2, top: Math.min(...boxes.map((b) => b.top)), bottom: last.top + last.height };
}

export type TakeHandle = {
  /** Put the bar away; false when it was not there. */
  close: () => boolean;
};

export const TakeSentence = React.forwardRef<TakeHandle, {
  /** What the pages are in; the selection has to be. */
  within: React.RefObject<HTMLElement>;
  highlights: readonly Highlight[];
  onNote: (text: string, page: number) => void;
  /** None: this browser has no voice. */
  onListen?: (text: string, page: number) => void;
  /** None: this text keeps no highlights. */
  onColour?: (taken: Selected, colour: Colour, mark?: Highlight) => void;
  onRemove: (mark: Highlight) => void;
}>(function TakeSentence({ within, highlights, onNote, onListen, onColour, onRemove }, ref) {
  const [taken, setTaken] = React.useState<Taken | null>(null);
  const [at, setAt] = React.useState<{ left: number; top: number } | null>(null);
  const bar = React.useRef<HTMLDivElement>(null);
  const finger = React.useRef(false);
  const held = React.useRef(taken);
  held.current = taken;
  const known = React.useRef(highlights);
  known.current = highlights;
  const done = () => {
    setTaken(null);
    document.getSelection()?.removeAllRanges();
  };
  React.useImperativeHandle(ref, () => ({
    close: () => {
      if (!bar.current) return false;
      done();
      return true;
    },
  }));

  React.useEffect(() => {
    const el = within.current;
    if (!el) return undefined;
    let timer = 0;
    let pressed = false;
    const show = (found: Taken | null) => {
      const box = el.getBoundingClientRect();
      setTaken(found && { ...found, x: found.x - box.left, top: found.top - box.top, bottom: found.bottom - box.top });
    };
    // A press on a highlight ends any selection: that is no reason to put its bar away.
    const look = () => {
      const found = selectedIn(el);
      if (found) show(found);
      else setTaken((was) => (was?.mark ? was : null));
    };
    const pressedOn = (e: MouseEvent) => {
      const paper = e.target instanceof Element && e.target.closest("[data-page]");
      if (selectedIn(el) || bar.current?.contains(e.target as globalThis.Node)) return;
      const p = paper ? paper.getBoundingClientRect() : null;
      const mark = paper && p?.width ? highlightAt(known.current, Number(paper.getAttribute("data-page")), ((e.clientX - p.left) / p.width) * 1e4, ((e.clientY - p.top) / p.height) * 1e4, finger.current ? FINGER : 0) : null;
      show(mark && standing(el, mark));
    };
    const later = () => {
      window.clearTimeout(timer);
      if (!pressed) timer = window.setTimeout(look, STILL_MS);
    };
    const down = (e: PointerEvent) => {
      finger.current = e.pointerType !== "mouse";
      if (finger.current || bar.current?.contains(e.target as globalThis.Node)) return;
      pressed = true;
      setTaken(null);
    };
    const up = () => {
      if (!pressed) return;
      pressed = false;
      // The browser drops a selection that was pressed on after this event.
      window.clearTimeout(timer);
      timer = window.setTimeout(look, 0);
    };
    const moved = () =>
      window.requestAnimationFrame(() => {
        const mark = held.current?.mark;
        if (mark) show(standing(el, mark));
        else if (selectedIn(el)) look();
      });
    document.addEventListener("selectionchange", later);
    document.addEventListener("pointerdown", down);
    document.addEventListener("pointerup", up);
    el.addEventListener("click", pressedOn);
    el.addEventListener("scroll", moved, true);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("selectionchange", later);
      document.removeEventListener("pointerdown", down);
      document.removeEventListener("pointerup", up);
      el.removeEventListener("click", pressedOn);
      el.removeEventListener("scroll", moved, true);
    };
  }, [within]);

  React.useLayoutEffect(() => {
    const el = within.current;
    const b = bar.current;
    if (!taken || !el || !b) return setAt(null);
    const clear = finger.current ? CLEAR.touch : CLEAR.mouse;
    const under = taken.bottom + clear;
    const over = taken.top - clear - b.offsetHeight;
    const lowest = el.clientHeight - b.offsetHeight - 8;
    setAt({
      left: Math.max(8, Math.min(taken.x - b.offsetWidth / 2, el.clientWidth - b.offsetWidth - 8)),
      top: Math.max(8, Math.min(under <= lowest || over < 8 ? under : over, lowest)),
    });
  }, [taken, within]);

  if (!taken) return null;
  return (
    <div
      ref={bar}
      role="toolbar"
      aria-label={tr("With the Selected Words")}
      // The words stay selected while a button here is pressed.
      onMouseDown={(e) => e.preventDefault()}
      style={at ?? { left: 0, top: 0, visibility: "hidden" }}
      className="absolute z-20 flex max-w-[calc(100%-1rem)] flex-wrap items-center justify-center gap-1 rounded-lg border bg-card p-1 shadow-[var(--shadow-l)]"
    >
      <Button
        size="sm"
        icon={<NotesIcon width={16} height={16} />}
        className="[@media(pointer:coarse)]:h-11"
        onClick={() => {
          onNote(taken.text, taken.page);
          done();
        }}
      >
        {/* With the bin beside it too, a phone has room for its picture alone. */}
        <span className={cn(taken.mark && "max-sm:sr-only")}>{tr("Add to My Notes")}</span>
      </Button>
      {onListen && (
        <button
          type="button"
          aria-label={tr("Listen")}
          title={tr("Listen")}
          onClick={() => {
            onListen(taken.text, taken.page);
            done();
          }}
          className="grid h-9 w-9 place-items-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11"
        >
          <SpeakerIcon width={18} height={18} />
        </button>
      )}
      {onColour && taken.areas.length > 0 && (
        <ColourDots
          value={taken.mark?.colour}
          onPick={(c) => {
            onColour(taken, c, taken.mark);
            done();
          }}
        />
      )}
      {taken.mark && (
        <button
          type="button"
          aria-label={tr("Remove Highlight")}
          title={tr("Remove Highlight")}
          onClick={() => {
            if (taken.mark) onRemove(taken.mark);
            done();
          }}
          className="grid h-9 w-9 place-items-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11"
        >
          <TrashIcon width={16} height={16} />
        </button>
      )}
    </div>
  );
});
