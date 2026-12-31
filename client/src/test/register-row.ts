/**
 * The rule of every register (owner, 31/12/2026): press the row and the record
 * opens; the row carries no button, except the one its list is allowed.
 *
 * Read in the TABLE. The same rows are drawn as cards for a phone, from the
 * same columns, so what holds here holds there.
 */
import { screen, within } from "@testing-library/react";

/** What the row holding `text` offers, in words, beside the first column's button that opens it. */
export async function rowOffers(text: string | RegExp): Promise<{ row: HTMLElement; open: HTMLElement; buttons: string[] }> {
  const table = within(await screen.findByRole("table"));
  const row = (await table.findAllByText(text))[0].closest("tr") as HTMLElement;
  const all = [...within(row).queryAllByRole("button"), ...within(row).queryAllByRole("link")];
  const first = row.querySelector("td") as HTMLElement;
  const open = all.find((b) => first.contains(b)) as HTMLElement;
  return { row, open, buttons: all.filter((b) => b !== open).map((b) => b.getAttribute("aria-label") || b.textContent || "") };
}
