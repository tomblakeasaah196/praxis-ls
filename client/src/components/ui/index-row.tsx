/**
 * IndexRow — one entry in the index rail of a master-detail (360) screen.
 *
 * WHY. Sixteen screens render a list on the left and a 360 on the right, and
 * every one of them marked the open record with the same hand-written string:
 *
 *     className={`… ${id === selId ? "bg-primary/10 text-foreground" : "hover:bg-muted"}`}
 *
 * IT WAS NOT A FAINT TINT. IT WAS NOTHING AT ALL. `bg-primary/10` compiles to
 * no rule whatsoever, so the open row had no background: `primary` is declared
 * `DEFAULT: "var(--primary)"` in tailwind.config.ts, and `--primary` is a
 * complete `rgb(245 130 31)` rather than the bare channels a slash-opacity
 * utility needs. Tailwind has nowhere to put the alpha, so it emits nothing —
 * silently, with the class still sitting in the markup looking like it works.
 * Confirmed against the production bundle: `.bg-primary\/10` appears zero times
 * in the built CSS, while `.bg-primary` is there.
 *
 * So the open row and the closed row were rendering the SAME ground, and the
 * report that prompted this was exact: nothing on the split screen showed which
 * service type the right-hand pane belonged to. Nothing did.
 *
 * This is not local to these rows — 334 slash-opacity utilities across the tree
 * sit on the same opaque tokens and are equally dead (`bg-muted/30`,
 * `bg-card/40`, `hover:bg-muted/60` …). Only the status and brand tones
 * (`ok`, `warn`, `bad`, `brand-blue`, `brand-orange`) declare `<alpha-value>`
 * and can take a `/NN`. Fixing the config is its own change, with its own
 * review — it would alter rendering in 334 places at once.
 *
 * None of the sixteen carried `aria-current` either, so the state was not
 * merely faint, it was absent from the accessibility tree entirely. A screen
 * reader user had no way to hear which row was open.
 *
 * THE TREATMENT IS A GROUND AND A NAME. `.index-row-open` (index.css) lays the
 * tenant's accent at 14% over `--card` and turns the row's text to
 * `--primary-ink`, the accent as type; the name goes one weight heavier here.
 * The ground is hand-written CSS rather than a `bg-*` utility precisely BECAUSE
 * the utility form cannot express it: `color-mix` in a real stylesheet is not
 * subject to the alpha problem above. The weight is the half that is not colour,
 * for a reader with a colour-vision deficiency.
 *
 * It had a 3px rail (September) and a 2px outline (24/12/2026). The owner turned
 * both down for this one on 29/12/2026: do not bring a line back.
 *
 * THE NAME INHERITS, so do not colour it. A name written `text-foreground` stays
 * grey-black in the open row; the row is already `text-foreground` when closed.
 * A second line keeps its own `micro` or `text-muted-foreground`.
 *
 * IT IS HALF OF A PAIR. `<SplitPane activeKind>` draws the accent down the
 * leading edge of the detail pane and names the kind of record in it, in the
 * same ink. The bond is what answers "what is in the right pane", not the row
 * marker on its own.
 *
 * @example
 * <IndexRow
 *   selected={r.service_type_id === selId}
 *   onClick={() => setSelId(r.service_type_id)}
 *   className="flex-col gap-0.5"
 * >
 *   <span className="truncate font-medium">{r.name_en}</span>
 *   <span className="micro">{r.key}</span>
 * </IndexRow>
 *
 * THE GREY LINE IS THE ROW'S OWN. `changedAt` says under it when a person last
 * changed the record (lib/list-order.ts), on a line as wide as the row. Written
 * beside the name, it ran under a long status in a narrow list.
 *
 * BEST PRACTICE. Pass LAYOUT in `className` (`flex-col`, `items-center
 * justify-between`) and nothing else: ground, ink, padding and state belong to
 * the component, and a call site that re-states them is the sixteen-copy
 * problem starting again.
 */
import * as React from "react";
import { cn } from "@/lib/cn";
import { UpdatedOn } from "@/components/list-order";

/**
 * The open row's ground and ink, for a row that cannot be an `<IndexRow>`: the
 * inbox thread row carries a checkbox, a star and an open button, so it is a
 * `<li>` with three controls in it rather than one button. Padding and weight
 * stay with the list; the SEMANTIC half (this is the open one) is shared so the
 * two cannot drift into two different meanings of "open".
 */
export const INDEX_ROW_OPEN = "index-row-open";

/** The same, for a row that is not the open one. */
export const INDEX_ROW_IDLE = "hover:bg-muted";

export function IndexRow({
  selected,
  onClick,
  className,
  children,
  changedAt,
  title,
  disabled,
}: {
  /** Is this the record the detail pane is showing? */
  selected: boolean;
  onClick?: () => void;
  /** LAYOUT ONLY — the selected/hover treatment is the component's. */
  className?: string;
  children: React.ReactNode;
  /** The day a person last changed the record, as the list answers it (`changed_at`). */
  changedAt?: unknown;
  title?: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      disabled={disabled}
      // `aria-current` and not `aria-selected`: these are buttons in a plain
      // container, not options in a `listbox`, and `aria-selected` on a role
      // that does not support it is dropped by the mapping (axe flags it).
      // "true" is the correct token here — the row is not a page, a step or a
      // location, it is the current item of a set.
      aria-current={selected ? "true" : undefined}
      className={cn(
        "relative w-full rounded-md py-2 pl-4 pr-3 text-left text-sm transition-colors",
        selected
          ? cn(INDEX_ROW_OPEN, "font-medium [&_.font-medium]:font-semibold")
          : cn(INDEX_ROW_IDLE, "text-foreground"),
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        "disabled:pointer-events-none disabled:opacity-50",
        !changedAt && cn("flex", className),
      )}
    >
      {changedAt ? (
        <>
          <span className={cn("flex w-full", className)}>{children}</span>
          <UpdatedOn at={changedAt} />
        </>
      ) : (
        children
      )}
    </button>
  );
}
