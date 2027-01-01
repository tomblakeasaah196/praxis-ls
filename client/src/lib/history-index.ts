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

/** One step of the history, to be able to go to it again. */
export type HistoryStep = {
  idx: number;
  /** The browser's own name for it, where it gives one (the Navigation API). */
  name?: string;
};

type NavigationApi = {
  currentEntry: { key: string } | null;
  traverseTo: (key: string) => { committed: Promise<unknown> };
};
const navigationApi = () => (window as { navigation?: NavigationApi }).navigation;

/** The step the window stands on now. Null where `historyIndex` is. */
export function historyStep(): HistoryStep | null {
  const idx = historyIndex();
  return idx === null ? null : { idx, name: navigationApi()?.currentEntry?.key };
}

export const isSameStep = (a: HistoryStep, b: HistoryStep) => (a.name && b.name ? a.name === b.name : a.idx === b.idx);

/**
 * Go to a step already taken, by name where the browser can. Counting is right
 * until a visit is long: Chrome keeps 50 steps and then forgets some from the
 * middle, and a count that is too high goes nowhere, or out of the app.
 */
export function goToStep(to: HistoryStep): void {
  const api = navigationApi();
  if (!api || !to.name) return window.history.go(to.idx - (historyIndex() ?? to.idx));
  void api.traverseTo(to.name).committed.catch(() => {
    /* @silent:teardown interrupted: the person went elsewhere meanwhile, which is their answer. */
  });
}
