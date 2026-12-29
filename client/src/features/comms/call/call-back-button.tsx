/**
 * Call Back: the icon beside a missed or a lost call, in the chat, on the
 * Calls list and on the call's own page (owner, 29/12/2026). An icon with a
 * tooltip, and a spoken label that says whom it calls.
 *
 * Not drawn for a person who may not start a call: the server decides that
 * (`can_dial`), as it does for the phone icon in the conversation's header.
 */
import { tr, tv } from "@/lib/i18n";
import { cn } from "@/lib/cn";
import { Tooltip } from "@/components/ui/tooltip";
import { PhoneIcon } from "@/components/ui/icons";
import { dial } from "./call-session";
import { useCallCapabilities } from "./call-capabilities";

export function CallBackButton({ groupId, name, photo = null, className }: {
  /** The direct conversation the call belongs to: it is what gets dialled. */
  groupId: string;
  name: string | null;
  photo?: string | null;
  className?: string;
}) {
  const canDial = useCallCapabilities()?.can_dial === true;
  if (!canDial) return null;
  return (
    <Tooltip content={tr("Call Back")}>
      <button
        type="button"
        aria-label={name ? tv("Call {{name}} back", { name }) : tr("Call Back")}
        onClick={(e) => {
          // On a list row, the row itself opens the call's record.
          e.stopPropagation();
          void dial(groupId, name, photo);
        }}
        className={cn(
          "tap-44 inline-grid h-7 w-7 shrink-0 place-items-center rounded-full text-primary-ink transition-colors hover:bg-primary/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
          className,
        )}
      >
        <PhoneIcon width={14} height={14} aria-hidden />
      </button>
    </Tooltip>
  );
}
