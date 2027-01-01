/**
 * The page a list is on, kept in the address, for the lists that are not a
 * `useRegister`: one the server sends whole, or a board of cards. `useListFilters`
 * drops it when the search or a filter changes, so a narrowed list starts on its
 * first page, and Back finds the page that was left.
 */
import * as React from "react";
import { useSearchParams } from "react-router-dom";
import { PAGE_PARAM, REGISTER_PAGE } from "@/lib/use-register";

/** The page in the address, counted from 0, and how to turn it. */
export function usePageParam(): [number, (to: number) => void] {
  const [params, setParams] = useSearchParams();
  const page = Math.max(1, Math.trunc(Number(params.get(PAGE_PARAM))) || 1) - 1;
  const goTo = React.useCallback(
    (to: number) =>
      setParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          if (to) next.set(PAGE_PARAM, String(to + 1));
          else next.delete(PAGE_PARAM);
          return next;
        },
        { replace: true },
      ),
    [setParams],
  );
  return [page, goTo];
}

/**
 * A list the server sends whole, shown a page at a time: the logins of the
 * portals, the tickets sent to Praxis. One that can grow without limit is read
 * page by page from the server instead (`useRegister`).
 *
 * @example
 * <DataList {...usePageOf(shown)} columns={columns} … />
 */
export function usePageOf<T>(all: readonly T[] | null, pageSize = REGISTER_PAGE) {
  const [asked, onPageChange] = usePageParam();
  const total = all?.length ?? 0;
  // The last page went when its last row did: the one before it is shown.
  const page = Math.min(asked, Math.max(0, Math.ceil(total / pageSize) - 1));
  return {
    rows: all && all.slice(page * pageSize, (page + 1) * pageSize),
    pagination: { page, pageSize, total, onPageChange },
  };
}
