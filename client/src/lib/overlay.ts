/**
 * A press on a notice is not a press outside the window under it.
 *
 * Toasts, "New version available", the access banner and the unsent-changes
 * card float ABOVE an open window but live outside it, so Radix read a press
 * on one as "clicked outside" and closed the window: dismissing the update
 * notice while adding an employee threw away everything typed (22/12/2026).
 *
 * What floats above windows carries one of three marks: `data-transient` for what
 * comes and goes by itself (a Help Center picture hides it), `data-above-windows`
 * for what waits to be read or answered (an error, the offer to install), and
 * `data-call-surface` for a call. An overlay passes its outside events through
 * here. `index.css` lets the last two take their own press: an open window turns
 * presses off for the rest of the page, so Answer on a ringing call closed the
 * form under it and left the phone ringing. `overlay.test.tsx` finds a new one
 * without a mark.
 */
export const ABOVE_WINDOWS =
  '[data-transient], [data-above-windows], [data-call-surface="ring"], [data-call-surface="screen"], [data-call-surface="bar"]';

const onNotice = (target: EventTarget | null): boolean => target instanceof Element && Boolean(target.closest(ABOVE_WINDOWS));

/**
 * The last press that landed on a notice. Radix asks about a press once its
 * click is over, and by then the button pressed may be gone with what it
 * closed: out of the page, it no longer says what it was on. The back arrow of
 * My Notes closed the form under it this way (25/12/2026).
 */
let pressed: EventTarget | null = null;
if (typeof document !== "undefined") {
  document.addEventListener("pointerdown", (e) => { pressed = onNotice(e.target) ? e.target : null; }, true);
}

export function fromNotice(e: { target: EventTarget | null }): boolean {
  return onNotice(e.target) || (e.target !== null && e.target === pressed);
}

/** `onInteractOutside` for an overlay that closes on a real outside press. */
export function keepOpenForNotices(e: { target: EventTarget | null; preventDefault: () => void }): void {
  if (fromNotice(e)) e.preventDefault();
}
