import * as React from "react";
import { Popover } from "@/components/ui/popover";
import { PickerPanel } from "@/components/ui/emoji-picker";
import {
  PlusIcon,
  UploadIcon,
  HashIcon,
} from "@/components/ui/icons";
import { Button } from "@/components/ui/button";
import { tr } from "@/lib/i18n";
import { useCan } from "@/lib/route-access";
import type { ErpCard } from "@/lib/smartcomm-api";
import { ErpPicker } from "./erp-picker";

/**
 * The composer's + menu: three things to add to a message.
 *
 * It held five. Templates / Quick Phrases and Schedule Message left with the
 * chat clean-up of 17 Nov 2026, when the tenant was asked which of the tools
 * people use and kept voice notes and Attach Record. Emoji and Attach File are
 * what a chat cannot do without.
 */
export function ComposerActions({
  disabled,
  onEmoji,
  onFile,
  onRecord,
}: {
  disabled?: boolean;
  onEmoji: (glyph: string) => void;
  onFile: () => void;
  /** Omitted in a conversation that takes no record cards (an auditor's, SET-19). */
  onRecord?: (card: ErpCard) => void;
}) {
  const [open, setOpen] = React.useState(false);
  const [panel, setPanel] = React.useState("menu");
  // Everything here ends in a posted message or an uploaded file, both
  // `create` on MOD-64T.
  const can = useCan("MOD-64T");
  if (!can("create")) return null;
  const close = () => setOpen(false);
  const itemClass =
    "flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-sm text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) setPanel("menu");
      }}
      label={tr("Message tools")}
      side="top"
      align="start"
      className="max-h-[min(32rem,var(--radix-popover-content-available-height))] w-80 max-w-[calc(100vw-2rem)] overflow-y-auto"
      trigger={
        <button
          type="button"
          disabled={disabled}
          aria-label={tr("Add to Message")}
          title={tr("Add to Message")}
          className="grid h-10 w-10 shrink-0 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-primary/10 hover:text-primary-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
        >
          <PlusIcon width={20} height={20} />
        </button>
      }
    >
      {panel !== "menu" && (
        <div className="border-b border-border px-2 py-1">
          <Button size="sm" variant="ghost" onClick={() => setPanel("menu")}>
            {tr("Back to Tools")}
          </Button>
        </div>
      )}
      {panel === "menu" && (
        <div className="p-1.5">
          <button
            type="button"
            className={itemClass}
            onClick={() => setPanel("emoji")}
          >
            <svg
              width="18"
              height="18"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.75"
              aria-hidden="true"
            >
              <circle cx="12" cy="12" r="9" />
              <path d="M8 14s1 3 4 3 4-3 4-3M8 9h1m6 0h1" />
            </svg>
            {tr("Insert Emoji")}
          </button>
          <button
            type="button"
            className={itemClass}
            onClick={() => {
              onFile();
              close();
            }}
          >
            <UploadIcon />
            {tr("Attach File")}
          </button>
          {onRecord && (
            <button
              type="button"
              className={itemClass}
              onClick={() => setPanel("record")}
            >
              <HashIcon />
              {tr("Attach Record")}
            </button>
          )}
        </div>
      )}
      {panel === "emoji" && <PickerPanel onPick={onEmoji} />}
      {panel === "record" && onRecord && (
        <div className="p-3">
          <ErpPicker embedded open onClose={close} onPick={onRecord} />
        </div>
      )}
    </Popover>
  );
}
