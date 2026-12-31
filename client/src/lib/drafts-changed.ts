/** Told on `window` when there is one mail draft more or one less, so the number beside Drafts follows the composer. */
import * as React from "react";

export const DRAFTS_EVENT = "praxis:drafts";

/** Say so, and hand back what the server answered. */
export const draftsChanged = <T,>(answer: T): T => {
  window.dispatchEvent(new Event(DRAFTS_EVENT));
  return answer;
};

/** Run `fn` when a draft was started or thrown away, wherever that was done. */
export function useDraftsChanged(fn: () => void) {
  const ref = React.useRef(fn);
  ref.current = fn;
  React.useEffect(() => {
    const on = () => ref.current();
    window.addEventListener(DRAFTS_EVENT, on);
    return () => window.removeEventListener(DRAFTS_EVENT, on);
  }, []);
}
