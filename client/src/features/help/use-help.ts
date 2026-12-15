/**
 * The Help Center's reads, one hook each: the contents, a chapter, the panel's
 * For This Screen, and the words search (debounced, the last word a prefix
 * while it is typed, the previous answer cancelled when the words move on).
 */
import * as React from "react";
import { errMsg } from "@/lib/use-resource";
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
  return useLoad(`contents:${lang}`, (signal) => getContents(lang, signal));
}

export function useHelpChapter(slug: string | null): Load<HelpChapter> {
  const lang = readerLang();
  return useLoad(slug ? `chapter:${lang}:${slug}` : null, (signal) => getChapter(slug as string, lang, signal));
}

export function useForScreen(route: string | null): Load<HelpForScreen> {
  const lang = readerLang();
  return useLoad(route ? `screen:${lang}:${route}` : null, (signal) => getForScreen(route as string, lang, signal));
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
