/**
 * The order a reader gives a list (owner, 30 December 2026): by the day its
 * records were last changed, or by what the page shows of them, either way.
 *
 * ── THE SERVER SORTS ────────────────────────────────────────────────────────
 *
 * A list is read one page at a time, so an order made in the browser would hold
 * for the fifty rows in it and lie about the rest. Each list says which names
 * `?sort=` takes (src/shared/records/changed-at.js) and refuses any other;
 * `tests/unit/register-sort-names.test.js` checks that what a page offers is
 * what the list behind it takes.
 *
 * ── WHAT IS OFFERED ─────────────────────────────────────────────────────────
 *
 * "Updated" everywhere: it is the grey line under each record's number or name
 * (`<UpdatedOn>`). Then what the page itself shows and names, and nothing else:
 * an order by a day that is not on the page looks like no order at all.
 *
 * @example
 * // a register: `useRegister` keeps the order, `table` hands it to the table
 * const invoices = useRegister<Invoice>("/final-invoices", { status }, { opensBy: "-invoice_date" });
 * const columns = [{ key: "date", label: tr("Invoice Date"), sort: "invoice_date", render: … }];
 *
 * @example
 * // a side list, sorted from the menu above it
 * const order = useListOrder("/clients", "name", {
 *   also: [{ by: "name", label: tr("Name"), as: "name" }],
 *   restart: () => setPage(0),
 * });
 * const list = useListPaged("/clients", { page, q, sort: order.sort });
 * <SortControl order={order} />
 */
import * as React from "react";
import { tr, tv } from "./i18n";

/**
 * How the two ways of an order read.
 *   date     a day that has passed: the newest or the oldest first
 *   due      a day to keep: the soonest or the latest first
 *   name     A to Z, or Z to A
 *   figure   the highest or the lowest first
 */
export type SortAs = "date" | "due" | "name" | "figure";

/** One thing a list sorts by: the name `?sort=` takes, and what the page calls it. */
export type SortBy = { by: string; label: string; as?: SortAs };

export type ListOrder = {
  /** What is chosen, as the API takes it: `-changed_at`, `due_on`. */
  value: string;
  onChange: (value: string) => void;
  /** The order the list opens in, as `?sort=` would say it: "" when no name says it. */
  opensBy: string;
  /** What to call it then: "Overdue First". */
  opensAs?: string;
  /** What the page shows and sorts by without a column headed by its name. */
  also?: SortBy[];
};

/** The day a person last changed a record: every list shows it and sorts by it. */
export const CHANGED = "changed_at";

/** The way to read each first: the newest, the soonest, A, the highest. */
const FIRST: Record<SortAs, "" | "-"> = { date: "-", due: "", name: "", figure: "-" };

/** `-due_on` for the latest first, `due_on` for the soonest. */
const other = (way: "" | "-") => (way ? "" : "-");

/** What a heading asks for when it is pressed: its best way first, then the other. */
export function nextOrder({ by, as = "date" }: SortBy, value: string): string {
  const best = `${FIRST[as]}${by}`;
  return value === best ? `${other(FIRST[as])}${by}` : best;
}

/** "ascending" or "descending" when the list is in this order, for the heading. */
export function sortedBy(by: string, value: string): "ascending" | "descending" | null {
  if (value.replace(/^-/, "") !== by) return null;
  return value.startsWith("-") ? "descending" : "ascending";
}

/** The two ways of one order, the more useful one first, in the page's own words. */
function ways({ by, label: what, as = "date" }: SortBy): { value: string; label: string }[] {
  const said: Record<SortAs, [string, string]> = {
    date: [tv("{{what}}, Newest First", { what }), tv("{{what}}, Oldest First", { what })],
    due: [tv("{{what}}, Soonest First", { what }), tv("{{what}}, Latest First", { what })],
    name: [tv("{{what}}, A to Z", { what }), tv("{{what}}, Z to A", { what })],
    figure: [tv("{{what}}, Highest First", { what }), tv("{{what}}, Lowest First", { what })],
  };
  return [
    { value: `${FIRST[as]}${by}`, label: said[as][0] },
    { value: `${other(FIRST[as])}${by}`, label: said[as][1] },
  ];
}

/**
 * The menu of a list: the order it opens in when nothing on the page names it,
 * the day of the last change, then what the page shows.
 *
 * A list that opens by the day its records were entered, and shows no such day,
 * says "Newest First" and "Oldest First" and leaves the day out.
 */
export function orderChoices({ opensBy, opensAs, also = [] }: Pick<ListOrder, "opensBy" | "opensAs" | "also">, columns: SortBy[] = []): { value: string; label: string }[] {
  const named = [{ by: CHANGED, label: tr("Updated") }, ...also, ...columns].flatMap(ways);
  if (named.some((o) => o.value === opensBy)) return named;
  if (opensAs) return [{ value: opensBy, label: opensAs }, ...named];
  const field = opensBy.replace(/^-/, "");
  return [{ value: `-${field}`, label: tr("Newest First") }, { value: field, label: tr("Oldest First") }, ...named];
}

/**
 * What each list was last sorted by, for as long as the app stays open: opening
 * a record and coming back finds the list as it was left. A reload starts again
 * in the list's own order.
 */
const kept = new Map<string, string>();

/** For the tests: every list back in the order it opens in. */
export const forgetOrders = () => kept.clear();

/**
 * @param list     the list's address, which is what its order is kept under
 * @param opensBy  the order the API gives when it is asked for none, as `?sort=` would say it
 * @param more     `restart`: what another order does to the page, which is to go back to its first
 */
export function useListOrder(
  list: string,
  opensBy: string,
  { restart, ...named }: Pick<ListOrder, "opensAs" | "also"> & { restart?: () => void } = {},
): ListOrder & { sort: string | undefined } {
  const [chosen, choose] = React.useState(() => kept.get(list));
  const onChange = (value: string) => {
    const next = value === opensBy ? undefined : value;
    if (next) kept.set(list, next);
    else kept.delete(list);
    choose(next);
    restart?.();
  };
  return { value: chosen ?? opensBy, onChange, opensBy, ...named, sort: chosen };
}
