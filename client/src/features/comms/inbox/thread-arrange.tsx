/**
 * Arrange By: the order of the conversation list (MAI-03, 22/12/2026).
 *
 * Date, From, To, Subject and Attachments, in either direction. The order is
 * the server's, so it covers the whole folder and not only what is loaded, and
 * it is remembered per person and per folder: the Inbox by date and Sent by
 * recipient are both ordinary, for the same person.
 *
 * ── A LETTER IS A PLACE IN THE LIST ─────────────────────────────────────────
 *
 * Arranged by a name or a subject, the list can start at a letter: "press B and
 * it goes to B". On a keyboard that is the key itself (inbox/index.tsx); the
 * A-Z menu beside this one is the same thing for a finger, and the place that
 * says which letter the list starts at.
 */
import { cn } from "@/lib/cn";
import {
  DropdownLabel,
  DropdownMenu,
  DropdownRadioGroup,
  DropdownRadioItem,
  DropdownSeparator,
} from "@/components/ui/dropdown-menu";
import { ChevronIcon } from "@/components/ui/icons";
import { Select } from "@/components/ui/modal";
import { tr, trc, tv } from "@/lib/i18n";
import type { MailArrange } from "@/lib/preferences";
import { hasLetters } from "./arrange";

const SORTS: { key: MailArrange["sort"]; label: string; first: MailArrange["dir"] }[] = [
  { key: "date", label: "Date", first: "desc" },
  { key: "from", label: "From", first: "asc" },
  { key: "to", label: "To", first: "asc" },
  { key: "subject", label: "Subject", first: "asc" },
  { key: "attachment", label: "Attachments", first: "desc" },
];

/** Sorting by "From" is sorting by who sent it: the word before an address is another one in French. */
const sortName = (s: (typeof SORTS)[number]) =>
  s.key === "from" ? trc("From", "sort") : s.key === "to" ? trc("To", "sort") : tr(s.label);

/** What each direction is called: a date is not "A to Z". */
const DIRECTIONS: Record<MailArrange["sort"], { asc: string; desc: string }> = {
  date: { desc: "Newest First", asc: "Oldest First" },
  from: { asc: "A to Z", desc: "Z to A" },
  to: { asc: "A to Z", desc: "Z to A" },
  subject: { asc: "A to Z", desc: "Z to A" },
  attachment: { desc: "With Files First", asc: "Without Files First" },
};

const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("");

export function ThreadArrange({
  value,
  onChange,
  letter,
  onLetter,
}: {
  value: MailArrange;
  onChange: (next: MailArrange) => void;
  /** The letter the list starts at; null for its beginning. */
  letter: string | null;
  onLetter: (letter: string | null) => void;
}) {
  const current = SORTS.find((s) => s.key === value.sort) || SORTS[0];
  const ways = DIRECTIONS[current.key];
  const order: MailArrange["dir"][] = [current.first, current.first === "asc" ? "desc" : "asc"];

  return (
    <span className="flex items-center gap-1">
      {hasLetters(value.sort) && (
        <Select
          aria-label={tr("Go to a Letter")}
          title={tr("Go to a letter, or press it on the keyboard")}
          className={cn("h-8 w-16 px-2 text-xs", letter && "border-primary font-semibold text-primary-ink")}
          value={letter || ""}
          onChange={(e) => onLetter(e.target.value || null)}
        >
          <option value="">{"A-Z"}</option>
          {LETTERS.map((l) => (
            <option key={l} value={l}>{l}</option>
          ))}
        </Select>
      )}
      <DropdownMenu
        label={tr("Arrange conversations")}
        align="end"
        trigger={
          <button
            type="button"
            className={cn(
              "inline-flex h-8 shrink-0 items-center gap-1 rounded-md px-2 text-xs font-medium text-muted-foreground transition-colors",
              "hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
            )}
            title={tr(ways[value.dir])}
          >
            <span>{tv("By {{what}}", { what: sortName(current) })}</span>
            <ChevronIcon width={12} height={12} />
          </button>
        }
      >
        <DropdownLabel>{tr("Arrange By")}</DropdownLabel>
        <DropdownRadioGroup
          value={current.key}
          onValueChange={(key) => {
            const next = SORTS.find((s) => s.key === key);
            if (next) onChange({ sort: next.key, dir: next.first });
          }}
        >
          {SORTS.map((s) => (
            <DropdownRadioItem key={s.key} value={s.key}>{sortName(s)}</DropdownRadioItem>
          ))}
        </DropdownRadioGroup>
        <DropdownSeparator />
        <DropdownRadioGroup
          value={value.dir}
          onValueChange={(dir) => onChange({ sort: current.key, dir: dir as MailArrange["dir"] })}
        >
          {order.map((dir) => (
            <DropdownRadioItem key={dir} value={dir}>{tr(ways[dir])}</DropdownRadioItem>
          ))}
        </DropdownRadioGroup>
      </DropdownMenu>
    </span>
  );
}
