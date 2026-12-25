/**
 * The one Filter control above the conversation list.
 *
 * All Mail, Unread, Flagged, Mentioned and With Attachments: Outlook's five, as
 * agreed with the tenant on 22/12/2026 (MAI-02). They used to be rows of the
 * folder rail under a "Views" header. None of them is a place: each narrows a list. So they are
 * one menu here, they narrow the folder that is OPEN, and a single choice is on
 * at a time. Labels were a group here too, and left Mail on 09/12/2026 (audit
 * M7): nothing made one and none could be taken off.
 *
 * ── THE BUTTON SAYS WHAT IS ON ──────────────────────────────────────────────
 *
 * "Filter" when nothing is, the filter's own name when something is. A filter
 * that is on and not named is how somebody concludes mail has gone missing.
 * Changing folder clears it for the same reason (see `FolderRail`).
 *
 * VIP is not offered. The ◆ on the row stays, and `listThreads` still orders
 * VIP first, so the conversations are already at the top of the list they are
 * in; a lane of their own was a fourth filter for something the order does.
 */
import { cn } from "@/lib/cn";
import {
  DropdownMenu,
  DropdownRadioGroup,
  DropdownRadioItem,
} from "@/components/ui/dropdown-menu";
import { FilterIcon } from "@/components/ui/icons";
import { tr, trc, tv } from "@/lib/i18n";
import type { ThreadView } from "./folder-rail";

export type ThreadFilterValue = { view?: ThreadView };

const VIEWS: { key: NonNullable<ThreadFilterValue["view"]>; label: string }[] = [
  { key: "UNREAD", label: "Unread" },
  { key: "STARRED", label: "Flagged" },
  { key: "MENTIONED", label: "Mentioned" },
  { key: "ATTACHMENT", label: "With Attachments" },
];

/** One string per choice, because a radio group has one value. */
const encode = (v: ThreadFilterValue) => v.view || "ALL";
const decode = (raw: string): ThreadFilterValue => {
  const view = VIEWS.find((v) => v.key === raw);
  return view ? { view: view.key } : {};
};

export function ThreadFilter({
  value,
  onChange,
  className,
}: {
  value: ThreadFilterValue;
  onChange: (next: ThreadFilterValue) => void;
  className?: string;
}) {
  const active = value.view
    ? trc(VIEWS.find((v) => v.key === value.view)?.label || value.view, "mail")
    : null;

  return (
    <DropdownMenu
      label={tr("Filter conversations")}
      align="end"
      trigger={
        <button
          type="button"
          className={cn(
            "inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium transition-colors",
            "hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
            active
              ? "index-row-open border-primary text-accent-foreground"
              : "border-border text-muted-foreground",
            className,
          )}
        >
          <FilterIcon width={14} height={14} />
          <span>{active ? tv("Filter: {{view}}", { view: active }) : tr("Filter")}</span>
        </button>
      }
    >
      <DropdownRadioGroup value={encode(value)} onValueChange={(raw) => onChange(decode(raw))}>
        <DropdownRadioItem value="ALL">{tr("All Mail")}</DropdownRadioItem>
        {VIEWS.map((v) => (
          <DropdownRadioItem key={v.key} value={v.key}>
            {trc(v.label, "mail")}
          </DropdownRadioItem>
        ))}
      </DropdownRadioGroup>
    </DropdownMenu>
  );
}
