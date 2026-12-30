/**
 * The call, inside the conversation it belongs to (calls audit PR-6; O4).
 *
 * While the caller's conversation is open, this strip at the top of the thread
 * replaces the ring card, so there is only ever one Answer button; once
 * answered it becomes the live-call strip (name, clock, mute, open the call,
 * hang up, whether the call is recorded and the caller's own control for it,
 * and a line when the other side's microphone is muted), and the docked bar
 * steps aside. "Open the call" shows the full
 * call screen (quality, noise filter, the sound); while it is open
 * the strip steps aside in turn, so End call is never on screen twice
 * (call-view.ts). It sits in the thread's layout flow.
 */
import * as React from "react";
import { tr, tv } from "@/lib/i18n";
import { Button } from "@/components/ui/button";
import { PhoneIcon, PhoneDownIcon, MicIcon, MicOffIcon, ExpandIcon } from "@/components/ui/icons";
import { useCall, answer, chooseRecording, decline, hangup, setMuted } from "./call-session";
import { HoldLine, OtherCallLines } from "./call-beside";
import {
  AnswerProblem, KeepScreenOnNote, PeerMutedLine, ReconnectingLine, RecordingChoice, RecordingNotice,
} from "./call-parts";
import { fmtClock, ringingFor, RING_WINDOW_S, showsRecordingNotice } from "./call-time";
import { useCallView, setCallView, stripOnScreen } from "./call-view";

/** The strip for `groupId`'s call, or nothing when no call is on it. */
export function ThreadCallStrip({ groupId }: { groupId: string | null | undefined }) {
  const call = useCall();
  const live = !!groupId && call.call?.group_id === groupId
    && call.phase !== "idle" && call.phase !== "ended";
  const view = useCallView();
  React.useLayoutEffect(() => (groupId ? stripOnScreen(groupId) : undefined), [groupId]);
  if (!live) return null;
  const who = call.peerName || tr("Someone");

  if (call.phase === "incoming") {
    return (
      <section
        aria-label={tv("Incoming call from {{name}}", { name: who })}
        data-call-surface="thread-ring"
        className="flex flex-col gap-2 border-b border-border bg-card px-4 py-3"
      >
        <div className="flex flex-wrap items-center gap-2">
          <p className="min-w-0 flex-1 text-sm">
            <span className="font-semibold">{who}</span>{" "}
            <span className="text-muted-foreground">
              {tr("is calling")} · {tv("ringing {{time}}", { time: ringingFor(RING_WINDOW_S - call.ringSecondsLeft) })}
            </span>
          </p>
          {/* @access:open declining a call that is ringing YOU: POST /calls/:id/decline needs only Calls view, and the ring reaches only someone who holds it. */}
          <Button variant="destructive" size="sm" onClick={() => void decline()} icon={<PhoneDownIcon width={14} height={14} />}>
            {tr("Decline")}
          </Button>
          <Button variant="confirm" size="sm" onClick={() => void answer()} icon={<PhoneIcon width={14} height={14} />}>
            {tr("Answer")}
          </Button>
        </div>
        <AnswerProblem text={call.answerError} />
        <RecordingNotice recorded={call.recordingEnabled} />
      </section>
    );
  }

  // The full call screen is open: it carries the controls.
  if (view === "full") return null;
  const status = call.phase === "in_call"
    ? fmtClock(call.elapsedS)
    : call.phase === "connecting" ? tr("Connecting…") : call.peerBusy ? tr("On another call…") : tr("Calling…");
  return (
    <section
      aria-label={tv("Voice call with {{name}}", { name: who })}
      data-call-surface="thread-live"
      className="flex flex-col border-b border-border bg-card px-4 py-2"
    >
      <div className="flex items-center gap-2">
        <p className="min-w-0 flex-1 truncate text-sm">
          <span className="font-semibold">{who}</span>{" "}
          <span className="font-mono tabular-nums text-muted-foreground">{status}</span>
        </p>
        {call.phase === "in_call" && (
          <Button variant="ghost" size="icon" className="h-8 w-8" onClick={() => setMuted(!call.muted)}
            aria-pressed={call.muted} aria-label={call.muted ? tr("Unmute") : tr("Mute")} icon={null}>
            {call.muted ? <MicOffIcon width={15} height={15} /> : <MicIcon width={15} height={15} />}
          </Button>
        )}
        <Button variant="ghost" size="icon" className="h-8 w-8" onClick={() => setCallView("full")}
          aria-label={tr("Open the Call")} icon={null}>
          <ExpandIcon width={15} height={15} />
        </Button>
        <Button variant="destructive" size="sm" onClick={() => void hangup()} icon={<PhoneDownIcon width={14} height={14} />}>
          {tr("End Call")}
        </Button>
      </div>
      {showsRecordingNotice(call.phase, call.recordingChoice) && (
        <RecordingNotice recorded={call.recordingEnabled} started={call.recordingStarted} />
      )}
      <RecordingChoice
        phase={call.phase}
        choice={call.recordingChoice}
        recorded={call.recordingEnabled}
        busy={call.recordingBusy}
        problem={call.recordingProblem}
        onChoose={(on) => void chooseRecording(on)}
        className="mt-1"
      />
      {/* Under the row, in the flow: the other side's microphone. The name is
          on the row above, so the short form is enough. */}
      <PeerMutedLine muted={call.peerMuted === true && call.phase === "in_call"} />
      <ReconnectingLine on={call.phase === "in_call" && call.recovering && !call.hold} />
      <HoldLine hold={call.phase === "in_call" ? call.hold : null} name={call.peerName} needsTap={call.micNeedsTap} />
      <OtherCallLines />
      <KeepScreenOnNote />
    </section>
  );
}
