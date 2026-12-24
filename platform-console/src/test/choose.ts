/**
 * Work a `<Select>` in a test the way a person does: open it, press an option.
 * `userEvent.selectOptions` drives a native <select>, which this app no longer
 * has (`praxis/no-native-select`). The client's copy is client/src/test/choose.ts.
 */
import { fireEvent } from "@testing-library/react";

const words = (el: Element) => (el.textContent ?? "").replace(/\s+/g, " ").trim();

function openList(control: HTMLElement): HTMLElement[] {
  if (control.getAttribute("role") !== "combobox" || control.tagName !== "BUTTON")
    throw new Error(`Not a <Select>: <${control.tagName.toLowerCase()} role="${control.getAttribute("role") ?? ""}">.`);
  if (control.getAttribute("aria-expanded") !== "true") fireEvent.click(control);
  const list = document.getElementById(control.getAttribute("aria-controls") ?? "");
  if (!list) throw new Error("The list did not open. Is the field disabled?");
  return Array.from(list.querySelectorAll<HTMLElement>('[role="option"]'));
}

/** Pick the option with this value, or these words. */
export function choose(control: HTMLElement, option: string): void {
  const rows = openList(control);
  const row = rows.find((r) => r.dataset.value === option) ?? rows.find((r) => words(r) === option);
  if (!row) throw new Error(`No option "${option}". There is: ${rows.map((r) => `${words(r)} [${r.dataset.value}]`).join(", ") || "nothing"}.`);
  if (row.getAttribute("aria-disabled") === "true") throw new Error(`Option "${option}" is disabled.`);
  fireEvent.click(row);
}

/** The words of every option offered, in order. Leaves the list closed. */
export function optionsOf(control: HTMLElement): string[] {
  const texts = openList(control).map(words);
  fireEvent.click(control);
  return texts;
}
