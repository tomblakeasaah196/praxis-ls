/**
 * Work a `<Select>` in a test the way a person does: open it, press an option.
 * `userEvent.selectOptions` drives a native <select>, which this app no longer
 * has (`praxis/no-native-select`). Awaited, because the list is a file of its own
 * (`select-list.tsx`) and arrives after the first press in a test.
 */
import { fireEvent, waitFor } from "@testing-library/react";

const words = (el: Element) => (el.textContent ?? "").replace(/\s+/g, " ").trim();

async function openList(control: HTMLElement): Promise<HTMLElement[]> {
  if (control.getAttribute("aria-expanded") !== "true") fireEvent.click(control);
  const list = await waitFor(() => {
    const el = document.getElementById(control.getAttribute("aria-controls") ?? "");
    if (!el) throw new Error("no list: is this a <Select>, and enabled?");
    return el;
  });
  return Array.from(list.querySelectorAll<HTMLElement>('[role="option"]'));
}

/** Pick the option with this value, or these words. */
export async function choose(control: HTMLElement, option: string): Promise<void> {
  const rows = await openList(control);
  const row = rows.find((r) => r.dataset.value === option) ?? rows.find((r) => words(r) === option);
  if (!row || row.getAttribute("aria-disabled") === "true")
    throw new Error(`cannot choose "${option}" from: ${rows.map((r) => `${words(r)} [${r.dataset.value}]`).join(", ") || "nothing"}`);
  fireEvent.click(row);
}

/** The words of every option offered, in order. Leaves the list closed. */
export async function optionsOf(control: HTMLElement): Promise<string[]> {
  const texts = (await openList(control)).map(words);
  fireEvent.click(control);
  return texts;
}
