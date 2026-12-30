/**
 * What goes on beside the talking (owner, 29/12/2026, points 17 to 19): the
 * call is on hold, somebody else is calling, another call of mine is on hold.
 * Quiet lines, in the flow of every call surface (the screen, the docked bar,
 * the strip in the conversation), each with its one action.
 *
 * The live regions are always in the tree and only their content comes and
 * goes, which is what makes a screen reader say the sentence when it appears.
 * The time of a hold is a `timer`, so it is not read out every second.
 */
import * as React from "react";
import { tr, tv } from "@/lib/i18n";
import { cn } from "@/lib/cn";
import { Button } from "@/components/ui/button";
import { Tooltip } from "@/components/ui/tooltip";
import { PhoneIcon, PauseIcon, SwapCallsIcon } from "@/components/ui/icons";
import { useCall, holdAndAnswer, switchCalls, takeMicrophoneBack, type SessionState } from "./call-session";
import { CalledMeanwhileLine, RecordingNotice } from "./call-parts";
import { fmtClock } from "./call-time";

/** Seconds since `at` (this device's clock), counted while it is shown. */
function useSecondsSince(at: number): number {
  const [now, setNow] = React.useState(Date.now);
  React.useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(t);
  }, []);
  return Math.max(0, Math.floor((now - at) / 1_000));
}

function HoldTime({ since }: { since: number }) {
  const s = useSecondsSince(since);
  return <span role="timer" aria-label={tr("Time on hold")} className="flex-none font-mono tabular-nums">{fmtClock(s)}</span>;
}

/**
 * The call is on hold: who is away, and for how long.
 *
 * `private`: on the lock screen, where nobody is named. When it is this device
 * that lost its microphone there is a button only if the phone insists on a tap
 * (`needsTap`): in every other case it comes back by itself.
 */
export function HoldLine({ hold, name, needsTap = false, isPrivate = false, className }: {
  hold: SessionState["hold"] | undefined;
  name?: string | null;
  needsTap?: boolean;
  isPrivate?: boolean;
  className?: string;
}) {
  const words = !hold ? null
    : hold.me ? tr("On hold: this device has stopped the microphone")
      : isPrivate ? tr("On hold")
        : name ? tv("{{name}} is busy", { name }) : tr("The other person is busy");
  return (
    <div data-call-hold={hold ? (hold.me ? "me" : "them") : "false"} className={cn("min-w-0 text-sm text-foreground", className)}>
      <p aria-live="polite" className="min-w-0">
        {words && (
          <span className="mt-1 inline-flex max-w-full items-start gap-1.5">
            <PauseIcon width={12} height={12} aria-hidden className="mt-1 flex-none" />
            <span className="min-w-0 break-words">{words}</span>
            {hold && <HoldTime since={hold.since} />}
          </span>
        )}
      </p>
      {hold?.me && needsTap && (
        <Button size="sm" className="mt-2" onClick={() => void takeMicrophoneBack()} icon={null}>
          {tr("Turn the Microphone On")}
        </Button>
      )}
    </div>
  );
}

/** One of the lines about another call: what it is, and the thing to do. */
function OtherCall({ kind, icon, text, children }: {
  kind: string; icon: React.ReactNode; text: string | null; children?: React.ReactNode;
}) {
  return (
    <div data-call-other={text ? kind : "false"} className={cn("flex min-w-0 items-center gap-2 text-sm text-foreground", text && "mt-1.5")}>
      <p aria-live="polite" className="min-w-0 flex-1">
        {text && (
          <span className="flex items-start gap-1.5">
            <span aria-hidden className="mt-1 flex-none">{icon}</span>
            <span className="min-w-0 break-words">{text}</span>
          </span>
        )}
      </p>
      {text && children}
    </div>
  );
}

/** The lines about my other calls, on every surface that shows this one. */
export function OtherCallLines({ className }: { className?: string }) {
  const { phase, waitingCaller, parked, calledMeanwhile, switching } = useCall();
  const live = phase === "in_call";
  const waiting = live && !parked ? waitingCaller : null;
  return (
    <div className={cn("flex min-w-0 flex-col", className)}>
      <OtherCall
        kind="waiting"
        icon={<PhoneIcon width={12} height={12} />}
        text={!waiting ? null : waiting.name ? tv("{{name}} is calling", { name: waiting.name }) : tr("Someone is calling")}
      >
        {/* @access:open answering a call that reached YOU: POST /calls/:id/accept needs only Calls view, and the ring reaches only someone who holds it. */}
        <Button variant="confirm" size="sm" className="flex-none" disabled={switching} onClick={() => void holdAndAnswer()} icon={null}>
          {tr("Hold and Answer")}
        </Button>
      </OtherCall>
      {/* Read before the answer, like any other ring (G0). */}
      {waiting && <RecordingNotice recorded={waiting.recorded} theirs className="pl-[18px]" />}
      <OtherCall
        kind="held"
        icon={<PauseIcon width={12} height={12} />}
        text={!parked ? null : parked.name ? tv("{{name}} is on hold", { name: parked.name }) : tr("Your other call is on hold")}
      >
        {live && (
          <Tooltip content={tr("Switch Calls")}>
            <Button variant="ghost" size="icon" className="h-9 w-9 flex-none" disabled={switching} onClick={() => void switchCalls()} icon={null}
              aria-label={parked?.name ? tv("Switch to {{name}}", { name: parked.name }) : tr("Switch Calls")}>
              <SwapCallsIcon width={16} height={16} />
            </Button>
          </Tooltip>
        )}
      </OtherCall>
      <CalledMeanwhileLine called={calledMeanwhile} />
    </div>
  );
}
