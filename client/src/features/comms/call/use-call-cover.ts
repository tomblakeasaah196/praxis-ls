/** When the black cover comes over the call screen of a phone: call-cover.tsx. */
import * as React from "react";

/** Without a touch for this long, the call screen covers itself. */
export const COVER_AFTER_MS = 8_000;

/**
 * Is the cover on? `ref` goes on the call screen: a touch, a move or a key
 * inside it starts the eight seconds again.
 */
export function useCallCover(ref: React.RefObject<HTMLElement>, on: boolean): {
  covered: boolean;
  /** The keyboard was on one of the controls: it moves to the cover's button. */
  byKeyboard: boolean;
  uncover: () => void;
} {
  const [covered, setCovered] = React.useState(false);
  const [byKeyboard, setByKeyboard] = React.useState(false);
  const [touched, setTouched] = React.useState(0);
  React.useEffect(() => {
    if (!on) {
      setCovered(false);
      return;
    }
    if (covered) return;
    const el = ref.current;
    const cover = () => {
      setByKeyboard(!!el?.querySelector(":focus-visible"));
      // The cover fills the screen's own box, which may have been scrolled.
      if (el) el.scrollTop = 0;
      setCovered(true);
    };
    let timer = setTimeout(cover, COVER_AFTER_MS);
    const again = () => {
      clearTimeout(timer);
      timer = setTimeout(cover, COVER_AFTER_MS);
    };
    const kinds = ["pointerdown", "pointermove", "keydown", "scroll"] as const;
    kinds.forEach((k) => el?.addEventListener(k, again, { capture: true, passive: true }));
    return () => {
      clearTimeout(timer);
      kinds.forEach((k) => el?.removeEventListener(k, again, { capture: true }));
    };
  }, [on, covered, touched, ref]);
  const uncover = React.useCallback(() => {
    setCovered(false);
    setTouched((n) => n + 1);
  }, []);
  return { covered: covered && on, byKeyboard, uncover };
}
