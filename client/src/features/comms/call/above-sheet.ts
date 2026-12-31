/**
 * How far from the foot of the screen something has to stand to be above the
 * sheet that is open there, or null while there is none, or no room over it.
 *
 * A dialog comes up from the foot of a phone. The call's round button keeps its
 * place on a phone and lies over everything, so it lay on the first words of
 * every question; over the dimmed page above the sheet it covers nothing.
 */
import * as React from "react";

const OPEN = '[role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"]';
const GAP = 8;
/** Less page than this over a sheet, and it is a page of its own. */
const LEAST_PX = 40;

/** `size` is the height of what stands there. */
export function useAboveSheet(on: boolean, size: number): number | null {
  const [bottom, setBottom] = React.useState<number | null>(null);
  React.useEffect(() => {
    if (!on) return setBottom(null);
    const watched = new Set<Element>();
    const apply = () => {
      let reach = 0;
      for (const el of document.querySelectorAll<HTMLElement>(OPEN)) {
        if (!watched.has(el)) {
          watched.add(el);
          grows.observe(el);
        }
        // Its height and not its rectangle: while it comes up, that one still moves.
        if (parseFloat(getComputedStyle(el).bottom) === 0) reach = Math.max(reach, el.offsetHeight);
      }
      const room = window.innerHeight - reach;
      setBottom(reach && room >= LEAST_PX ? Math.min(reach + GAP, window.innerHeight - size - GAP / 2) : null);
    };
    const grows = new ResizeObserver(apply);
    const comes = new MutationObserver(apply);
    apply();
    comes.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-state"] });
    window.addEventListener("resize", apply);
    return () => {
      grows.disconnect();
      comes.disconnect();
      window.removeEventListener("resize", apply);
    };
  }, [on, size]);
  return on ? bottom : null;
}
