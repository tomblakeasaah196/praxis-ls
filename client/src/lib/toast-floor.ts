/**
 * `--toast-floor`: a card that stays at the foot of the screen until somebody
 * answers it says how high it reaches, and the toasts stack above it instead of
 * lying under it. Unset, they start where they always have (`toast.tsx`).
 *
 * The card itself stands on `--fab-floor` (`fab-floor.ts`), the top of the
 * message box. When the box grows the card moves without changing its own size,
 * so what is written on the root element is watched too.
 */
import * as React from "react";

const GAP = 8;
const VAR = "--toast-floor";

export function useToastFloor(ref: React.RefObject<HTMLElement | null>): void {
  React.useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const root = document.documentElement;
    let said = "";
    const apply = () => {
      // Not its rectangle: while it comes in, that one is still moving.
      const reach = parseFloat(getComputedStyle(el).bottom) + el.offsetHeight;
      const now = Number.isFinite(reach) && el.offsetHeight ? `${Math.round(reach + GAP)}px` : "";
      if (now === said) return;
      said = now;
      if (now) root.style.setProperty(VAR, now);
      else root.style.removeProperty(VAR);
    };
    apply();
    const size = new ResizeObserver(apply);
    size.observe(el);
    const floor = new MutationObserver(apply);
    floor.observe(root, { attributes: true, attributeFilter: ["style"] });
    window.addEventListener("resize", apply);
    return () => {
      size.disconnect();
      floor.disconnect();
      window.removeEventListener("resize", apply);
      root.style.removeProperty(VAR);
    };
  }, [ref]);
}
