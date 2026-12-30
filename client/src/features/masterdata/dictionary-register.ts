/**
 * The Financial Dictionary as a rail, paged from the server (services audit X-01).
 *
 * Financial Dictionary and Expense Rates both list the dictionary beside a
 * record. They used to read the first 50 lines by code and no more, and a new
 * company starts with 215: every Expense and Revenue line, and most
 * disbursements, could be reached only by typing, and a link to one of them
 * (`?focus=<id>` from the dictionary's Rates tile, the VAT review or ⌘K) opened
 * on "No item selected". Here the rail is one page of the whole dictionary with
 * its true total, the search runs on the server, and a focused line that is not
 * on the page is fetched on its own. The same shape as the parties' registers
 * (`party-register.ts`).
 */
import * as React from "react";
import { useSearchParams } from "react-router-dom";
import { tr } from "@/lib/i18n";
import { useListOrder } from "@/lib/list-order";
import { useListPaged, useResource } from "@/lib/use-resource";
import { useDebounced } from "@/lib/use-debounced";
import * as api from "@/lib/masterdata-api";

export const DICTIONARY_PAGE_SIZE = 50;

export function useDictionaryRegister({
  direction,
  includeInactive = false,
}: {
  direction?: string;
  includeInactive?: boolean;
} = {}) {
  const [page, setPage] = React.useState(0);
  const { sort, ...order } = useListOrder("/financial-dictionary", "code", {
    also: [{ by: "code", label: tr("Code"), as: "name" }],
    restart: () => setPage(0),
  });
  const [q, setQ] = React.useState("");
  const search = useDebounced(q.trim(), 300);
  const paged = useListPaged<api.DictItem>("/financial-dictionary", {
    page,
    pageSize: DICTIONARY_PAGE_SIZE,
    q: search || undefined,
    direction: direction || undefined,
    include_inactive: includeInactive ? "true" : undefined,
    sort,
  });
  // A new search or filter starts on its first page.
  React.useEffect(() => {
    setPage(0);
  }, [search, direction, includeInactive]);

  const rows = React.useMemo(() => paged.rows ?? [], [paged.rows]);
  const [params] = useSearchParams();
  const focusId = params.get("focus");
  const onPage = !!focusId && rows.some((r) => r.dictionary_item_id === focusId);
  // The line a link points at, when it is not on this page.
  const focused = useResource(
    () =>
      focusId && !onPage && paged.rows !== null
        ? api.getDict(focusId).then((d) => d as api.DictItem)
        : Promise.resolve(null),
    [focusId, onPage, paged.rows !== null],
  );
  // What the open-record lookup may resolve: the page plus the focused line.
  const known = React.useMemo(
    () => (focused.data && !onPage ? [...rows, focused.data] : rows),
    [focused.data, onPage, rows],
  );

  return {
    /** The lines to list. */
    rows,
    /** The lines a record lookup may open: the page and a linked line. */
    known,
    q,
    setQ,
    search,
    page,
    setPage,
    total: paged.total,
    /** What it is sorted by, for `<SortControl>`. */
    order,
    loading: paged.loading,
    error: paged.error,
    reload: () => {
      paged.reload();
      focused.reload();
    },
  };
}
