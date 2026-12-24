/** The nearest ancestor that scrolls vertically: `<main>`, a dialog's body, the
 *  phone sheet, or the open record's half of a locked `<SplitPane>`. Null where
 *  nothing does, which is also what jsdom answers. */
export function scrollParent(el: HTMLElement): HTMLElement | null {
  for (let p = el.parentElement; p; p = p.parentElement) {
    if (/(auto|scroll)/.test(getComputedStyle(p).overflowY)) return p;
  }
  return null;
}
