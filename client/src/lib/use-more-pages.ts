/**
 * A long list to choose from, fifty at a time.
 *
 * ── WHAT IT ENDS (owner, 30/12/2026) ────────────────────────────────────────
 *
 * A form asked for "the clients" and got the first 50, which is all the API
 * sends unasked. The 51st could not be chosen, and nothing said there were
 * others. A list now shows the first 50, finds any other as you type, and
 * brings 50 more each time Load More is pressed.
 *
 * ── HOW IT KNOWS THERE ARE OTHERS ───────────────────────────────────────────
 *
 * Each page is asked with one row more than it shows (`pageUrl`). That row is
 * never drawn: it says there is a next page, so the button stands only where
 * pressing it brings something. A list that answers with more than it was asked
 * for gave everything it has, and is shown whole.
 *
 * ── WHOSE JOB THE FIRST PAGE IS ─────────────────────────────────────────────
 *
 * The caller's. A field that waits for typing to settle, a list kept between
 * two openings: each reads its first page in its own way and hands it over with
 * the address it came from. This reads the pages after it. Another word is
 * another address, so its pages start over; so they do when the first page is
 * read again and holds other records, or one would be lost between the two.
 *
 * Draw the button with `<LoadMore>`; move through the rows with `useActiveRow`.
 *
 * @example
 * const url = pageUrl("/clients", { q: word });
 * const { rows: first } = useList<Client>(url);
 * const pages = useMorePages(url, first, { keyOf: (c) => c.client_id });
 * // pages.rows, then <LoadMore pages={pages} /> under them
 */
import * as React from "react";
import { tenant } from "@/lib/api-client";
import { errMsg } from "@/lib/use-resource";

/** What a list shows before Load More, and what each press brings. */
export const PICKER_PAGE = 50;

/** The first page of a list, asked for one word or none. */
export function pageUrl(path: string, { q = "", param = "q" }: { q?: string; param?: string } = {}) {
  // No word, no `q` at all: a list that takes a word of at least one letter refuses `?q=`.
  const word = q ? `${param}=${encodeURIComponent(q)}&` : "";
  return `${path}${path.includes("?") ? "&" : "?"}${word}limit=${PICKER_PAGE + 1}`;
}

export type MorePages<T> = {
  /** Every row read so far that the list offers. */
  rows: T[];
  /** There are others to bring. */
  more: boolean;
  /** The next ones are on their way. */
  loading: boolean;
  /** Why the next ones did not come. Asking again is `loadMore`. */
  error: string | null;
  loadMore: () => void;
};

/** How many a list holds, for a badge: "50+" while there are others, which "50" alone denied. */
export const countOf = (pages: Pick<MorePages<unknown>, "rows" | "more">) =>
  pages.more ? `${pages.rows.length}+` : pages.rows.length;

/** `top` is the records of the first page these pages follow. */
type Read<T> = { url: string | null; top: string; pages: T[][]; loading: boolean; error: string | null };
const NOTHING_READ = { url: null, top: "", pages: [], loading: false, error: null };

