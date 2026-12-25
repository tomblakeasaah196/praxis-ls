/**
 * A corrected message that waits in the box instead of being sent (owner
 * decision, 25 Dec 2026).
 *
 * The app puts back a link, a number or a name that came back different, and
 * sends. Where it cannot be sure (an amount has gone), the correction is not
 * thrown away and not sent either: it is in the box, with what to look at and
 * one press to have the typed words back.
 */
import { Button } from "@/components/ui/button";
import { tr, tv } from "@/lib/i18n";
import type { CleanUpCheck } from "@/lib/smartcomm-api";

/** More than this is a message to read again, not a list to tick off. */
const MOST = 3;

function toCheck({ kind, value = "" }: CleanUpCheck): string {
  switch (kind) {
    case "number":
      return tv("Check the number: {{value}}.", { value });
    case "link":
      return tv("Check the link: {{value}}", { value });
    case "name":
      return tv("Check the name: {{value}}.", { value });
    case "reference":
      return tv("Check the reference: {{value}}.", { value });
    default:
      return tr("Read it again: the wording changed a lot.");
  }
}

export function CleanUpWaitingNote({
  check,
  editing,
  disabled,
  onPutBack,
}: {
  check: CleanUpCheck[];
  editing: boolean;
  disabled: boolean;
  onPutBack: () => void;
}) {
  const lines = [...new Set(check.map(toCheck))];
  const shown = lines.length > MOST ? [tr("Read it again: the wording changed a lot.")] : lines;
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 pb-2" role="alert">
      <p className="min-w-0 flex-1 basis-52 break-words text-xs text-warn">
        <span className="font-medium">
          {tr(editing ? "Corrected, but not saved yet." : "Corrected, but not sent yet.")}
        </span>{" "}
        {shown.join(" ")}
      </p>
      <Button
        type="button"
        size="sm"
        variant="outline"
        icon={null}
        disabled={disabled}
        // Keep the caret in the box, as Send does.
        onMouseDown={(event) => event.preventDefault()}
        onClick={onPutBack}
      >
        {tr("Put Back My Words")}
      </Button>
    </div>
  );
}
