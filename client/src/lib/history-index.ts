/**
 * Where this window stands in its own history.
 *
 * React Router stamps `{ idx, key }` into `window.history.state` for every entry
 * it makes, and the browser keeps that state with the entry, across a reload
 * too. `idx` is the only number that counts real steps: the distance between
 * two of them is what `navigate(delta)` takes.
 */
type RouterState = { idx?: unknown; key?: unknown } | null;

const routerState = () => window.history.state as RouterState;

/** The step the window stands on now. Null under a router that keeps its
 *  history in memory, which is a test or a drawer, never the app. */
export function historyIndex(): number | null {
  const idx = routerState()?.idx;
  return typeof idx === "number" ? idx : null;
}

/** The `location.key` of the step the window stands on now. The first entry of
 *  a document has none, and the router calls that "default". */
export function historyKey(): string {
  const key = routerState()?.key;
  return typeof key === "string" ? key : "default";
}
