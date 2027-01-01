/**
 * How far down each page of this visit was left, for the way back to it.
 *
 * The shell scrolls one box for every page (`<main>`), so a page opened from far
 * down another one opened in its middle, and a list gone back to stood at its
 * top again: its rows are not there yet when it is drawn, the box has nothing to
 * scroll, and the browser puts it at 0 (click tests, 01/01/2027).
 *
 * `<KeepPlace>` (app/layout/keep-place.tsx) writes and reads this for every page.
 * A list needs nothing of its own. Kept by the step of the history, so the
 * browser's arrows and the app's find it, and by address for a link that goes
 * back (`BACK`).
 */
import { listAddress } from "@/lib/record-360";

export type Place = {
  /** React Router's `location.key`: one step of the history. */
  key: string;
  /** `pathname + search`. */
  url: string;
  /** The page. */
  top: number;
  /** The list beside an open record (`<IndexPane>`), which scrolls by itself. */
  list: number;
};

/** The state of a link that goes BACK to a page, not to a new look at it. */
export const BACK = { back: true } as const;
export const goesBack = (state: unknown): boolean => (state as { back?: unknown } | null)?.back === true;

const LIMIT = 100;
let places: Place[] = [];

/** The step stood on now. Said again, it is the last one. */
export function rememberPlace(place: Place): Place {
  places = [...places.filter((p) => p.key !== place.key), place].slice(-LIMIT);
  return place;
}

/** Where a page was left: that very step, or the last one of that address for a link back. */
export function placeLeft(key: string, url: string, back: boolean): Place | undefined {
  const step = places.find((p) => p.key === key);
  if (step || !back) return step;
  return [...places].reverse().find((p) => p.url === url || listAddress(p.url) === url);
}

/** For a test: nobody has been anywhere. */
export const forgetPlaces = () => void (places = []);

/** What ends the wait for the rows: the person moves the page, or uses it. */
const TAKEN_OVER = ["wheel", "touchstart", "pointerdown", "keydown"] as const;
/** The very gesture that went back can still be going on: Alt+← held down, or two
 *  fingers swept sideways over a trackpad. */
const stillGoingBack = (e: Event) =>
  (e instanceof KeyboardEvent && e.repeat) || (e instanceof WheelEvent && Math.abs(e.deltaX) > Math.abs(e.deltaY));
/** A list on a slow line. After that the page is left alone. */
const PATIENCE_MS = 20_000;

/**
 * Keep putting the page where it was left while its rows arrive, and again if
 * they are read anew, until the person does something. Returns the stop.
 */
export function holdPlace(put: () => void, page: HTMLElement, onEnd: () => void): () => void {
  // Before the browser paints them: the list is never seen at its top first.
  const rows = new MutationObserver(put);
  const stop = () => {
    rows.disconnect();
    cancelAnimationFrame(frame);
    clearTimeout(timer);
    for (const type of TAKEN_OVER) window.removeEventListener(type, takenOver, true);
    onEnd();
  };
  const takenOver = (e: Event) => {
    if (!stillGoingBack(e)) stop();
  };
  const timer = setTimeout(stop, PATIENCE_MS);
  rows.observe(page, { childList: true, subtree: true });
  for (const type of TAKEN_OVER) window.addEventListener(type, takenOver, { capture: true, passive: true });
  put();
  // Once more when the page's own first effects have run.
  const frame = requestAnimationFrame(put);
  return stop;
}
