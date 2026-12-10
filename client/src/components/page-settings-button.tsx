/**
 * The settings button a list page carries beside its main action (SET-08,
 * SET-09, owner decisions of 10/12/2026): a square icon button with a tooltip
 * that opens the page's own settings dialog.
 *
 * A setting that governs one page lives on that page, not in Settings: the
 * Quotations page keeps the default margin, the Leads page keeps who a website
 * lead goes to. The caller decides who sees it (`can("approve") && …`); this
 * only draws it, named for a screen reader by the same words the tooltip
 * shows.
 */
import { Button } from "@/components/ui/button";
import { Tooltip } from "@/components/ui/tooltip";
import { SettingsIcon } from "@/app/layout/nav-icons";

export function PageSettingsButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <Tooltip content={label}>
      <Button variant="outline" size="icon" className="h-9 w-9" aria-label={label} icon={null} onClick={onClick}>
        <SettingsIcon width={16} height={16} aria-hidden="true" />
      </Button>
    </Tooltip>
  );
}
