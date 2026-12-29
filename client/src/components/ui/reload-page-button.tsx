import { Button } from "@/components/ui/button";
import { tr } from "@/lib/i18n";
import { useLeaveCall } from "@/lib/use-leave-call";

/** A screen can break while its reader is on a call, which goes on: ask first. */
export function ReloadPageButton() {
  const [leaveCall, leaveCallDialog] = useLeaveCall();
  return (
    <>
      <Button variant="outline" onClick={() => void leaveCall(() => window.location.reload())}>
        {tr("Reload the page")}
      </Button>
      {leaveCallDialog}
    </>
  );
}
