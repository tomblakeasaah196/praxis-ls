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

export function fromNotice(e: { target: EventTarget | null }): boolean {
  return e.target instanceof Element && Boolean(e.target.closest(ABOVE_WINDOWS));
}

/** `onInteractOutside` for an overlay that closes on a real outside press. */
export function keepOpenForNotices(e: { target: EventTarget | null; preventDefault: () => void }): void {
  if (fromNotice(e)) e.preventDefault();
}
