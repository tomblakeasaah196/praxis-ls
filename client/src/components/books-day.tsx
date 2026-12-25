/**
 * The day chosen for a document has no open month in the books: said beside the
 * date, with the first day that can be used one press away.
 */
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { booksDayText, type BooksDay } from "@/lib/books-day";
import { dateDmy } from "@/lib/format";
import { tr, tv } from "@/lib/i18n";

export function BooksDayNotice({ books, onUse }: { books: BooksDay; onUse: (day: string) => void }) {
  const first = books.first_open;
  return (
    <Callout
      tone="warn"
      title={tr("Choose Another Date")}
      action={
        first ? (
          // @access:open fills the date on screen; the form's own button writes, and asks.
          <Button type="button" size="sm" variant="outline" onClick={() => onUse(first)}>
            {tv("Use {{date}}", { date: dateDmy(first) })}
          </Button>
        ) : undefined
      }
    >
      {booksDayText(books)}
    </Callout>
  );
}
