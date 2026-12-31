/** What a highlight is seen and changed with: the four colours to press, and the list of this person's own beside the pages. */
import { cn } from "@/lib/cn";
import { tr, tv } from "@/lib/i18n";
import type { Colour, Highlight } from "@/lib/reading-api";
import { DropdownItem, DropdownSeparator } from "@/components/ui/dropdown-menu";
import { MoreMenu } from "@/components/ui/more-menu";
import { COLOURS, topOf } from "./highlights";

/** The four colours, to press. */
export function ColourDots({ value, onPick }: { value?: Colour; onPick: (c: Colour) => void }) {
  return (
    <div role="group" aria-label={tr("Highlight Colours")} className="flex items-center px-0.5">
      {COLOURS.map(({ key, mark }) => (
        <button
          key={key}
          type="button"
          aria-label={mark()}
          title={mark()}
          aria-pressed={value ? value === key : undefined}
          onClick={() => onPick(key)}
          className="group grid h-9 w-8 place-items-center rounded-md hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-9"
        >
          <span data-colour={key} className="h-5 w-5 rounded-full border border-[rgb(var(--ink)/0.3)] bg-[var(--marker)] group-aria-pressed:ring-2 group-aria-pressed:ring-primary group-aria-pressed:ring-offset-2 group-aria-pressed:ring-offset-card" />
        </button>
      ))}
    </div>
  );
}

/** Theirs in this text, in the order of its pages. */
export function HighlightList({ list, ready, onOpen, onNote, onColour, onRemove }: {
  list: readonly Highlight[];
  /** False: they did not arrive with the text. */
  ready: boolean;
  onOpen: (h: Highlight) => void;
  onNote: (h: Highlight) => void;
  onColour: (h: Highlight, c: Colour) => void;
  onRemove: (h: Highlight) => void;
}) {
  if (!list.length) {
    return (
      <p className="px-4 pt-1 text-sm text-muted-foreground">
        {ready ? tr("Select words on a page, then choose a colour. Only you see your highlights.") : tr("Your highlights did not arrive. Open the text again to see them.")}
      </p>
    );
  }
  const sorted = [...list].sort((a, b) => a.page - b.page || topOf(a)[2] - topOf(b)[2] || topOf(a)[1] - topOf(b)[1]);
  return (
    <ul className="min-h-0 flex-1 overflow-y-auto px-2 pb-4">
      {sorted.map((h) => (
        <li key={h.highlight_id} className="flex items-start gap-1 rounded-md hover:bg-accent">
          <button type="button" onClick={() => onOpen(h)} className="flex min-h-11 min-w-0 flex-1 items-stretch gap-3 rounded-md py-2 pl-2 text-left text-sm">
            <span aria-hidden data-colour={h.colour} className="w-1.5 shrink-0 rounded-full bg-[var(--marker)] ring-1 ring-[rgb(var(--ink)/0.15)]" />
            <span className="min-w-0 flex-1">
              <span className="line-clamp-3 break-words">{h.words}</span>
              <span className="num text-xs text-muted-foreground">{tv("Page {{n}}", { n: h.page })}</span>
            </span>
          </button>
          <MoreMenu label={tr("Highlight Actions")} className={cn("mt-1 border-0 bg-transparent [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11")}>
            <DropdownItem onSelect={() => onNote(h)}>{tr("Add to My Notes")}</DropdownItem>
            {COLOURS.filter((c) => c.key !== h.colour).map((c) => (
              <DropdownItem key={c.key} onSelect={() => onColour(h, c.key)}>{c.mark()}</DropdownItem>
            ))}
            <DropdownSeparator />
            <DropdownItem destructive onSelect={() => onRemove(h)}>{tr("Remove Highlight")}</DropdownItem>
          </MoreMenu>
        </li>
      ))}
    </ul>
  );
}
