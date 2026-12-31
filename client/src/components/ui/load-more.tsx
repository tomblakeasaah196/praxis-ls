/**
 * The button at the end of a list that has others to bring, fifty at a time.
 *
 * Under the last row, inside the box that scrolls: that is where somebody who
 * read the list to its end is looking. It takes no place at all once everything
 * is shown.
 *
 * A press leaves the caret where it is, in the field above the list. Pass
 * `onPress` when the list moves its cursor on as the rows come in.
 *
 * @example
 * <ul role="listbox">…</ul>
 * <LoadMore pages={pages} />
 */
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/cn";
import { tr } from "@/lib/i18n";
import type { MorePages } from "@/lib/use-more-pages";

export function LoadMore({
  pages,
  onPress,
  className,
}: {
  pages: Pick<MorePages<unknown>, "more" | "loading" | "error" | "loadMore">;
  onPress?: () => void;
  className?: string;
}) {
  if (!pages.more) return null;
  return (
    <div className={cn("pt-1", className)}>
      {pages.error ? (
        <p role="alert" className="micro px-3 pb-1 text-[rgb(var(--bad))]">
          {pages.error}
        </p>
      ) : null}
      <Button
        type="button"
        variant="ghost"
        icon={null}
        className="min-h-10 w-full"
        loading={pages.loading}
        onMouseDown={(e) => e.preventDefault()}
        onClick={onPress ?? pages.loadMore}
      >
        {tr("Load More")}
      </Button>
    </div>
  );
}
