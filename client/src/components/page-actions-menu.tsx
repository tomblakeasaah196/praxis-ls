/**
 * The `⋮` a list page carries in its header for everything that is not the one
 * main button and not the settings gear.
 *
 * WHY. The Clients header held four controls in one row: To review, Import,
 * Settings and New client. On a 390px phone they overflowed the right edge
 * (reported 14 Dec 2026). The page's job is one thing: add a record. The
 * settings gear is `<PageSettingsButton>`. What is left (an import, a queue to
 * work through) is used now and then, so it sits behind a disclosure: a page
 * header is the main button, the gear and this menu, and nothing wraps.
 *
 * A COUNT DOES NOT HIDE. An item can carry `count`, the number of things waiting
 * on the reader ("To review" is client uploads staff have not answered). The
 * count shows inside the item AND as a badge on the `⋮`, drawn the way the
 * notification bell draws its own, so a queue with something in it is visible
 * from the page without opening anything. The badge is `aria-hidden`: the
 * trigger's accessible name carries the same number in words.
 *
 * NOTHING TO OFFER, NOTHING DRAWN. Each item is already filtered by the caller
 * for the reader's grant (pass `false`/`null` for one they lack). When none is
 * left the menu is not drawn at all, rather than an empty `⋮`.
 *
 * It is `<DropdownMenu>` with the trigger filled in, so the keyboard, focus
 * return and `role="menu"` come from Radix (see `dropdown-menu.tsx`). The
 * trigger is 36px square like `<PageSettingsButton>` beside it.
 *
 * @example
 * <PageActionsMenu
 *   items={[
 *     queueOpen && { key: "review", label: tr("To review"), count: waiting, onSelect: openQueue },
 *     canImport && { key: "import", label: tr("Import"), onSelect: goToImport },
 *   ]}
 * />
 */
import { Button } from "@/components/ui/button";
import { DropdownItem, DropdownMenu } from "@/components/ui/dropdown-menu";
import { MoreVerticalIcon } from "@/components/ui/icons";
import { Pill } from "@/components/ui/pill";
import { tr, tv } from "@/lib/i18n";

export type PageMenuItem = {
  key: string;
  label: string;
  onSelect: () => void;
  /** How many things are waiting on the reader. Shown in the item and on the `⋮`. */
  count?: number;
};

export function PageActionsMenu({
  items,
  label,
}: {
  /** Falsy entries are skipped, so a grant check can sit inline. */
  items: ReadonlyArray<PageMenuItem | false | null | undefined>;
  /** The accessible name of the trigger. Defaults to "More Actions". */
  label?: string;
}) {
  const shown = items.filter((i): i is PageMenuItem => !!i);
  if (shown.length === 0) return null;

  const name = label ?? tr("More Actions");
  const waiting = shown.reduce((n, i) => n + Math.max(0, i.count ?? 0), 0);

  return (
    <DropdownMenu
      label={name}
      trigger={
        <Button
          variant="outline"
          size="icon"
          className="relative h-9 w-9"
          icon={null}
          aria-label={waiting > 0 ? tv("{{label}}, {{count}} waiting", { label: name, count: waiting }) : name}
        >
          <MoreVerticalIcon width={18} height={18} aria-hidden="true" />
          {waiting > 0 && (
            <span
              aria-hidden
              className="absolute -right-1.5 -top-1.5 grid h-4 min-w-[16px] place-items-center rounded-full bg-primary px-1 text-[9px] font-bold leading-none text-primary-foreground"
            >
              {waiting > 99 ? "99+" : waiting}
            </span>
          )}
        </Button>
      }
    >
      {shown.map((item) => (
        <DropdownItem key={item.key} onSelect={item.onSelect}>
          <span className="min-w-0 flex-1 truncate">{item.label}</span>
          {item.count ? <Pill tone="blue">{String(item.count)}</Pill> : null}
        </DropdownItem>
      ))}
    </DropdownMenu>
  );
}
