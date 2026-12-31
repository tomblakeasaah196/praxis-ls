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
 *               loading, the pager, the highlighted row and the order. Spread it.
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
 * `pageInAddress` keeps the page in the address (`?list_page=3`), so the back
 * arrow finds the list where it was left. For the one register of a screen whose
 * rows open a page of their own; two on one screen would share the number.
 *
 * `opensBy` is the order the server gives when it is asked for none, as `?sort=`
 * would say it: `-invoice_date` for the newest invoice first. The table then says
 * when each record was last changed and sorts by it, or by any column with a
 * `sort` (lib/list-order.ts).
 *
 * @example
 * const invoices = useRegister<Invoice>("/final-invoices", { status }, { opensBy: "-invoice_date" });
 * <KpiTile label={tr("Invoices")} value={num(invoices.total)} />
 * <KpiTile label={tr("Drafts")} value={num(invoices.figure("drafts"))} />
 * <DataList {...invoices.table} columns={columns} rowKey={(r) => r.invoice_id} />
 */
import * as React from "react";
import { useSearchParams } from "react-router-dom";
import { useListOrder, type ListOrder } from "@/lib/list-order";
import { useFocusRow } from "@/lib/use-focus-row";
import { useListPaged, useRefreshList } from "@/lib/use-resource";

/** What one page of a register holds: as many as the lists showed before they had pages. */
export const REGISTER_PAGE = 50;

/** Where `pageInAddress` keeps the page, counted from 1. Not `page`: the Library's links use that for a page of a FILE. */
export const PAGE_PARAM = "list_page";

/** The page an address names, counted from 0. */
const pageOf = (params: URLSearchParams) => Math.max(1, Math.trunc(Number(params.get(PAGE_PARAM))) || 1) - 1;

export function useRegister<T = Record<string, unknown>>(
  path: string | null,
  filters: Record<string, string | number | undefined> = {},
  {
    opensBy,
    pageSize = REGISTER_PAGE,
    bringForward = true,
    pageInAddress = false,
    keptAs = path ?? "",
    ...named
  }: Pick<ListOrder, "opensBy" | "opensAs" | "also"> & {
    pageSize?: number;
    bringForward?: boolean;
    pageInAddress?: boolean;
    /** What its order is kept under, for a second list at the same address: the Library's Trash. */
    keptAs?: string;
  },
) {
  const [params, setParams] = useSearchParams();
  const asked = (bringForward && params.get("focus")) || undefined;
  // Kept once the address drops it. A record that opens in a window clears the
  // parameter; following it would read the list again in another order, under
  // the reader, a moment after it settled.
  const [focus, setFocus] = React.useState(asked);
  if (asked && asked !== focus) setFocus(asked);

  // A reader who sorts the list has asked for that order, whole: the record the
  // link brought forward goes back to its own place in it.
  const [passed, setPassed] = React.useState<string>();
  const forward = focus === passed ? undefined : focus;
  const { sort, ...order } = useListOrder(keptAs, opensBy, { ...named, restart: () => setPassed(focus) });

  // The page belongs to ONE question. Another filter, another order, or another
  // record to bring forward, starts on its first page without a request for the
  // old one.
  const question = JSON.stringify([path, filters, forward, sort]);
  const [at, setAt] = React.useState({ question, page: pageInAddress ? pageOf(params) : 0 });
  const page = at.question === question ? at.page : 0;
  const goTo = React.useCallback((to: number) => setAt({ question, page: to }), [question]);

  // The address follows the list: turning a page is not a step of the back arrow.
  const behind = pageInAddress && pageOf(params) !== page;
  React.useEffect(() => {
    if (!behind) return;
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (page) next.set(PAGE_PARAM, String(page + 1));
        else next.delete(PAGE_PARAM);
        return next;
      },
      { replace: true },
    );
  }, [behind, page, setParams]);

  const list = useListPaged<T>(path, { ...filters, focus: forward, sort, page, pageSize });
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
    /** The order it is in, for a screen that draws its own table (`<SortControl>`). */
    order,
    table: { rows: list.rows, error: list.error, loading: list.loading, pagination, highlightRowKey: focusId, order },
  };
}

/**
 * The figures of a register whose tiles FILTER it: counted over every record the
 * search matches, whichever tile is pressed. The list's own figures follow its
 * filter, so with "Approved" on they would say there is no draft left.
 *
 * It asks for one row and reads what the server counted above it. `reload` of
 * the register reads it again too: it is the same address.
 *
 * @example
 * const orders = useRegister<PurchaseOrder>("/purchase-orders", { q, status }, { opensBy: "-created_at" });
 * const all = useRegisterTotals("/purchase-orders", { q });
 * <KpiTile label={tr("Drafts")} value={num(all.figure("drafts"))} onClick={…} active={status === "DRAFT"} />
 */
export function useRegisterTotals(path: string | null, filters: Record<string, string | number | undefined> = {}) {
  const { total, figures } = useListPaged(path, { ...filters, page: 0, pageSize: 1 });
  return { total, figure: (name: string) => Number(figures?.[name]) || 0 };
}
