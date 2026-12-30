/**
 * The browser's top layer, for what must not be in a picture of this page
 * (doc/SMART_COMMS_GROUP_CALLS_ENGINEERING_GUIDE.md §7.4).
 *
 * Somebody who shows this Praxis page in a call shows what is IN the page: the
 * browser leaves out whatever stands in its top layer. So while the page is shown
 * the call and whatever pops up by itself are lifted there, and nobody else sees
 * them. At any other time this is a box that is not there: `display: contents`.
 *
 * What a menu, a hint or a question of the call opens would be put at the end of
 * the page, under the lifted call and inside the picture: `useOnTop` (on-top.ts)
 * gives it the box to open in instead.
 */
import * as React from "react";
import { boxes, isLifted, lift, OnTop, onLifted } from "./on-top";

/** `rank`: 0 what else comes by itself (a reminder, an error, a new right), where
 *  it always stands; 1 the messages, under the call as on the page; 2 the call. */
export function TopLayer({ rank, children }: { rank: number; children: React.ReactNode }) {
  const [box, setBox] = React.useState<HTMLElement | null>(null);
  const on = React.useSyncExternalStore(onLifted, isLifted, isLifted);
  React.useLayoutEffect(() => {
    if (!box) return;
    boxes.set(box, rank);
    if (isLifted()) lift(box);
    return () => void boxes.delete(box);
  }, [box, rank]);
  return (
    <OnTop.Provider value={on ? box : null}>
      <div ref={setBox} data-top-layer={rank}>{children}</div>
    </OnTop.Provider>
  );
}
