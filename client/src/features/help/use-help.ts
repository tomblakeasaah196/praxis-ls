/**
 * The Help Center's reads, one hook each: the contents, a chapter, the panel's
 * For This Screen, and the words search (debounced, the last word a prefix
 * while it is typed, the previous answer cancelled when the words move on).
 *
 * THE GUIDE IS KEPT FOR THE VISIT. It changes with a release, and a release
 * reloads the app, so what was read is shown again at once and checked behind
 * the page. It used to be asked for afresh every time Help opened, and the
 * page was a spinner until the answer came. WHAT IS TYPED IS NOT KEPT (§8.5):
 * the search and Ask hold their words in the component and nowhere else, never
 * in the cache, whose keys are named in fault reports.
 */
import * as React from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { errMsg } from "@/lib/use-resource";
import { tenantKey } from "@/lib/query-client";
import { useDebounced } from "@/lib/use-debounced";
import i18n from "@/lib/i18n";
import {
  askHelp,
  getChapter,
  getContents,
  getForScreen,
  searchHelp,
  searchableHelp,
  type HelpAnswer,
  type HelpChapter,
  type HelpContents,
  type HelpForScreen,
  type HelpSearchResults,
} from "./help-api";

type Load<T> = { data: T | null; loading: boolean; error: string | null; reload: () => void };

/** Fresh for five minutes, then checked behind what is on the page; kept for an hour after it was last shown. */
const GUIDE = { staleTime: 5 * 60_000, gcTime: 60 * 60_000 } as const;

/**
 * One answer of the guide, by its address. Null asks for nothing. `hold` keeps
 * the answer on the page while the next one comes (the panel, as the reader
 * moves between screens); a chapter is never held, or one article's words would
 * sit under another's title.
 */
function useGuide<T>(address: string | null, read: (signal: AbortSignal) => Promise<T>, hold = false): Load<T> {
  const q = useQuery<T>({
    queryKey: tenantKey(address ?? "/help"),
    queryFn: ({ signal }) => read(signal),
    enabled: address !== null,
    placeholderData: hold ? keepPreviousData : undefined,
    ...GUIDE,
  });
  const { refetch } = q;
  const reload = React.useCallback(() => void refetch(), [refetch]);
  return {
    data: q.data ?? null,
    loading: q.isFetching,
    // A check that failed behind an article being read is not the reader's
    // problem: only a read with nothing to show is an error on the page.
    error: q.data === undefined && q.error ? errMsg(q.error) : null,
    reload,
  };
}

/** A read that is not kept: it goes with the component that asked. */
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

/**
 * The reader's own language: the guide is served in it where a chapter has its
 * French (doc/HELP_CENTER.md §5.4), and a moment's line where nothing was searched.
 */
const readerLang = (): "en" | "fr" => (i18n.language?.startsWith("fr") ? "fr" : "en");

export function useHelpContents(): Load<HelpContents> {
  const lang = readerLang();
  return useGuide(`/help?lang=${lang}`, (signal) => getContents(lang, signal), true);
}

export function useHelpChapter(slug: string | null): Load<HelpChapter> {
  const lang = readerLang();
  return useGuide(slug ? `/help/chapters/${slug}?lang=${lang}` : null, (signal) => getChapter(slug as string, lang, signal));
}

export function useForScreen(route: string | null): Load<HelpForScreen> {
  const lang = readerLang();
  return useGuide(route ? `/help/for-screen?lang=${lang}&route=${route}` : null, (signal) => getForScreen(route as string, lang, signal), true);
}

/** The words search, as the box is typed into. */
export function useHelpSearch(q: string, opts: { limit?: number } = {}) {
  const typed = useDebounced(q, 200);
  const ok = searchableHelp(typed.trim());
  const lang = readerLang();
  return useLoad<HelpSearchResults>(ok ? `search:${lang}:${opts.limit || 10}:${typed}` : null, (signal) =>
    searchHelp(typed, { prefix: true, limit: opts.limit, lang, signal }),
  );
}

/**
 * Ask: the cited answer for the words in the box, on demand. Asking again with
 * other words cancels the one before; new words in the box clear the card, so
 * an answer is never shown under a question it was not given for.
 */
export function useHelpAnswer(q: string) {
  const [state, setState] = React.useState<{ asked: string | null; data: HelpAnswer | null; loading: boolean; failed: boolean }>({
    asked: null,
    data: null,
    loading: false,
    failed: false,
  });
  const ctl = React.useRef<AbortController | null>(null);
  const words = q.trim();
  React.useEffect(() => {
    if (state.asked !== null && state.asked !== words) {
      ctl.current?.abort();
      setState({ asked: null, data: null, loading: false, failed: false });
    }
  }, [words, state.asked]);
  React.useEffect(() => () => ctl.current?.abort(), []);
  const ask = React.useCallback(() => {
    if (!words) return;
    ctl.current?.abort();
    const c = new AbortController();
    ctl.current = c;
    setState({ asked: words, data: null, loading: true, failed: false });
    askHelp(words, readerLang(), c.signal)
      .then((data) => {
        if (!c.signal.aborted) setState({ asked: words, data, loading: false, failed: false });
      })
      .catch(() => {
        // Not silent: a failed Ask shows its own line, and the results stand alone (§8.4).
        if (!c.signal.aborted) setState({ asked: words, data: { answer: null }, loading: false, failed: true });
      });
  }, [words]);
  return { ...state, ask };
}
