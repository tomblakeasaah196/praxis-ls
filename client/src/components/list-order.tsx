/**
 * What a list shows of its order: the grey line under each record, the menu that
 * sorts, and the heading that does the same (lib/list-order.ts).
 *
 * `<DataList>` and `<ListPage>` draw all three from their `order`, which a
 * register's `table` carries. A side list puts `<SortControl>` above and gives the
 * day to its `<IndexRow changedAt>`; a board of cards or a table of its own draws
 * `<UpdatedOn>` under the name.
 *
 * WHO SEES THEM. Everybody who may open the list (owner, 30/12/2026). Who created
 * a record, who changed it and when it was created are for those who approve
 * there: they are on the record's own page (`<RecordDetails>`), never here.
 */
import * as React from "react";
import { cn } from "@/lib/cn";
import { dateFmt } from "@/lib/format";
import { tr, tv } from "@/lib/i18n";
import { nextOrder, orderChoices, sortedBy, type ListOrder, type SortBy } from "@/lib/list-order";
import { Select } from "@/components/ui/select";

/**
 * "Updated 16 Jan 2027", under a record's number or name. Nothing where no day is kept.
 * On a small screen it goes on two lines before it makes a table wider than the page.
 */
export function UpdatedOn({ at, className }: { at: unknown; className?: string }) {
  if (!at) return null;
  return (
    <span className={cn("block text-xs font-normal text-muted-foreground xl:whitespace-nowrap", className)}>
      {/* The date itself is never cut in two. */}
      {tv("Updated {{date}}", { date: dateFmt(at).replace(/ /g, "\u00a0") })}
    </span>
  );
}

/**
 * The menu above a list. `columns` is what its headings name, when it is a table.
 * It fills a side list and a phone; above a register it stops at its longest words.
 */
export function SortControl({ order, columns, className }: { order: ListOrder; columns?: SortBy[]; className?: string }) {
  return (
    <div className={cn("flex min-w-0 items-center gap-2", className)}>
      {/* Seen beside the control, which says the same name itself. */}
      <span aria-hidden className="micro shrink-0">
        {tr("Sort by")}
      </span>
      <Select
        aria-label={tr("Sort by")}
        className="h-9 min-w-0 sm:max-w-xs"
        value={order.value}
        onValueChange={order.onChange}
        options={orderChoices(order, columns)}
      />
    </div>
  );
}

/** A column's heading, pressed to sort by it: the arrow says which way the list runs. */
export function SortHeading({ sort, order, children }: { sort: SortBy; order: ListOrder; children: React.ReactNode }) {
  const way = sortedBy(sort.by, order.value);
  return (
    <button
      type="button"
      onClick={() => order.onChange(nextOrder(sort, order.value))}
      className="tap-24 -mx-1 inline-flex items-center gap-1 rounded px-1 uppercase transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      {children}
      <span aria-hidden className={cn("text-[9px]", way ? "text-foreground" : "opacity-30")}>
        {way === "ascending" ? "▲" : "▼"}
      </span>
    </button>
  );
}
