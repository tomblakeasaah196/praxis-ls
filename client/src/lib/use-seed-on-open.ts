/**
 * Seed a form ONCE per opening, never again while it is open.
 *
 * WHY. A dialog used to fill its fields in an effect that listed the parent's
 * data as a dependency. The parent rebuilds that data on every background
 * refresh (every list is re-fetched when the window regains focus), so the
 * effect ran again on an OPEN form and cleared what the person had typed. A
 * costing request was saved with no colleagues on it that way (CST-01,
 * 22/12/2026), with nothing on screen to say so.
 *
 * So a form seeds on two things only, and both are plain values:
 *
 *   open   it has just opened (or the dialog has just mounted)
 *   key    the record it is about, by ID, when the same open dialog can move
 *          from one record to another. Never an array or an object: those are
 *          new on every render, which is the fault itself.
 *
 * `seed` reads whatever is current when it runs, so it needs no dependency
 * list. A form whose record is still loading passes `open && Boolean(record)`,
 * and is filled when the record lands.
 *
 * @example
 * useSeedOnOpen(open, client?.client_id, () => {
 *   setName(client?.name ?? "");
 *   setError(null);
 * });
 */
import * as React from "react";

export function useSeedOnOpen(
  open: boolean,
  key: string | number | null | undefined,
  seed: () => void,
): void {
  const seedRef = React.useRef(seed);
  seedRef.current = seed;
  /** What the form was last seeded for; null while it is closed. */
  const seeded = React.useRef<string | null>(null);

  // Before paint, so a reopened form never flashes what was typed last time.
  React.useLayoutEffect(() => {
    if (!open) {
      seeded.current = null;
      return;
    }
    const now = `key:${key ?? ""}`;
    if (seeded.current === now) return;
    seeded.current = now;
    seedRef.current();
  }, [open, key]);
}
