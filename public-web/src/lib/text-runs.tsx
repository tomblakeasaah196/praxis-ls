/**
 * Words in an element of their own, so a page translator cannot crash the page.
 * The same file as `client/src/lib/text-runs.tsx`: change both.
 *
 * Chrome and Edge translate a page by swapping each text node for `<font>`
 * elements. React still holds the text node it made, and when it next has to
 * put something in front of those words (`insertBefore`) or take them away
 * (`removeChild`), it points at a node that is no longer there. The browser
 * throws NotFoundError and the whole screen comes down. SmartLS hit it on the
 * mail page on 21 and 22 Dec 2026, and in chat on 16 Dec (PR #911). The staff
 * app is no longer translated; this site still is, by the owner's decision of
 * 22 Dec 2026, so here it is the only thing that keeps the page up.
 *
 * A translator changes what is INSIDE an element and leaves the element where
 * it is. So words drawn as the only child of a `<span>` are safe: React moves
 * the span, which is still in place, and a new wording replaces whatever the
 * translator wrote.
 *
 * Use it in a shared component that draws a caller's `children` beside
 * something that comes and goes, as `Button` does with its spinner. In a
 * screen, write the `<span>` yourself: `<span>{`${percent}%`}</span>`.
 */
import * as React from "react";

const isText = (n: React.ReactNode): n is string | number =>
  typeof n === "string" || typeof n === "number";

/**
 * `children`, with every run of words in one `<span>`.
 *
 * Neighbouring pieces of text ("Send " and 3) become one run, because that is
 * how the browser lays them out: a span each would put the flex gap of a button
 * inside its own label. A run of spaces alone stays as it is: it draws nothing
 * in a flex row, a span around it would draw a gap, and a translator leaves it.
 */
export function textRuns(children: React.ReactNode): React.ReactNode {
  const out: React.ReactNode[] = [];
  let run = "";
  const flush = () => {
    if (!run) return;
    out.push(run.trim() ? <span key={`text-${out.length}`}>{run}</span> : run);
    run = "";
  };
  for (const child of React.Children.toArray(children)) {
    if (isText(child)) {
      run += child;
      continue;
    }
    flush();
    out.push(
      React.isValidElement<{ children?: React.ReactNode }>(child) && child.type === React.Fragment
        ? <React.Fragment key={child.key}>{textRuns(child.props.children)}</React.Fragment>
        : child,
    );
  }
  flush();
  return out;
}