export function useMorePages<T>(
  /** The address the first page came from (`pageUrl`), or null while the list is shut. */
  url: string | null,
  first: T[] | null | undefined,
  {
    keyOf,
    keep,
  }: {
    keyOf: (row: T) => string;
    /** The rows this list offers, where the server cannot say it: not the ones already chosen. */
    keep?: (row: T) => boolean;
  },
): MorePages<T> {
  const [read, setRead] = React.useState<Read<T>>(NOTHING_READ);
  const top = first ? first.map(keyOf).join("\n") : "";
  // Only ever the pages of the list on screen: an answer to an earlier word is kept for that word.
  const mine: Read<T> = url !== null && read.url === url && read.top === top ? read : NOTHING_READ;

  // A list that is shut starts from its first page when it opens again.
  React.useEffect(() => {
    if (url === null) setRead(NOTHING_READ);
  }, [url]);

  const pages = first ? [first, ...mine.pages] : [];
  const whole = !!first && first.length > PICKER_PAGE + 1;
  const all: T[] = [];
  const seen = new Set<string>();
  let brought = 0;
  for (const page of pages) {
    brought = 0;
    for (const row of whole ? page : page.slice(0, PICKER_PAGE)) {
      const key = keyOf(row);
      // A record added while the list is open pushes the last of a page onto the next.
      if (seen.has(key)) continue;
      seen.add(key);
      all.push(row);
      brought += 1;
    }
  }
  const last = pages[pages.length - 1];
  // A page that brought nothing new is the end, whatever it says: never a button that does nothing twice.
  const more = url !== null && !!last && !whole && last.length > PICKER_PAGE && brought > 0;
  const rows = keep ? all.filter(keep) : all;

  function loadMore() {
    if (url === null || !more || mine.loading) return;
    const page = mine.pages.length + 1;
    const asked = (now: Read<T>) => now.url === url && now.top === top && now.loading && now.pages.length === page - 1;
    setRead({ url, top, pages: mine.pages, loading: true, error: null });
    tenant<T[]>(`${url}&offset=${page * PICKER_PAGE}`)
      .then((got) =>
        setRead((now) =>
          asked(now) ? { ...now, pages: [...now.pages, Array.isArray(got) ? got : []], loading: false } : now,
        ),
      )
      .catch((e: unknown) => setRead((now) => (asked(now) ? { ...now, loading: false, error: errMsg(e) } : now)));
  }

  // None of the rows read so far is one it offers, and there are others: they are read
  // without a press, or the list would say it has nothing.
  const looksEmpty = more && rows.length === 0 && !mine.error;
  React.useEffect(() => {
    if (looksEmpty) loadMore();
  });

  return { rows, more, loading: mine.loading || looksEmpty, error: mine.error, loadMore };
}

/**
 * The row under the cursor in a list you type above. The arrows move it; past
 * the last row they bring the next fifty and go on into them, so the keyboard
 * reaches what the Load More button does.
 *
 * Spread `rowProps(i)` on each row: the one the keyboard moved to is kept in
 * view, and the pointer takes the cursor only when it moves. A list scrolling
 * under a pointer at rest is not the reader choosing the row that lands there.
 */
export function useActiveRow(count: number, pages: Pick<MorePages<unknown>, "more" | "loading" | "loadMore">) {
  const [active, setActive] = React.useState(0);
  const byKey = React.useRef(false);
  // One past the end while the next rows are on their way; if none came, the last one again.
  const at = active < count || pages.loading ? active : Math.max(count - 1, 0);

  const inView = React.useCallback((row: HTMLElement | null) => {
    if (row && byKey.current) row.scrollIntoView({ block: "nearest" });
  }, []);

  function goTo(row: number, key: boolean) {
    byKey.current = key;
    setActive(row);
  }

  /** The next fifty, and the cursor on the first of them. */
  function goOn(key: boolean) {
    if (pages.loading) return;
    pages.loadMore();
    goTo(count, key);
  }

  return {
    active: at,
    /** Back to the top, for another word. */
    reset: () => goTo(0, false),
    /** By a key (Home, End): the row is brought into view. */
    goTo: (row: number) => goTo(row, true),
    /** By an arrow key. */
    move: (step: 1 | -1) => {
      if (!count) return;
      if (step === 1 && at >= count - 1 && pages.more) goOn(true);
      else goTo((at + step + count) % count, true);
    },
    /** For the button: `<LoadMore onPress>`. */
    loadMore: () => goOn(false),
    rowProps: (row: number) => ({
      ref: row === at ? inView : undefined,
      onPointerMove: (e: React.PointerEvent) => {
        if (e.pointerType === "mouse" && row !== at) goTo(row, false);
      },
    }),
  };
}
