/** The nearest ancestor that scrolls vertically: `<main>`, a dialog's body, the
 *  phone sheet, or the open record's half of a locked `<SplitPane>`. Null where
 *  nothing does, which is also what jsdom answers. */
export function scrollParent(el: HTMLElement): HTMLElement | null {
  for (let p = el.parentElement; p; p = p.parentElement) {
    if (/(auto|scroll)/.test(getComputedStyle(p).overflowY)) return p;
  }
  return null;
}

/** Bring `el` to the top of the box that really scrolls around it, and move
 *  nothing else. `scrollIntoView` also moves every clipped ancestor: opening a
 *  reply slid the whole mail area up, list included, and nothing could slide it
 *  back (24 Dec 2026). A box that could scroll but has nothing to scroll is
 *  passed over, so on a phone, where the page itself scrolls, the page moves. */
export function scrollWithinParent(
  el: HTMLElement,
  { gap = 0, behavior = "auto" }: { gap?: number; behavior?: ScrollBehavior } = {},
): void {
  let box = scrollParent(el);
  while (box && box.scrollHeight <= box.clientHeight) box = scrollParent(box);
  if (!box) return;
  const top = box.scrollTop + el.getBoundingClientRect().top - box.getBoundingClientRect().top - gap;
  box.scrollTo({ top: Math.max(0, top), behavior });
}
