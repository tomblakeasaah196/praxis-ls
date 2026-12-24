import * as React from "react";
import { Input } from "@/components/ui/input";
import { num as figure } from "@/lib/format";
import { useSelectOnEntry } from "@/lib/use-select-on-entry";

/**
 * A figure box that READS in the house format ("3,500,000") and EDITS as
 * typed, the plain figure while you type in it (E2E-33, E2E-41). Separators
 * typed with the figure are dropped.
 */
export function FigureBox({ value, onText, onDone, ariaLabel, className, readOnly, title }: {
  value: string;
  onText: (next: string) => void;
  /** The figure is finished: the box was left, or Enter pressed. */
  onDone?: () => void;
  ariaLabel: string;
  className?: string;
  readOnly?: boolean;
  title?: string;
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
      className={`num text-right ${className ?? ""}`}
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
