/**
 * The Help Center's reads, one hook each: the contents, a chapter, the panel's
 * For This Screen, and the words search (debounced, the last word a prefix
 * while it is typed, the previous answer cancelled when the words move on).
 */
import * as React from "react";
import { errMsg } from "@/lib/use-resource";
import { useDebounced } from "@/lib/use-debounced";
import {
  getChapter,
  getContents,
  getForScreen,
  searchHelp,
  searchableHelp,
  type HelpChapter,
  type HelpContents,
  type HelpForScreen,
  type HelpSearchResults,
} from "./help-api";

type Load<T> = { data: T | null; loading: boolean; error: string | null; reload: () => void };

function useLoad<T>(key: string | null, fetcher: (signal: AbortSignal) => Promise<T>): Load<T> {
  const [state, setState] = React.useState<{ data: T | null; loading: boolean; error: string | null }>({
    data: null,
    loading: Boolean(key),
    error: null,
  });
  const [tick, setTick] = React.useState(0);
  const fetcherRef = React.useRef(fetcher);
  fetcherRef.current = fetcher;
  React.useEffect(() => {
    if (!key) {
      setState({ data: null, loading: false, error: null });
      return undefined;
    }
    const ctl = new AbortController();
    setState((s) => ({ data: s.data, loading: true, error: null }));
    fetcherRef
      .current(ctl.signal)
      .then((data) => {
        if (!ctl.signal.aborted) setState({ data, loading: false, error: null });
      })
      .catch((e: unknown) => {
        // Not silent: the screen shows the failure and offers Retry.
        if (!ctl.signal.aborted) setState({ data: null, loading: false, error: errMsg(e) });
      });
    return () => ctl.abort();
  }, [key, tick]);
  const reload = React.useCallback(() => setTick((t) => t + 1), []);
  return { ...state, reload };
}

export function useHelpContents(): Load<HelpContents> {
  return useLoad("contents", (signal) => getContents(signal));
}

export function useHelpChapter(slug: string | null): Load<HelpChapter> {
  return useLoad(slug ? `chapter:${slug}` : null, (signal) => getChapter(slug as string, signal));
}

export function useForScreen(route: string | null): Load<HelpForScreen> {
  return useLoad(route ? `screen:${route}` : null, (signal) => getForScreen(route as string, signal));
}

/** The words search, as the box is typed into. */
export function useHelpSearch(q: string, opts: { limit?: number } = {}) {
  const typed = useDebounced(q, 200);
  const ok = searchableHelp(typed.trim());
  return useLoad<HelpSearchResults>(ok ? `search:${opts.limit || 10}:${typed}` : null, (signal) =>
    searchHelp(typed, { prefix: true, limit: opts.limit, signal }),
  );
}
