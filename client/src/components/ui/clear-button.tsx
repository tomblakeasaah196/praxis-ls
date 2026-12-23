/**
 * The × beside a picker: take the choice off again.
 *
 * A sibling of the picker's own button, never inside it: a button in a button is
 * not HTML, and its press would open the list it is meant to empty.
 */
import { XIcon } from "@/components/ui/icons";
import { tr, tv } from "@/lib/i18n";

export function ClearButton({ label, onClear }: { label?: string; onClear: () => void }) {
  const name = label ? tv("Clear {{label}}", { label }) : tr("Clear");
  return (
    <button
      type="button"
      aria-label={name}
      title={name}
      onClick={onClear}
      className="grid h-9 w-9 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
    >
      <XIcon width={14} height={14} aria-hidden />
    </button>
  );
}
