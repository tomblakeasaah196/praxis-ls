/**
 * The first-paint half of the public reporter. Everything else is in
 * lib/error-reporting.ts, a chunk of its own fetched as the page boots.
 *
 * WHY TWO HALVES. A stranger's first paint has a budget (scripts/check-bundle.mjs)
 * and the site sat 0.1 kB under it. The whole reporter in the entry overran it by
 * 1.4 kB, and a stranger should not wait for code that only runs when something
 * breaks. So the entry keeps one-line hand-offs and nothing else: keep it that
 * way, every byte here is paid on every first visit.
 *
 * The reporter is fetched at boot (main.tsx), not on the first failure: after a
 * deploy the old chunk names are gone, and a reporter first requested then would
 * be gone with them. Loaded at boot, it is already in memory when it is needed,
 * which is what lets the stale-chunk recovery live there too.
 */
type Core = typeof import("./error-reporting");
let core: Promise<Core> | undefined;

/** The reporter, fetched once; every report waits on the same promise. */
export const loadReporter = (): Promise<Core> => (core ??= import("./error-reporting"));

/** Run `f` with the reporter once it is here. Never throws, never rejects. */
export const withReporter = (f: (m: Core) => void): void =>
  void loadReporter().then(f, () => undefined /* @silent:teardown — the reporter's chunk would not load; nothing to report with */);

/** Report a caught failure if it is ours (the rule lives in the reporter). */
export const reportLater = (e: unknown, where: string): void =>
  withReporter((m) => m.reportFailure(e, { where }));

/**
 * What takes the place of code that will not load, even after a reload:
 * 1, a whole page: nothing can, so the crash screen;
 * 2, an extra the page is complete without (a picture, a menu panel): nothing;
 * left out, a part a visitor would miss (a form, a section): a line saying so,
 * with a Reload button. Numbers, because the entry pays for every letter.
 */
export type Missing = 1 | 2;

/**
 * Wrap a lazy loader: code that does not arrive reloads the page once, and
 * after that the page is shown without it (the reporter's `recoverChunk`).
 */
export const withChunkReload =
  <T,>(load: () => Promise<T>, missing?: Missing) =>
  (): Promise<T> =>
    load().catch((err) => loadReporter().then((m) => m.recoverChunk<T>(err, missing)));
