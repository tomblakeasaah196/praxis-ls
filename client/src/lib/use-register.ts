/**
 * A REGISTER: a table of records read one page at a time, with the true total,
 * the figures above it, and the record a link points at brought to the front.
 *
 * ── THE DEFECT (owner, 30 December 2026) ───────────────────────────────────
 *
 * Twenty-two registers asked the API for "the list" and got its first 50 rows,
 * which is all the API ever sends unasked. Nothing on the screen said so. The
 * tile above read "Invoices: 50" on a company with 300 of them, "Billed" was the
 * sum of those 50, and a link to an older invoice opened on a table that did not
 * hold it. This hook asks for a page, says how many there are, and reads the
 * figures the server counted over every one of them (`meta.figures`).
 *
 * ── WHAT IT GIVES BACK ─────────────────────────────────────────────────────
 *
 *   table       the props `<DataList>` and `<ListPage>` take: rows, error,
 *               loading, the pager and the highlighted row. Spread it.
 *   total       every record the filters match, on all the pages.
 *   figure(x)   what the server counted above the list, by name; 0 until it answers.
 *   figures     the same, whole, for the one that is not a number.
 *   reload      reads the list again, whichever page or filter it is on.
 *
 * `?focus=<id>` in the address is sent to the server, which puts that record
 * first, whatever its age; the table then rings it and scrolls to it. A screen
 * that keeps its OPEN record there says `bringForward: false`: opening a row
 * would otherwise move it to the top of the list, and scroll to it, under the
 * reader.
 *
 * @example
 * const invoices = useRegister<Invoice>("/final-invoices", { status });
 * <KpiTile label={tr("Invoices")} value={num(invoices.total)} />
 * <KpiTile label={tr("Drafts")} value={num(invoices.figure("drafts"))} />
 * <DataList {...invoices.table} columns={columns} rowKey={(r) => r.invoice_id} />
 */
import * as React from "react";
import { useSearchParams } from "react-router-dom";
import { useFocusRow } from "@/lib/use-focus-row";
import { useListPaged, useRefreshList } from "@/lib/use-resource";

/** What one page of a register holds: as many as the lists showed before they had pages. */
export const REGISTER_PAGE = 50;

export function useRegister<T = Record<string, unknown>>(
  path: string | null,
  filters: Record<string, string | number | undefined> = {},
  { pageSize = REGISTER_PAGE, bringForward = true }: { pageSize?: number; bringForward?: boolean } = {},
) {
  const [params] = useSearchParams();
  const asked = (bringForward && params.get("focus")) || undefined;
  // Kept once the address drops it. A record that opens in a window clears the
  // parameter; following it would read the list again in another order, under
  // the reader, a moment after it settled.
  const [focus, setFocus] = React.useState(asked);
  if (asked && asked !== focus) setFocus(asked);

  // The page belongs to ONE question. Another filter, or another record to
  // bring forward, starts on its first page without a request for the old one.
  const question = JSON.stringify([path, filters, asked ?? focus]);
  const [at, setAt] = React.useState({ question, page: 0 });
  const page = at.question === question ? at.page : 0;
  const goTo = React.useCallback((to: number) => setAt({ question, page: to }), [question]);

  const list = useListPaged<T>(path, { ...filters, focus: asked ?? focus, page, pageSize });
  const linked = useFocusRow(bringForward ? list.rows : null).focusId;
  const focusId = bringForward ? linked : null;
  const reload = useRefreshList(path ?? "");

  // The last record of the last page was removed, or moved to another status:
  // go back a page rather than show an empty one over a list that is not.
  const gone = page > 0 && list.rows?.length === 0;
  React.useEffect(() => {
    if (gone) goTo(page - 1);
  }, [gone, goTo, page]);

  const { total, figures } = list;
  const pagination = React.useMemo(
    () => ({ page, pageSize, total, onPageChange: goTo }),
    [page, pageSize, total, goTo],
  );

  return {
    rows: list.rows,
    error: list.error,
    errorCode: list.errorCode,
    loading: list.loading,
    reload,
    total,
    figure: (name: string) => Number(figures?.[name]) || 0,
    figures,
    /** The record a link points at, while the address does. */
    focusId,
    pagination,
    table: { rows: list.rows, error: list.error, loading: list.loading, pagination, highlightRowKey: focusId },
  };
}
