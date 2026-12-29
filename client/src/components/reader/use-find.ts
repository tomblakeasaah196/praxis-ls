/**
 * Looking for words in the text being read: how many there are, and which one
 * the reader is at. `search` asks the server (the Learning texts, whose words
 * it holds); without it the PDF is here whole and its pages are read one after
 * the other, the count growing as they are.
 */
import * as React from "react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { findWords } from "@shared";
import { tr } from "@/lib/i18n";
import { errMsg } from "@/lib/use-resource";
import { useDebounced } from "@/lib/use-debounced";
import type { FoundOn } from "@/lib/reading-api";
import type { Match } from "./desk";
import { wordsOn } from "./words";

export type Search = (q: string, signal: AbortSignal) => Promise<FoundOn[]>;
export type Find = {
  /** The words looked for, once typing has paused. */
  query: string;
  busy: boolean;
  failed: string | null;
  total: number;
  /** 1 for the first; 0 when nothing is found. */
  at: number;
  match: Match | null;
  step: (by: 1 | -1) => void;
};

/** Pages that are pictures have no words to find: said, never "Not Found". */
export const scanWords = () => tr("This text is a scan, so its words cannot be searched yet.");

/** Pages read between two looks at the count. */
const BATCH = 10;

/** The match at `i`, counted over all the pages. */
function nth(found: readonly FoundOn[], i: number): Match | null {
  let left = i;
  for (const { page, count } of found) {
    if (left < count) return { page, nth: left };
    left -= count;
  }
  return null;
}

/** The first match on this page or after it, or the first of all. */
function firstFrom(found: readonly FoundOn[], page: number): number {
  let before = 0;
  for (const f of found) {
    if (f.page >= page) return before;
    before += f.count;
  }
  return 0;
}

export function useFind(typed: string, { doc, search, page }: { doc: PDFDocumentProxy | null; search?: Search; page: React.RefObject<number> }): Find {
  const query = useDebounced(typed.trim(), 300);
  const [found, setFound] = React.useState<readonly FoundOn[]>([]);
  const [busy, setBusy] = React.useState(false);
  const [failed, setFailed] = React.useState<string | null>(null);
  const [index, setIndex] = React.useState<number | null>(null);
  const ask = React.useRef(search);
  ask.current = search;

  React.useEffect(() => {
    setFound([]);
    setIndex(null);
    setFailed(null);
    setBusy(Boolean(query && doc));
    if (!query || !doc) return;
    const stop = new AbortController();
    const from = page.current ?? 1;
    const tell = (all: readonly FoundOn[]) => {
      setFound(all);
      // Once chosen it stays the one looked at: more pages only add after it.
      setIndex((was) => was ?? (all.some((f) => f.page >= from) ? firstFrom(all, from) : null));
    };
    (async () => {
      let all: FoundOn[] = [];
      if (ask.current) all = await ask.current(query, stop.signal);
      else {
        let words = false;
        for (let n = 1; n <= doc.numPages && !stop.signal.aborted; n += 1) {
          const text = await wordsOn(doc, n);
          words = words || Boolean(text.trim());
          const count = findWords.occurrences(text, query).length;
          if (count) all = [...all, { page: n, count }];
          if (n % BATCH === 0 && !stop.signal.aborted) tell(all);
        }
        if (!words && !stop.signal.aborted) setFailed(scanWords());
      }
      if (stop.signal.aborted) return;
      tell(all);
      setIndex((was) => was ?? (all.length ? 0 : null));
      setBusy(false);
    })().catch((e) => {
      if (stop.signal.aborted) return;
      setFailed(errMsg(e));
      setBusy(false);
    });
    return () => stop.abort();
  }, [query, doc, page]);

  const total = found.reduce((sum, f) => sum + f.count, 0);
  const at = index === null ? 0 : index + 1;
  // The same page and place is the same match, whatever was found after it.
  const now = index === null ? null : nth(found, index);
  const onPage = now?.page ?? 0;
  const place = now?.nth ?? 0;
  const match = React.useMemo(() => (onPage ? { page: onPage, nth: place } : null), [onPage, place]);
  const step = React.useCallback((by: 1 | -1) => setIndex((i) => (total ? ((i ?? -1) + by + total) % total : null)), [total]);
  return { query, busy, failed, total, at, match, step };
}
