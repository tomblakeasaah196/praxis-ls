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
 *
 * Continue Here brings the call to this device with one tap, and the other one
 * lets go (point 15). It is also the way back when this device could not take
 * the call up by itself, and `problem` then says why.
 */
import { tr, trc, tv } from "@/lib/i18n";
import { cn } from "@/lib/cn";
import { Button } from "@/components/ui/button";
import { Tooltip } from "@/components/ui/tooltip";
import { PhoneDownIcon, PhoneHereIcon } from "@/components/ui/icons";
import { useCall, continueHere, endElsewhere } from "./call-session";
import { groupIsHere } from "./group-here";
import { joinGroup, leaveElsewhere, useGroupPart } from "./group-session";

export function CallElsewhereLine({ floating = false }: { floating?: boolean }) {
  const { elsewhere, phase } = useCall();
  // Not while its card says that this device was cut off from it, with the same way back.
  const group = useGroupPart((s) => (s.elsewhere?.callId === s.cut?.callId ? null : s.elsewhere));
  const onGroup = useGroupPart(groupIsHere);
  const ownCall = onGroup || phase === "dialing" || phase === "outgoing" || phase === "connecting" || phase === "in_call";
  if (ownCall !== floating) return null;
  if (elsewhere) {
    const { peerName: name } = elsewhere;
    return (
      <Line
        floating={floating}
        text={name ? tv("You are on a call with {{name}}, but not on this screen", { name }) : tr("You are on a call, but not on this screen")}
        problem={elsewhere.problem}
        here={name ? tv("Continue the call with {{name}} here", { name }) : tr("Continue Here")}
        onHere={!ownCall && elsewhere.status === "in_call" ? () => void continueHere() : undefined}
        end={tr("End Call")}
        onEnd={() => void endElsewhere()}
      />
    );
  }
  if (group) {
    const { name, callId, groupId } = group;
    return (
      <Line
        floating={floating}
        text={name ? tv("You are on the call in {{name}}, but not on this screen", { name }) : tr("You are on a group call, but not on this screen")}
        problem={group.problem}
        here={name ? tv("Continue the call in {{name}} here", { name }) : tr("Continue Here")}
        onHere={!ownCall ? () => void joinGroup(callId, groupId) : undefined}
        end={trc("Leave", "call")}
        onEnd={() => void leaveElsewhere()}
      />
    );
  }
  return null;
}

function Line({ floating, text, problem, here, onHere, end, onEnd }: {
  floating: boolean; text: string; problem?: string | null;
  /** What Continue Here says to somebody who cannot see where it stands. */
  here: string;
  onHere?: () => void;
  end: string;
  onEnd: () => void;
}) {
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
        {text}
        {problem && <span className="block text-xs text-warn">{problem}</span>}
      </p>
      {onHere && (
        <Tooltip content={tr("Continue Here")} side="bottom">
          {/* @access:open a call this person is on already: it only moves to this device. */}
          <Button variant="outline" size="icon" className="h-9 w-9 shrink-0" onClick={onHere} icon={null} aria-label={here}>
            <PhoneHereIcon width={16} height={16} />
          </Button>
        </Tooltip>
      )}
      <Button variant="destructive" size="sm" className="shrink-0" onClick={onEnd} icon={<PhoneDownIcon width={14} height={14} />}>
        {end}
      </Button>
    </div>
  );
}
