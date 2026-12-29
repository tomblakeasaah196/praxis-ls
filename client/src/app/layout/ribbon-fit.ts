/**
 * Row B shows the destinations that FIT, and the "…" menu holds all of them.
 *
 * It used to reveal by COUNT per viewport tier (six items, then the seventh and
 * eighth at `lg`, the ninth at `xl`, the tenth at `2xl`), which assumed every
 * label was about as long as Finance's. Settings & Admin is not: eight labels
 * of 101 characters and a 25-character "Settings & Admin Overview" beside them.
 * At 1278px all eight showed and "Module Catalogue" drew on top of the
 * Overview link (lead check of #841, 10/12/2026). Measured in a browser, the
 * same count rule also ran Master Data, Finance and My Workspace into their
 * Overview link at 1024px, and never showed Finance's eleventh section at all.
 *
 * So the row measures. A ghost copy of the labels, invisible and out of the
 * layout, gives each one's width in the current font and density (bold, the
 * active weight, so the row never overruns when the current tab is far right);
 * the cluster's own width says how much room there is beside the area switcher
 * and the commands; the row shows as many as fit and hides the rest. Both are
 * watched with a ResizeObserver, so a window resize, a density change or a font
 * arriving late re-fits the row. The work is a few widths summed per resize.
 *
 * THE MENU IS THERE EXACTLY WHEN SOMETHING IS HIDDEN, and holds every item, so
 * no destination is reachable only at one width. The page you are on is never
 * one of the hidden ones (SUP-2, 27/12/2026: on a tablet, Notifications was open
 * and nothing in the row was lit): it takes the place of the last ones that fit.
 * e2e/layout.spec.ts holds two of these in a real browser: the equivalence, and
 * that no tab crosses the Overview link at 1024, 1280 and 1440.
 */
export const ROOT_GAP = 4; // gap-1 between the switcher, the nav and the menu
const NAV_GAP = 2; // gap-0.5 between two destinations

/** The room `widths` take side by side. */
const rowWidth = (widths: number[]) => widths.reduce((a, w) => a + w, 0) + NAV_GAP * Math.max(0, widths.length - 1);

/** How many of `count` items fit, given their widths, the room, and the menu's width. */
export function fitCount(widths: number[], room: number, menu: number): number {
  const count = widths.length;
  if (!count || room <= 0) return count;
  const sum = (n: number) => rowWidth(widths.slice(0, n));
  if (sum(count) <= room) return count;
  let n = count - 1;
  while (n > 0 && sum(n) + ROOT_GAP + menu > room) n -= 1;
  return n;
}

/**
 * Whether the link to the area's own page ("Master Data Overview") gives its room
 * up: only when every destination then shows. Master Data has ten, and at 1280
 * they are 130px too long beside it (29/12/2026). The area switcher on the left
 * opens the same page, so nothing is lost by it.
 */
export const givesWay = (widths: number[], room: number, link: number): boolean =>
  rowWidth(widths) > room && rowWidth(widths) <= room + link;

/** The first `n` of them. */
export const upTo = (n: number) => Array.from({ length: n }, (_, i) => i);

/** Which items the row shows: the first that fit, and always the one you are on
 *  (`active`, -1 when it is none of them) unless its name alone is too long. */
export function fitRow(widths: number[], room: number, menu: number, active: number): number[] {
  const first = fitCount(widths, room, menu);
  if (active < first) return upTo(first);
  for (let lead = first; lead >= 0; lead -= 1) {
    if (rowWidth([...widths.slice(0, lead), widths[active]]) + ROOT_GAP + menu <= room) return [...upTo(lead), active];
  }
  return upTo(first);
}
