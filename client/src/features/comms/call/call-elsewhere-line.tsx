/**
 * A call of mine that this device does not hold: another device's, or one that
 * an earlier page here left behind. A line, not a call screen, whatever else
 * this tab is doing: until that call is over nobody can reach me and I can reach
 * nobody (field note FN-5).
 *
 * IT COVERS NOTHING. The call may well be on the phone in my hand while I work
 * here, so the line has a row of its own under the title bar (app-shell.tsx) and
 * the page moves down for it. Floating at the foot of the screen, it lay on the
 * message box and on every form's Save. `floating` is for the one moment that
 * row cannot be seen: while this device's own call screen covers the page.
 */
import { tr, tv } from "@/lib/i18n";
import { cn } from "@/lib/cn";
import { Button } from "@/components/ui/button";
import { PhoneDownIcon } from "@/components/ui/icons";
import { useCall, endElsewhere } from "./call-session";

export function CallElsewhereLine({ floating = false }: { floating?: boolean }) {
  const { elsewhere, phase } = useCall();
  const ownCall = phase === "dialing" || phase === "outgoing" || phase === "connecting" || phase === "in_call";
  if (!elsewhere || ownCall !== floating) return null;
  return (
    <div
      role="status"
      data-call-surface="elsewhere"
      className={cn(
        "flex items-center gap-3 border-border bg-card text-foreground",
        floating
          ? "fixed left-1/2 top-3 z-[72] w-[92vw] max-w-md -translate-x-1/2 rounded-lg border p-3 shadow-[var(--shadow-l)] motion-safe:animate-fade-in"
          : "flex-none justify-center border-b px-4 py-1.5",
      )}
    >
      <p className={cn("min-w-0 text-sm", floating && "flex-1")}>
        {elsewhere.peerName
          ? tv("You are on a call with {{name}}, but not on this screen", { name: elsewhere.peerName })
          : tr("You are on a call, but not on this screen")}
      </p>
      <Button variant="destructive" size="sm" className="shrink-0" onClick={() => void endElsewhere()} icon={<PhoneDownIcon width={14} height={14} />}>
        {tr("End Call")}
      </Button>
    </div>
  );
}
