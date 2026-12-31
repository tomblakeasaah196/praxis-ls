/**
 * The words of the tab a person has just pressed.
 *
 * A pressed tab is a step for the back and forward arrows, and a list of steps
 * that all read "Notifications" helps nobody. The address only carries the
 * tab's value (`preferences`); the strip is the one place that has its words.
 * So a strip runs its `onChange` through `pressTab`, and whatever writes the
 * address inside that call takes the words with it, in `location.state`, where
 * the trail reads them (app/layout/nav-trail.ts).
 *
 * A tab strip whose tabs are not in the address goes through here too and
 * nothing comes of it: nobody asks.
 */
export type PressedTab = {
  /** The tab that was open. */
  from?: string;
  /** The tab that was pressed. */
  to: string;
};

let pressed: PressedTab | null = null;

const words = (label: unknown) => (typeof label === "string" && label ? label : undefined);

/** Run what a strip does when `value` is pressed, with the tab's words at hand. */
export function pressTab<T extends string>(
  tabs: readonly { value: T; label: unknown }[],
  open: T | string,
  value: T | string,
  run: () => void,
): void {
  const to = words(tabs.find((t) => t.value === value)?.label);
  pressed = to ? { from: words(tabs.find((t) => t.value === open)?.label), to } : null;
  try {
    run();
  } finally {
    pressed = null;
  }
}

/**
 * How a pressed tab writes the address: a step of its own, with its words.
 * For `setParams(…, tabStep())` and `navigate(path, tabStep())`.
 */
export const tabStep = (): { replace: false; state: { tab: PressedTab } | undefined } => ({
  replace: false,
  state: pressed ? { tab: pressed } : undefined,
});

/** The words a step was written with, read back from its `location.state`. */
export function pressedTabOf(state: unknown): PressedTab | undefined {
  const tab = (state as { tab?: Partial<PressedTab> } | null | undefined)?.tab;
  const to = words(tab?.to);
  return to ? { from: words(tab?.from), to } : undefined;
}
