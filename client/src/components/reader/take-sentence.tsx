/**
 * What can be done with the words just selected on a page: Add to My Notes.
 *
 * It stands under the selection, or above it at the foot of the screen, once the
 * mouse is let go. A finger makes a selection longer by its handles, so there it
 * comes when the selection has stopped moving, clear of them.
 */
import * as React from "react";
import { tr } from "@/lib/i18n";
import { NotesIcon } from "@/components/quick-actions";
import { Button } from "@/components/ui/button";
import { selectedIn } from "./words";

/** A handle under the last word is about this tall. */
const CLEAR = { mouse: 8, touch: 30 };
const STILL_MS = 250;

type Taken = { text: string; page: number; x: number; top: number; bottom: number };

export function TakeSentence({ within, onNote }: {
  /** What the pages are in; the selection has to be. */
  within: React.RefObject<HTMLElement>;
  onNote: (text: string, page: number) => void;
}) {
  const [taken, setTaken] = React.useState<Taken | null>(null);
  const [at, setAt] = React.useState<{ left: number; top: number } | null>(null);
  const bar = React.useRef<HTMLDivElement>(null);
  const finger = React.useRef(false);

  React.useEffect(() => {
    const el = within.current;
    if (!el) return undefined;
    let timer = 0;
    let pressed = false;
    const look = () => {
      const found = selectedIn(el);
      const box = el.getBoundingClientRect();
      setTaken(found && { text: found.text, page: found.page, x: found.x - box.left, top: found.top - box.top, bottom: found.bottom - box.top });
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
    const moved = () => window.requestAnimationFrame(() => selectedIn(el) && look());
    document.addEventListener("selectionchange", later);
    document.addEventListener("pointerdown", down);
    document.addEventListener("pointerup", up);
    el.addEventListener("scroll", moved, true);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("selectionchange", later);
      document.removeEventListener("pointerdown", down);
      document.removeEventListener("pointerup", up);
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
      className="absolute z-20 flex items-center gap-1 rounded-lg border bg-card p-1 shadow-[var(--shadow-l)]"
    >
      <Button
        size="sm"
        icon={<NotesIcon width={16} height={16} />}
        className="[@media(pointer:coarse)]:h-11"
        onClick={() => {
          onNote(taken.text, taken.page);
          setTaken(null);
          document.getSelection()?.removeAllRanges();
        }}
      >
        {tr("Add to My Notes")}
      </Button>
    </div>
  );
}
