/**
 * IndexPane / IndexList: the left half of a list-with-360 (FRONTEND_GUIDE §3.14).
 *
 * WHY. Fifteen screens wrote the same two <div>s, and each capped its list at
 * 70% of the window's height, a guess that was right for no window in
 * particular. The list then scrolled away with the page, and the row saying
 * which record is open went with it. `<SplitPane>` now holds both halves at the
 * height the screen has. These two are what fills the left one: the search box
 * and the pager keep their place, and the list between them takes what is left.
 *
 * On a phone neither does anything special: the list is the page.
 *
 * @example
 * <IndexPane>
 *   <Input placeholder={tr("Search service…")} … />
 *   <IndexList>{rows.map((r) => <IndexRow … />)}</IndexList>
 *   <Pagination … />
 * </IndexPane>
 */
import * as React from "react";
import { cn } from "@/lib/cn";

export function IndexPane({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <div className={cn("space-y-2 lg:flex lg:h-full lg:flex-col lg:gap-2 lg:space-y-0", className)}>
      {children}
    </div>
  );
}

export function IndexList({ children, className }: { children: React.ReactNode; className?: string }) {
  const ref = React.useRef<HTMLDivElement>(null);
  const shown = React.useRef<Element | null>(null);

  // The open row is always in sight when it becomes the open one: a link that
  // lands on the fortieth client shows the fortieth client in the list. Only
  // when it CHANGES, so scrolling the list to look for another is never undone.
  // `scrollTop`, not `scrollIntoView`, which would move the page behind it too.
  React.useEffect(() => {
    const box = ref.current;
    const row = box?.querySelector<HTMLElement>('[aria-current="true"]') ?? null;
    if (row === shown.current) return;
    shown.current = row;
    if (!box || !row || box.scrollHeight <= box.clientHeight) return;
    const b = box.getBoundingClientRect();
    const r = row.getBoundingClientRect();
    if (r.top < b.top || r.bottom > b.bottom) {
      box.scrollTop += r.top - b.top - (b.height - r.height) / 2;
    }
  });

  return (
    <div
      ref={ref}
      className={cn(
        // `relative`: a tick box's own hidden input is positioned, and without
        // this it is placed against the page, which then scrolls to reach it.
        "relative space-y-1 rounded-lg border p-1",
        // The pane is the card on a desktop, so the list draws no box in it.
        // `-mx-1` gives back the 4px that keeps a row's focus ring unclipped.
        "lg:-mx-1 lg:min-h-0 lg:flex-1 lg:overflow-y-auto lg:overscroll-y-contain lg:rounded-none lg:border-0",
        // A window too short to lock (see `<SplitPane>`): the old cap.
        "lg:group-data-[locked=false]/split:max-h-[70vh]",
        className,
      )}
    >
      {children}
    </div>
  );
}
