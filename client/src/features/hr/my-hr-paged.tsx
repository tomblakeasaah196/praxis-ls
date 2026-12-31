/**
 * What My HR needs to show a list that can grow: payslips, leave requests,
 * advance requests, deductions.
 *
 * The cards these replaced fetched every row and printed every row. With ten
 * years of payslips that is a hundred and twenty cards on one screen and a
 * hundred and twenty rows in one response, and no way to find March 2023.
 *
 * So a long list is one sub-tab, read 25 at a time with its true total
 * ("26-50 of 112"), searched on the server (a search that only filtered the
 * loaded page would answer "nothing" for a payslip on page 4) and narrowed by
 * year. The page size is `PAGE_SIZE`; Previous and Next rather than Load more
 * because these are lookups, where "where am I" and "how many" matter.
 */
import * as React from "react";
import { tr } from "@/lib/i18n";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/modal";
import { Pagination } from "@/components/ui/pagination";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { SectionTabs } from "@/components/ui/section-tabs";
import { SortControl } from "@/components/list-order";
import { useListOrder, type SortBy } from "@/lib/list-order";
import { useListPaged, type PagedList } from "@/lib/use-resource";
import { useDebounced } from "@/lib/use-debounced";
import { PAGE_SIZE, YEARS_BACK } from "./my-hr-paged-state";

export function SubTabs<T extends string>({
  label,
  views,
  value,
  onChange,
  names,
  counts,
}: {
  label: string;
  views: readonly T[];
  value: T;
  onChange: (next: T) => void;
  names: Record<T, string>;
  counts?: Partial<Record<T, number | undefined>>;
}) {
  return (
    <div className="mb-4">
      <SectionTabs
        label={label}
        value={value}
        onChange={onChange}
        tabs={views.map((v) => ({ value: v, label: tr(names[v]), count: counts?.[v] }))}
      />
    </div>
  );
}

/**
 * One server-paged list: a search box, an optional year filter, an optional
 * action, the rows, and the pager.
 *
 * `children` draws the rows of the page it is given; this component owns the
 * page, the search text and the year, so each sub-tab reads as the rows alone.
 */
export function PagedView<T>({
  path,
  searchLabel,
  extra,
  years = false,
  empty,
  emptyFiltered,
  action,
  onList,
  opensBy,
  also,
  children,
}: {
  path: string;
  /** The search box's accessible name: "Search payslips". */
  searchLabel: string;
  /** Fixed filters sent with every request (a status list). */
  extra?: Record<string, string | undefined>;
  years?: boolean;
  empty: string;
  emptyFiltered: string;
  /** A button beside the search, drawn even when the list is empty. */
  action?: React.ReactNode;
  /** Hands the loaded list up, for a screen that must reload it. */
  onList?: (list: PagedList<T>) => void;
  /** The order the list opens in, for one a reader can sort (lib/list-order.ts). */
  opensBy?: string;
  /** What its cards show and it sorts by. */
  also?: SortBy[];
  children: (rows: T[]) => React.ReactNode;
}) {
  const [term, setTerm] = React.useState("");
  const [year, setYear] = React.useState("");
  const [page, setPage] = React.useState(0);
  const q = useDebounced(term.trim(), 300);

  // A new search, year or fixed filter starts at the first page: page 4 of a
  // different question is a place that may not exist.
  const extraKey = JSON.stringify(extra || {});
  React.useEffect(() => setPage(0), [q, year, extraKey]);

  const { sort, ...order } = useListOrder(path, opensBy ?? "", { also, restart: () => setPage(0) });
  const list = useListPaged<T>(path, { page, pageSize: PAGE_SIZE, q, year: year || undefined, ...extra, sort });
  React.useEffect(() => {
    onList?.(list);
  });

  const thisYear = new Date().getFullYear();
  const filtered = Boolean(q || year);
  const rows = list.rows || [];
  // A search box over a list that has nothing in it only invites typing.
  const showSearch = filtered || list.loading || list.total > 0;

  return (
    <div>
      {(showSearch || action) && (
        <div className="mb-3 flex flex-wrap items-center gap-2">
          {showSearch && (
            <>
              <Input
                type="search"
                aria-label={searchLabel}
                placeholder={tr("Search")}
                value={term}
                onChange={(e) => setTerm(e.target.value)}
                className="w-full sm:w-64"
              />
              {years && (
                <Select aria-label={tr("Year")} value={year} onChange={(e) => setYear(e.target.value)} className="w-auto">
                  <option value="">{tr("All Years")}</option>
                  {Array.from({ length: YEARS_BACK }, (_, i) => String(thisYear - i)).map((y) => (
                    <option key={y} value={y}>
                      {y}
                    </option>
                  ))}
                </Select>
              )}
              {opensBy && <SortControl order={order} />}
            </>
          )}
          {action && <div className="ml-auto">{action}</div>}
        </div>
      )}

      {list.error ? (
        <ErrorState
          message={list.error}
          action={
            <Button size="sm" variant="outline" onClick={list.reload}>
              {tr("Retry")}
            </Button>
          }
        />
      ) : !rows.length && !list.loading ? (
        <EmptyState title={filtered ? emptyFiltered : empty} />
      ) : (
        <div className="flex flex-col gap-2">{children(rows)}</div>
      )}

      <Pagination page={list.page} pageSize={list.pageSize} total={list.total} onPageChange={setPage} />
    </div>
  );
}
