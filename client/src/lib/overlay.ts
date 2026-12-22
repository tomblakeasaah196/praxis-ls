/**
 * A press on a notice is not a press outside the window under it.
 *
 * Toasts, "New version available", the access banner and the unsent-changes
 * card float ABOVE an open window but live outside it, so Radix read a press
 * on one as "clicked outside" and closed the window: dismissing the update
 * notice while adding an employee threw away everything typed (22/12/2026).
 *
 * Each of those notices carries `data-transient`, the mark for what comes and
 * goes by itself. An overlay passes its outside events through here.
 */
export function fromNotice(e: { target: EventTarget | null }): boolean {
  return e.target instanceof Element && Boolean(e.target.closest("[data-transient]"));
}

/** `onInteractOutside` for an overlay that closes on a real outside press. */
export function keepOpenForNotices(e: { target: EventTarget | null; preventDefault: () => void }): void {
  if (fromNotice(e)) e.preventDefault();
}
