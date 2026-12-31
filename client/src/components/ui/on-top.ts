/**
 * What stands above the page while a picture is taken of it (top-layer.tsx says
 * why), and where that opens its own menus.
 */
import * as React from "react";

type Popover = HTMLElement & { showPopover?: () => void; hidePopover?: () => void };

/** Every box, and how high it stands: the one lifted last is above the others. */
export const boxes = new Map<Popover, number>();
const subs = new Set<() => void>();
let lifted = false;
export const isLifted = (): boolean => lifted;

export function lift(box: Popover): void {
  box.setAttribute("popover", "manual");
  box.showPopover?.();
}
function lower(box: Popover): void {
  box.hidePopover?.();
  box.removeAttribute("popover");
}

export function liftTopLayer(on: boolean): void {
  if (lifted === on) return;
  lifted = on;
  for (const [box] of [...boxes].sort((a, b) => a[1] - b[1])) (on ? lift : lower)(box);
  subs.forEach((fn) => fn());
}

export const OnTop = React.createContext<HTMLElement | null>(null);
/** Where a menu, a hint or a dialog opens: in the lifted box it was opened from,
 *  or, as always, at the end of the page. */
export const useOnTop = (): HTMLElement | undefined => React.useContext(OnTop) ?? undefined;

export const onLifted = (fn: () => void) => {
  subs.add(fn);
  return () => void subs.delete(fn);
};
