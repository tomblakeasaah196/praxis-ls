/**
 * A list of unread mail that does not move under the reader's hand (MLB-04).
 *
 * Opening an email marks it read, so the next answer from the server no longer
 * holds it, and that answer comes at any moment: new mail arrived, the window
 * came back to the front, a reply was sent. The row would vanish from beside the
 * very email being read. So a row opened during this visit stays where it was,
 * read, until the list is opened again.
 */
import type { Thread } from "@/lib/mail-api";

export function keepOpened(fresh: Thread[], shown: Thread[], opened: ReadonlySet<string>): Thread[] {
  const rows = [...fresh];
  const at = (id: string) => rows.findIndex((t) => t.email_thread_id === id);
  // From the bottom up, so the row below is already in place when it is needed.
  for (let i = shown.length - 1; i >= 0; i -= 1) {
    const row = shown[i];
    if (!opened.has(row.email_thread_id) || at(row.email_thread_id) >= 0) continue;
    const below = shown.slice(i + 1).map((t) => at(t.email_thread_id)).find((n) => n >= 0);
    // The last row on screen: after the one above it, so older mail loaded since comes below.
    const above = shown.slice(0, i).reverse().map((t) => at(t.email_thread_id)).find((n) => n >= 0);
    rows.splice(below ?? (above === undefined ? rows.length : above + 1), 0, { ...row, unread_count: 0 });
  }
  return rows;
}
