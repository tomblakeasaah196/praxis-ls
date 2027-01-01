/**
 * What was typed in an open window and would go with it.
 *
 * `<Dialog>` asks "Close without saving?" on an outside press, on Escape and on
 * the X when this says something would be lost (meeting of 31/12/2026: about 245
 * windows closed on a stray click and took the text with them). It watches the
 * window's own fields, so a new form is covered without a line of code.
 *
 * WHAT COUNTS. A text box, a long text or a formatted text that no longer holds
 * what it held when the typing started; and a chosen file that was not sent
 * (`useHoldWindow`). What does not: a search box, a list of choices, a tick, a
 * password or a code, and anything inside `data-not-typed`. A form that knows
 * better says so with `<Dialog dirty>`.
 *
 * A FIELD THAT LEFT THE WINDOW is either an earlier step, which counts, or a row
 * that was just saved, which does not. The difference is whether something was
 * saved after its last keystroke. Without it a window said "not saved" right
 * after saving. A field that stays in place once saved (it saves when it is left,
 * or its Save keeps the window open) gets the same reading inside
 * `data-saved-in-place`. No other field does: sending a file, or asking for an
 * estimate, is a write too, and saves nothing that is still being typed.
 */
import * as React from "react";

let saves = 0;
/** The API client calls this when the server accepted a write. */
export function noteSave(): void {
  saves += 1;
}
/** They were asked, and left what they had typed on a tab: closing the window does not ask about it again. */
export const noteLeft = noteSave;

const FIELD = 'input, textarea, [contenteditable=""], [contenteditable="true"]';
const NOT_TYPED = [
  ...["search", "password", "checkbox", "radio", "file", "range", "color", "button", "submit"].map((t) => `input[type="${t}"]`),
  '[role="combobox"]',
  '[role="searchbox"]',
  '[autocomplete="one-time-code"]',
  "[data-not-typed]",
].join(", ");

function fieldOf(target: EventTarget | null): Element | null {
  const el = target instanceof Element ? target.closest(FIELD) : null;
  return el && !el.closest(NOT_TYPED) ? el : null;
}

const isBox = (el: Element): el is HTMLInputElement | HTMLTextAreaElement =>
  el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement;
const textOf = (el: Element): string => (isBox(el) ? el.value : (el.textContent ?? ""));

type Typed = { was: string; savesThen: number };
type Hold = (id: string, held: boolean) => void;
const HoldContext = React.createContext<Hold | null>(null);
export const TypedWindowProvider = HoldContext.Provider;

/**
 * Something in this window would be lost with it, and no text box shows it: a
 * file waiting to be sent. Outside a window it does nothing.
 */
export function useHoldWindow(held: boolean): void {
  const hold = React.useContext(HoldContext);
  const id = React.useId();
  React.useEffect(() => {
    if (!hold || !held) return;
    hold(id, true);
    return () => hold(id, false);
  }, [hold, held, id]);
}

export function useTypedWindow(): {
  /** Goes on the window's own element. */
  panelRef: (el: HTMLElement | null) => void;
  hold: Hold;
  /** Would closing now lose something? */
  isTyped: () => boolean;
} {
  const panel = React.useRef<HTMLElement | null>(null);
  const typed = React.useRef(new Map<Element, Typed>());
  const holds = React.useRef(new Set<string>());

  const hold = React.useCallback<Hold>((id, held) => {
    if (held) holds.current.add(id);
    else holds.current.delete(id);
  }, []);

  /** `beforeinput` still sees the text from before the keystroke. A browser that
   *  fills a form in sends `input` alone, and then the attribute has it. */
  const note = React.useCallback((e: Event) => {
    const el = fieldOf(e.target);
    if (!el) return;
    const before = e.type === "beforeinput" ? textOf(el) : isBox(el) ? el.defaultValue : null;
    const was = typed.current.get(el)?.was ?? before;
    if (was !== null) typed.current.set(el, { was, savesThen: saves });
  }, []);

  // Listeners on the element itself: React would also hand over the typing of a
  // window opened from this one, which asks for itself.
  const panelRef = React.useCallback(
    (el: HTMLElement | null) => {
      for (const type of ["beforeinput", "input"]) {
        panel.current?.removeEventListener(type, note, true);
        el?.addEventListener(type, note, true);
      }
      panel.current = el;
      typed.current.clear();
    },
    [note],
  );

  const isTyped = React.useCallback(() => {
    if (holds.current.size > 0) return true;
    for (const [el, t] of typed.current) {
      const waiting = panel.current?.contains(el) && !el.closest("[data-saved-in-place]");
      if (textOf(el) !== t.was && (waiting || t.savesThen === saves)) return true;
    }
    return false;
  }, []);

  return { panelRef, hold, isTyped };
}
