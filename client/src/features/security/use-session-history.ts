/**
 * The data half of the sign-in history: pages, search and the state filter.
 * The table and toolbar that draw it are in session-history.tsx.
 */
import * as React from "react";
import { useInfiniteQuery, useQueryClient } from "@tanstack/react-query";
import { tenantPaged } from "@/lib/api-client";
import { errMsg } from "@/lib/use-resource";
import { tenantKey } from "@/lib/query-client";
import { type Session } from "./shared";

export type SessionState = "all" | "active" | "ended" | "revoked";

export const SESSION_PAGE_SIZE = 25;

export function useSessionHistory(path: string | null) {
  const qc = useQueryClient();
  const [q, setQ] = React.useState("");
  const [state, setState] = React.useState<SessionState>("all");
  const term = q.trim();

  const query = useInfiniteQuery({
    // The path is the prefix, so `reload` (invalidate by path) refreshes every
    // search and filter combination, and a changed search is a new entry
    // rather than a trampled one.
    queryKey: [...tenantKey(path ?? ""), "history", term, state] as const,
    enabled: !!path,
    initialPageParam: 0,
    queryFn: ({ pageParam }) => {
      const params = new URLSearchParams({
        limit: String(SESSION_PAGE_SIZE),
        offset: String(pageParam),
      });
      if (term) params.set("q", term);
      if (state !== "all") params.set("state", state);
      return tenantPaged<Session[]>(`${path}?${params.toString()}`);
    },
    getNextPageParam: (last, all) => {
      const loaded = all.reduce((n, p) => n + (Array.isArray(p.data) ? p.data.length : 0), 0);
      return last.total !== null && loaded < last.total ? loaded : undefined;
    },
    // Keep the rows on screen while a search is answered, so typing does not
    // blank the table to a skeleton on every pause.
    placeholderData: (prev) => prev,
  });

  const rows = query.data
    ? query.data.pages.flatMap((p) => (Array.isArray(p.data) ? p.data : []))
    : null;
  const total = query.data?.pages[query.data.pages.length - 1]?.total ?? 0;
  const error = query.error ? errMsg(query.error) : null;

  const reload = React.useCallback(() => {
    if (path) void qc.invalidateQueries({ queryKey: tenantKey(path) });
  }, [qc, path]);

  return {
    rows,
    total,
    error,
    loading: query.data === undefined && !error,
    hasMore: !!query.hasNextPage,
    loadingMore: query.isFetchingNextPage,
    loadMore: () => void query.fetchNextPage(),
    reload,
    q,
    setQ,
    state,
    setState,
    /** A search or a state filter is on, so an empty list means "no match". */
    filtered: term !== "" || state !== "all",
  };
}

export type SessionHistoryState = ReturnType<typeof useSessionHistory>;
