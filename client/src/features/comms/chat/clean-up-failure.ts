import { ApiError } from "@/lib/api-client";
import { reportFailure } from "@/lib/fault-capture";
import { tr } from "@/lib/i18n";

function reason(e: unknown): string {
  switch (e instanceof ApiError ? e.code : "") {
    case "AI_BUDGET_USED_UP":
      return tr("This month's AI budget is used up.");
    case "RATE_LIMITED":
      return tr("You have cleaned up many messages in the last minute.");
    case "CLEAN_UP_UNSAFE":
      return tr("The clean-up would have changed what your message says.");
    default:
      return tr("The clean-up did not work.");
  }
}

/** What a person reads when a clean-up failed: why, and that nothing went out. */
export function cleanUpFailure(e: unknown, editing: boolean): string {
  reportFailure(e, { where: "chat clean-up" });
  const rest = editing
    ? tr("Nothing was saved: your words are still in the box, and Save still works.")
    : tr("Nothing was sent: your words are still in the box, and Send still works.");
  return `${reason(e)} ${rest}`;
}
