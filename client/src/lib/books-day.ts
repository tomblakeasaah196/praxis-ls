/**
 * A day the books cannot take: its month is closed, or was never opened. The
 * server refuses it in English and sends the facts beside its words, so the
 * sentence is written here in the reader's language (E2E-92).
 */
import { dateDmy } from "@/lib/format";
import { tv } from "@/lib/i18n";

export type BooksDay = {
  /** The day that was asked for. */
  day: string;
  reason: "CLOSED" | "NO_MONTH" | "NO_BOOKS";
  /** The first day that can be used instead. */
  first_open?: string | null;
};

/** The facts beside a refusal, or null when it is about something else. */
export function booksDayOf(fields: unknown): BooksDay | null {
  const books = (fields as { books?: BooksDay } | null | undefined)?.books;
  return books && typeof books.day === "string" ? books : null;
}

export function booksDayText({ day, reason, first_open: open }: BooksDay): string {
  const date = dateDmy(day);
  const first = open ? dateDmy(open) : "";
  if (reason === "NO_BOOKS") return tv("The books have no month for {{date}}: this company's accounting months are not set up yet.", { date });
  if (reason === "CLOSED")
    return first
      ? tv("The month of {{date}} is closed in the books. The next open month starts on {{first}}.", { date, first })
      : tv("The month of {{date}} is closed in the books.", { date });
  return first
    ? tv("The books have no month for {{date}}. The first open month starts on {{first}}.", { date, first })
    : tv("The books have no month for {{date}}.", { date });
}
