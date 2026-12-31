/**
 * Work a `<Select>` in a test the way a person does: open it, press an option.
 * `pickRow` does the same with a field that searches a register.
 *
 * `userEvent.selectOptions` and `fireEvent.change` drive a native <select>,
 * which this app no longer has (`praxis/no-native-select`). These go through
 * the real list instead, so a test also fails when the option is missing,
 * disabled, or never drawn.
 *
 * @example
 * choose(screen.getByLabelText("Currency"), "XAF");          // by value or words
 * expect(optionsOf(screen.getByLabelText("Stage"))).toContain("Hired");
 * await untilOffered(screen.getByLabelText("Currency"), "XAF");   // a list still loading
 */
import { act, fireEvent, screen } from "@testing-library/react";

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
export function choose(control: HTMLElement, option: string | RegExp): void {
  const rows = openList(control);
  const row =
    rows.find((r) => typeof option === "string" && r.dataset.value === option) ??
    rows.find((r) => (typeof option === "string" ? words(r) === option : option.test(words(r))));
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

/** The value of every option offered, in order. Leaves the list closed. */
export function valuesOf(control: HTMLElement): string[] {
  const values = openList(control).map((r) => r.dataset.value ?? "");
  fireEvent.click(control);
  return values;
}

/**
 * Wait until an option with this value, or these words, is offered: a list
 * filled by a request that has not answered yet. Polls by hand, because
 * `waitFor` runs again on every change to the page and opening a list is one.
 */
export async function untilOffered(control: HTMLElement, option: string | RegExp): Promise<void> {
  const offered = () =>
    typeof option === "string"
      ? optionsOf(control).includes(option) || valuesOf(control).includes(option)
      : optionsOf(control).some((t) => option.test(t));
  for (let waited = 0; ; waited += 20) {
    if (!(control as HTMLButtonElement).disabled && offered()) return;
    if (waited >= 1000) throw new Error(`"${option}" was never offered. There is: ${optionsOf(control).join(", ") || "nothing"}.`);
    await act(() => new Promise<void>((done) => setTimeout(done, 20)));
  }
}

/**
 * Pick from a field that searches a register: `<SearchSelect>`, and every field
 * of `components/record-select`. It is a button until it is pressed; the rows
 * come from the server, so they are waited for.
 *
 * @example
 * await pickRow(screen.getByRole("button", { name: "Client" }), "Example Trading");
 */
export async function pickRow(field: HTMLElement, row: string | RegExp): Promise<void> {
  if (field.tagName !== "BUTTON" || field.getAttribute("role"))
    throw new Error(`Not a field that searches, or it is open already: <${field.tagName.toLowerCase()} role="${field.getAttribute("role") ?? ""}">.`);
  fireEvent.click(field);
  fireEvent.mouseDown(await screen.findByRole("option", { name: row }));
}
