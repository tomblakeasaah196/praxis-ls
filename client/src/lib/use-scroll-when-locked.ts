/**
 * Keeps a portaled list scrollable while a modal Dialog is open.
 *
 * A modal Radix Dialog locks scrolling with react-remove-scroll, which cancels
 * every wheel and touchmove whose target is outside the dialog's own content.
 * A picker's results list is portaled to <body> (so the dialog's scrolling body
 * cannot clip it), which puts it outside that content: without this the
 * results could be seen but not scrolled with a wheel or a finger.
 *
 * Native scrolling is left alone wherever it is allowed: only an event that
 * something else cancelled is replayed here, after the event has finished
 * dispatching. Used by every field whose list opens this way: `SearchSelect`,
 * `<Select>`, and the file, employee and entity pickers.
 *
 * @example
 * const listRef = useScrollWhenLocked();
 * <div ref={listRef} className="max-h-72 overflow-auto">…</div>
 *
 * Returns a callback ref. Put it on the element that scrolls (the one with
 * `overflow-auto`), not on a wrapper around it.
 */
import * as React from "react";

export function useScrollWhenLocked() {
  const [el, setEl] = React.useState<HTMLElement | null>(null);
  React.useEffect(() => {
    if (!el) return;
    let lastY: number | null = null;
    const replay = (ev: Event, dy: number) => {
      setTimeout(() => {
        if (ev.defaultPrevented && dy) el.scrollTop += dy;
      }, 0);
    };
    const onWheel = (ev: WheelEvent) => {
      // deltaMode 1 is lines (Firefox), 2 is pages.
      const unit = ev.deltaMode === 1 ? 16 : ev.deltaMode === 2 ? el.clientHeight : 1;
      replay(ev, ev.deltaY * unit);
    };
    const onTouchStart = (ev: TouchEvent) => {
      lastY = ev.touches[0]?.clientY ?? null;
    };
    const onTouchMove = (ev: TouchEvent) => {
      const y = ev.touches[0]?.clientY;
      if (y === undefined || lastY === null) return;
      replay(ev, lastY - y);
      lastY = y;
    };
    el.addEventListener("wheel", onWheel, { passive: true });
    el.addEventListener("touchstart", onTouchStart, { passive: true });
    el.addEventListener("touchmove", onTouchMove, { passive: true });
    return () => {
      el.removeEventListener("wheel", onWheel);
      el.removeEventListener("touchstart", onTouchStart);
      el.removeEventListener("touchmove", onTouchMove);
    };
  }, [el]);
  return setEl;
}
