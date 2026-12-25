import * as React from "react";
import { Input } from "@/components/ui/input";
import { num as figure } from "@/lib/format";
import { useSelectOnEntry } from "@/lib/use-select-on-entry";

/**
 * A figure box that READS in the house format ("3,500,000") and EDITS as
 * typed, the plain figure while you type in it (E2E-33, E2E-41). Separators
 * typed with the figure are dropped.
 *
 * On a phone it stops above the round quick-actions button when the caret goes
 * to it (`scroll-mb-44`; the button is 6rem up and 3.5rem high): the figure is
 * at the right of its box, which is where the button is.
 */
export function FigureBox({ value, onText, onDone, ariaLabel, className, readOnly, title, invalid }: {
  value: string;
  onText: (next: string) => void;
  /** The figure is finished: the box was left, or Enter pressed. */
  onDone?: () => void;
  ariaLabel: string;
  className?: string;
  readOnly?: boolean;
  title?: string;
  /** What is typed was refused: the caller says why beside it. */
  invalid?: boolean;
}) {
  const [editing, setEditing] = React.useState(false);
  const box = useSelectOnEntry(editing);
  const n = Number(value);
  const shown = editing || value.trim() === "" || !Number.isFinite(n) ? value : figure(n);
  return (
    <Input
      ref={box}
      type="text"
      inputMode="decimal"
      aria-label={ariaLabel}
      aria-invalid={invalid || undefined}
      className={`num scroll-mb-44 text-right md:scroll-mb-0 ${invalid ? "border-bad" : ""} ${className ?? ""}`}
      value={shown}
      readOnly={readOnly}
      title={title}
      onFocus={() => setEditing(true)}
      onBlur={() => {
        setEditing(false);
        onDone?.();
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter") onDone?.();
      }}
      onChange={(e) => onText(e.target.value.replace(/[,\s\u00a0\u202f]/g, ""))}
    />
  );
}
