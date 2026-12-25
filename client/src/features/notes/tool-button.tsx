/** One press under a note: a mark on its words, or something done with it. */
import * as React from "react";
import { cn } from "@/lib/cn";
import { Tooltip } from "@/components/ui/tooltip";

export function ToolButton({
  label,
  hint = label,
  onPress,
  pressed,
  disabled,
  className,
  children,
}: {
  label: string;
  /** What the tooltip says, when it is more than the name: the keys. */
  hint?: string;
  onPress: () => void;
  /** Only for one that is on or off. */
  pressed?: boolean;
  disabled?: boolean;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <Tooltip content={hint}>
      <button
        type="button"
        aria-label={label}
        aria-pressed={pressed}
        disabled={disabled}
        // The press must not take the cursor out of the note, or a phone
        // puts its keyboard away and the selection is lost.
        onMouseDown={(e) => e.preventDefault()}
        onClick={onPress}
        className={cn(
          "grid h-9 w-9 shrink-0 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-40 [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-10",
          pressed && "bg-accent text-foreground",
          className,
        )}
      >
        {children}
      </button>
    </Tooltip>
  );
}
