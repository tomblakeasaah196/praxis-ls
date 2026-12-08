import * as React from "react";
import * as api from "@/lib/smartcomm-api";
import { errMsg, useResource } from "@/lib/use-resource";

/**
 * The conversation list, one page at a time.
 *
 * ── WHY (8 Dec 2026) ─────────────────────────────────────────────────────────
 *
 * The list read the first 50 conversations and stopped, and the search box
 * filtered those 50. Anyone in more than 50 conversations could neither see nor
 * find the rest. It loads the next page as the reader nears the bottom, and a
 * search asks the server, so it finds a conversation nobody has scrolled to.
 *
 * ── THE FIRST PAGE IS STILL ONE READ ─────────────────────────────────────────
 *
 * The first page is what it was: a cached read, reloaded on every message and
 * on the 15-second poll. Pages after it are fetched once, on demand, and held.
 * They are not re-read on each reload, which would multiply the busiest read
 * on the screen by however far the reader scrolled.
 *
 * The list's order is live, so the two halves are reconciled on every render
 * (`joinPages`), not when a page arrives. The server pages by POSITION
 * (`list_cursor`), so a conversation that moves to the top does not shift the
 * next page under the reader.
 */

/** Conversations in a page of this many. Asked for explicitly, so a full page
 *  (there may be more) can be told from the last one. */
export const CHANNEL_PAGE = 50;

type Cursor = { pinned: number; at: string; id: string };

function parse(cursor?: string | null): Cursor | null {
  const m = /^([01])\|([^|]+)\|(.+)$/.exec(cursor || "");
  return m ? { pinned: Number(m[1]), at: m[2], id: m[3] } : null;
}

/**
 * Whether `a` comes before `b` in the server's order: pinned first, newest
 * activity first, then by id. The times are the server's own fixed-width
 * UTC strings, so they compare as text.
 */
export function sortsBefore(a?: string | null, b?: string | null): boolean {
  const x = parse(a);
  const y = parse(b);
  if (!x || !y) return false;
  if (x.pinned !== y.pinned) return x.pinned > y.pinned;
  if (x.at !== y.at) return x.at > y.at;
  return x.id < y.id;
}

/**
 * The first page, freshly read, and the pages after it that were read before.
 *
 * - The first page wins: its copy of a conversation is the fresh one.
 * - A first page shorter than a page is the whole list: anything else held has
 *   been archived or left, and goes.
 * - A held conversation that should sort INSIDE the new first page but is not
 *   on it has gone too. One that sorts after it stays: other conversations got
 *   newer and pushed it down, and it is still where the reader saw it.
 */
export function joinPages(first: api.Channel[], later: api.Channel[], pageSize = CHANNEL_PAGE): api.Channel[] {
  if (first.length < pageSize || !later.length) return first;
  const onFirst = new Set(first.map((c) => c.group_id));
  const tail = first[first.length - 1]?.list_cursor || null;
  const seen = new Set<string>();
  const rest = later.filter((c) => {
    if (onFirst.has(c.group_id) || seen.has(c.group_id)) return false;
    seen.add(c.group_id);
    return !sortsBefore(c.list_cursor, tail);
  });
  return [...first, ...rest];
}

/**
 * One list of conversations: the reader's own (`term` empty) or a search.
 * `enabled: false` reads nothing and holds nothing.
 */
export function useChannelPages(term: string, enabled = true) {
  const pageSize = CHANNEL_PAGE;
  const first = useResource(
    () => (enabled ? api.listChannels({ limit: pageSize, ...(term ? { q: term } : {}) }) : Promise.resolve([] as api.Channel[])),
    [term, enabled],
  );
  /* The pages after the first, for THIS term. Keyed on it, so a new search
     never shows the previous one's later pages for a frame. */
  const [later, setLater] = React.useState<{ key: string; rows: api.Channel[]; full: boolean }>({ key: "", rows: [], full: true });
  const key = `${enabled ? 1 : 0}:${term}`;
  const held = later.key === key ? later : null;
  const [loadingMore, setLoadingMore] = React.useState(false);
  const [moreFailed, setMoreFailed] = React.useState<string | null>(null);
  const busy = React.useRef(false);

  const firstRows = React.useMemo(() => (Array.isArray(first.data) ? first.data : []), [first.data]);
  const rows = React.useMemo(() => joinPages(firstRows, held?.rows || [], pageSize), [firstRows, held, pageSize]);
  const firstFull = firstRows.length >= pageSize;
  const hasMore = enabled && firstFull && (held && held.rows.length ? held.full : true);
  const tail = (held && held.rows.length ? held.rows : firstRows).at(-1)?.list_cursor || null;

  const keyRef = React.useRef(key);
  keyRef.current = key;
  const loadMore = React.useCallback(async () => {
    if (busy.current || !hasMore || !tail) return;
    busy.current = true;
    const asked = key;
    setLoadingMore(true);
    setMoreFailed(null);
    try {
      const page = await api.listChannels({ limit: pageSize, ...(term ? { q: term } : {}), after: tail });
      if (keyRef.current !== asked) return;
      const rowsNow = Array.isArray(page) ? page : [];
      setLater((prev) => ({
        key: asked,
        rows: [...(prev.key === asked ? prev.rows : []), ...rowsNow],
        full: rowsNow.length >= pageSize,
      }));
    } catch (e) {
      if (keyRef.current === asked) setMoreFailed(errMsg(e));
    } finally {
      busy.current = false;
      setLoadingMore(false);
    }
  }, [hasMore, tail, key, term, pageSize]);

  return {
    rows,
    loading: enabled && first.loading && !firstRows.length,
    error: first.error as string | null | undefined,
    reload: first.reload,
    hasMore,
    loadMore,
    loadingMore,
    moreFailed,
  };
}

/** Load the next page when the reader is this close to the bottom of the list. */
export const LOAD_MORE_PX = 240;
