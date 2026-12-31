/** When the black cover comes over the call screen of a phone: call-cover.tsx. */
import * as React from "react";
import type { AudioState } from "./audio-route";
import { coverOpened, coverWasOpened } from "./call-awake";

/** Sound on the earpiece: the phone is at a cheek, or about to be. */
export const COVER_AT_CHEEK_MS = 8_000;
/** On the earpiece, once somebody has slid the cover open: they are looking at
 *  the phone. And where the browser does not say where the sound plays (an
 *  iPhone, a phone without names for its microphones). */
export const COVER_LOOKED_AT_MS = 20_000;
/** On the loudspeaker or in a headset no cheek is near: only against presses in
 *  a pocket, and for the battery. */
export const COVER_FAR_MS = 60_000;

/** Where the sound plays, by the same list the sound button offers. */
const routeOf = (audio?: AudioState | null) => (audio?.kind === "route" ? audio.current : null);

function coverAfter(route: ReturnType<typeof routeOf>): number {
  if (route === "speaker" || route === "headset") return COVER_FAR_MS;
  return route === "earpiece" && !coverWasOpened() ? COVER_AT_CHEEK_MS : COVER_LOOKED_AT_MS;
}

/**
 * Is the cover on? `ref` goes on the call screen: a touch, a move or a key
 * inside it starts the time again, and so does a change of where the sound
 * plays. That never takes a cover away: only the slider and the button do.
 */
export function useCallCover(ref: React.RefObject<HTMLElement>, on: boolean, audio?: AudioState | null): {
  covered: boolean;
  /** The keyboard was on one of the controls: it moves to the cover's button. */
  byKeyboard: boolean;
  uncover: () => void;
} {
  const [covered, setCovered] = React.useState(false);
  const [byKeyboard, setByKeyboard] = React.useState(false);
  const [touched, setTouched] = React.useState(0);
  const route = routeOf(audio);
  React.useEffect(() => {
    if (!on) {
      setCovered(false);
      return;
    }
    if (covered) return;
    const el = ref.current;
    const after = coverAfter(route);
    const cover = () => {
      setByKeyboard(!!el?.querySelector(":focus-visible"));
      // The cover fills the screen's own box, which may have been scrolled.
      if (el) el.scrollTop = 0;
      setCovered(true);
    };
    let timer = setTimeout(cover, after);
    const again = () => {
      clearTimeout(timer);
      timer = setTimeout(cover, after);
    };
    const kinds = ["pointerdown", "pointermove", "keydown", "scroll"] as const;
    kinds.forEach((k) => el?.addEventListener(k, again, { capture: true, passive: true }));
    return () => {
      clearTimeout(timer);
      kinds.forEach((k) => el?.removeEventListener(k, again, { capture: true }));
    };
  }, [on, covered, touched, ref, route]);
  const uncover = React.useCallback(() => {
    coverOpened();
    setCovered(false);
    setTouched((n) => n + 1);
  }, []);
  return { covered: covered && on, byKeyboard, uncover };
}
