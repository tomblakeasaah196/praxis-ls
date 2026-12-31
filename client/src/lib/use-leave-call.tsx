/**
 * For what a person presses that reloads the page: on a call, ask first, because
 * a reload ends it (owner, 29/12/2026).
 *
 *   const [leaveCall, leaveCallDialog] = useLeaveCall();
 *   <Button onClick={() => void leaveCall(() => window.location.reload())}>…
 *   {leaveCallDialog}
 *
 * Not on a call, it goes straight through. Agreed to, the call is ended and the
 * last piece of its recording goes up before the page does. A reload that
 * nobody pressed waits for the end of the call instead (`activity.afterCall`).
 */
import * as React from "react";
import { useConfirm } from "@/components/ui/use-confirm";
import { tr } from "@/lib/i18n";
import { endCallHere, onCallHere } from "@/lib/live-call";

export function useLeaveCall(): [(then: () => void) => Promise<void>, React.ReactNode] {
  const [confirm, dialog] = useConfirm();
  const leave = React.useCallback(async (then: () => void) => {
    if (onCallHere()) {
      const ok = await confirm({
        title: tr("Reload and end the call?"),
        body: tr("You are on a call. Reloading this page ends it."),
        confirmLabel: tr("End Call and Reload"),
        cancelLabel: tr("Keep Talking"),
        destructive: true,
      });
      if (!ok) return;
      await endCallHere();
    }
    then();
  }, [confirm]);
  return [leave, dialog];
}
