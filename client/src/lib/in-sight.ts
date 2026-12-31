/**
 * Bring a row into sight inside its own list, in the middle of it, and only when
 * it is not in sight already. `scrollTop`, not `scrollIntoView`, which would move
 * the page behind the list too.
 */
export function bringIntoSight(box: HTMLElement, row: HTMLElement): void {
  if (box.scrollHeight <= box.clientHeight) return;
  const b = box.getBoundingClientRect();
  const r = row.getBoundingClientRect();
  if (r.top < b.top || r.bottom > b.bottom) box.scrollTop += r.top - b.top - (b.height - r.height) / 2;
}

/** The nearest list around `row` that scrolls, no further out than `within`. */
export function scrollerOf(row: HTMLElement, within: HTMLElement): HTMLElement | null {
  for (let el = row.parentElement; el && el !== within; el = el.parentElement) {
    if (el.scrollHeight > el.clientHeight && /auto|scroll/.test(getComputedStyle(el).overflowY)) return el;
  }
  return null;
}
