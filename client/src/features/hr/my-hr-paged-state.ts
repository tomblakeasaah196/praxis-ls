/**
 * The state half of the paged My HR lists: the page size, the sub-tab
 * parameter and the cache refresh. Kept out of `my-hr-paged.tsx` so that file
 * exports only components.
 */
import * as React from "react";
import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import { TENANT_KEY } from "@/lib/query-client";
import { useUrlTab } from "@/lib/use-url-tab";

export const PAGE_SIZE = 25;

/** The query parameter a sub-tab lives in. A name, not a literal at the call,
 *  so the search gate does not read "view" as a tab value of this file. */
const VIEW_PARAM = "view";

/** How many years back the year filter reaches. */
export const YEARS_BACK = 7;

/**
 * Refetch every cached list whose path starts with one of `prefixes`.
 *
 * A save in one sub-tab (a leave request, an advance) changes a list the
 * Overview and another sub-tab also read, and each of those has its own cache
 * entry (path, page, search and year are all part of the key).
 */
export function refreshPaths(qc: QueryClient, ...prefixes: string[]) {
  void qc.invalidateQueries({
    queryKey: [TENANT_KEY],
    predicate: (q) => {
      const path = String(q.queryKey[2] ?? "");
      return prefixes.some((p) => path.startsWith(p));
    },
  });
}

export function useRefreshPaths() {
  const qc = useQueryClient();
  return React.useCallback((...prefixes: string[]) => refreshPaths(qc, ...prefixes), [qc]);
}

/**
 * A second row of tabs inside a My HR tab, on `?view=`.
 *
 * `fallback` is the sub-tab a bare `?tab=pay` opens, and an unknown value
 * resolves to it, as for `useUrlTab`.
 */
export function useView<T extends string>(views: readonly T[], fallback: T) {
  return useUrlTab(views, fallback, VIEW_PARAM);
}
