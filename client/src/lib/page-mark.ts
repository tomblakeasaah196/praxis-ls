/**
 * Says on `<html>` that something is on the page, for a style rule that stands
 * somewhere else: while the screen of a call is up, the messages that pop up
 * move beside it (index.css).
 *
 * NOT `:root:has([data-call-surface="screen"])`, which asks the same and needs
 * no script. The browser then asks it again each time anything at all is added
 * to the page, and restyles the whole page for the answer. Measured on a
 * contract beside its editor (01/01/2027, APP-56): ten of the thirteen seconds
 * the page was busy while somebody typed twenty letters, and on a PC four times
 * slower more than a minute. An attribute is read when it changes, which is
 * when a call starts and ends. `src/test/page-wide-rules.test.ts` keeps such a
 * rule out.
 */
import * as React from "react";

const held = new Map<string, number>();

/** `name` is an attribute of `<html>` for as long as one component holds it. */
export function usePageMark(name: `data-${string}`): void {
  React.useLayoutEffect(() => {
    const root = document.documentElement;
    held.set(name, (held.get(name) ?? 0) + 1);
    root.setAttribute(name, "");
    return () => {
      const left = (held.get(name) ?? 1) - 1;
      held.set(name, left);
      if (!left) root.removeAttribute(name);
    };
  }, [name]);
}
