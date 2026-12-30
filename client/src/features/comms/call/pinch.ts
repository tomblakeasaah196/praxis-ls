/** Where an enlarged picture stands in its frame (pinch-frame.tsx). */
export const MOST = 5;

/** `k` times as large, moved by `x`, `y` from the frame's own corner. */
export type Look = { k: number; x: number; y: number };
export type Point = { x: number; y: number };
export const WHOLE: Look = { k: 1, x: 0, y: 0 };

/** Never smaller than the frame, and never pulled off its edge. */
export function within(look: Look, box: { width: number; height: number }): Look {
  const k = Math.min(MOST, Math.max(1, look.k));
  const hold = (at: number, size: number) => Math.min(0, Math.max((1 - k) * size, at));
  return { k, x: hold(look.x, box.width), y: hold(look.y, box.height) };
}
/** As large as `k`, with the place under `at` where it was. */
export function around(look: Look, at: Point, k: number): Look {
  const by = Math.min(MOST, Math.max(1, k)) / look.k;
  return { k: look.k * by, x: at.x - (at.x - look.x) * by, y: at.y - (at.y - look.y) * by };
}
