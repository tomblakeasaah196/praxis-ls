/**
 * What an email held back, and the button that shows it.
 *
 * Named and counted. "Images blocked" with no number reads as a setting; "3
 * images" reads as a message that has something in it. The way to see them is a
 * real button, not underlined small print: at the demo of 3 Dec 2026 a
 * signature hidden behind the old link read as a broken email (B-12).
 */
import * as React from "react";
import { tr } from "@/lib/i18n";
import { Button } from "@/components/ui/button";
import { ImageIcon } from "@/components/ui/icons";

export function ImagesHeld({
  count,
  unverified = false,
  onShow,
  note,
  children,
}: {
  count: number;
  /** The sender failed verification. */
  unverified?: boolean;
  onShow: () => void;
  note?: string;
  children?: React.ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-md border border-border bg-muted px-3 py-2 text-sm text-muted-foreground">
      <span className="min-w-0 flex-1">
        {unverified
          ? tr("Images are held back: this sender could not be verified.")
          : count === 1
            ? tr("One image was not loaded. Remote images can tell the sender you opened this.")
            : `${count} ${tr("images were not loaded. Remote images can tell the sender you opened this.")}`}
        {note ? <span className="block">{note}</span> : null}
      </span>
      <span className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" icon={<ImageIcon width={16} height={16} />} onClick={onShow}>
          {tr("Show Images")}
        </Button>
        {children}
      </span>
    </div>
  );
}
