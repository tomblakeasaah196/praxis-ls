/**
 * The Clients, Suppliers and Vehicles registers, paged from the server (audit
 * X-01; vehicles, which searched their first 50, on 30 December 2026).
 *
 * The lists used to load the 50 newest records and search them in the browser
 * by name. Client 51 could not be found, and a ⌘K result, notification or
 * approval link (`?focus=<id>`) to an older record opened on "No client
 * selected". Here the list is one page of the whole register, its search runs
 * on the server (name, legal and trading name, reference, NIU, RCCM, email),
 * and a focused record that is not on the page is fetched on its own.
 *
 * A to Z when it opens; `order` is what the Sort menu above it takes
 * (lib/list-order.ts).
 */
import * as React from "react";
import { useSearchParams } from "react-router-dom";
import { tr } from "@/lib/i18n";
import { useListOrder } from "@/lib/list-order";
import { useListPaged, useResource } from "@/lib/use-resource";
import { useDebounced } from "@/lib/use-debounced";
import { tenant } from "@/lib/api-client";

export const REGISTER_PAGE_SIZE = 50;

export function usePartyRegister<T>(
  path: "/clients" | "/suppliers" | "/vehicles",
  idOf: (row: T) => string,
  /** What the page calls the name it lists by: a vehicle's is its registration. */
  named: string = tr("Name"),
) {
  const [page, setPage] = React.useState(0);
  const { sort, ...order } = useListOrder(path, "name", {
    also: [{ by: "name", label: named, as: "name" }],
    restart: () => setPage(0),
  });
  const [q, setQ] = React.useState("");
  const search = useDebounced(q.trim(), 300);
  const paged = useListPaged<T>(path, {
    page,
    pageSize: REGISTER_PAGE_SIZE,
    q: search || undefined,
    sort,
  });
  // A new search starts on its first page.
  React.useEffect(() => {
    setPage(0);
  }, [search]);

  const pageRows = React.useMemo(() => paged.rows ?? [], [paged.rows]);
  const [params] = useSearchParams();
  const focusId = params.get("focus");
  const idOfRef = React.useRef(idOf);
  idOfRef.current = idOf;
  const onPage = !!focusId && pageRows.some((r) => idOfRef.current(r) === focusId);
  // The record a link points at, when it is not on this page.
  const focused = useResource(
    () =>
      focusId && !onPage && paged.rows !== null
        ? tenant<T>(`${path}/${focusId}`)
        : Promise.resolve(null),
    [path, focusId, onPage, paged.rows !== null],
  );
  // What the open-record lookup may resolve: the page plus the focused one.
  const known = React.useMemo(
    () => (focused.data && !onPage ? [...pageRows, focused.data] : pageRows),
    [focused.data, onPage, pageRows],
  );

  return {
    /** The rows to list. */
    rows: pageRows,
    /** The rows `useRecordParam` may open: the page and a linked record. */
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
    /** A link to a record that does not exist (or was removed). */
    focusMissing: !!focusId && !onPage && !!focused.error,
    reload: () => {
      paged.reload();
      focused.reload();
    },
  };
}
