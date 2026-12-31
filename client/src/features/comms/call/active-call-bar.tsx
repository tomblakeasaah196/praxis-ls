/**
 * The docked in-call bar (calls audit PR-6; O4, F4).
 *
 * What a minimised call opens into (docked-call.tsx): the person, the clock, whether the call is
 * recorded, whether their microphone is muted, mute, open the conversation, expand, hang up. It lives
 * in the app shell (comms-live), so it survives navigation and the call keeps
 * running while the person works.
 * Solid and token-coloured: bottom right on a desktop, and on a phone above its
 * menu and above the buttons at the foot of a form.
 *
 * A group's bar is the same one (`group`), with its conversation for a name, how
 * many are on it, and Leave instead of End Call: the others go on.
 */
import * as React from "react";
import { tr, trc, tv } from "@/lib/i18n";
import { cn } from "@/lib/cn";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { PhoneDownIcon, MicIcon, MicOffIcon, ExpandIcon, MinimizeIcon } from "@/components/ui/icons";
import { useToastFloor } from "@/lib/toast-floor";
import type { CallScreen } from "@/lib/smartcomm-api";
import type { Phase, SessionState } from "./call-session";
import { callGround } from "./call-ground";
import { HoldLine, OtherCallLines } from "./call-beside";
import { KeepScreenOnNote, PeerMutedLine, ReconnectingLine, RecordingNotice } from "./call-parts";
import { fmtClock } from "./call-time";
import { GroupNote } from "./group-lines";
import { peopleWords } from "./group-view";

type Props = {
  /** The company's call screen, so a minimised call still looks like the call. */
  design: CallScreen;
  name: string | null;
  photo?: string | null;
  phase: Exclude<Phase, "idle" | "incoming" | "ended">;
  elapsedS: number;
  muted: boolean;
  /** The other side's microphone is muted (`call:mute`). */
  peerMuted?: boolean;
  hold?: SessionState["hold"];
  /** Media dropped and is being recovered. */
  recovering?: boolean;
  micNeedsTap?: boolean;
  /** The person called is on another call: this one waits for them. */
  peerBusy?: boolean;
  /** Null while nobody knows yet (a group, on the way in). */
  recordingEnabled?: boolean | null;
  recordingStarted?: boolean;
  onMute: () => void;
  onHangup: () => void;
  onExpand: () => void;
  /** Back to the round button. Not there while something in the bar needs this person. */
  onSmaller?: () => void;
  /** It was opened from the round button: the keyboard goes on in it. */
  takeFocus?: boolean;
  /** Open the call's conversation (hidden when it is already open). */
  onOpenConversation?: () => void;
  /** A group call: how many people are on it, whether the host holds the
   *  microphones, and what is said under the row. */
  group?: { people: number; status: string; held?: boolean; note?: string | null; beside?: React.ReactNode };
  /** A screen that is shared in a call of two (pair-show-here.tsx). */
  shared?: React.ReactNode;
};

export function ActiveCallBar({
  design, name, photo, phase, elapsedS, muted, peerMuted = false, hold = null, recovering = false, micNeedsTap = false, peerBusy = false,
  recordingEnabled = false, recordingStarted = false,
  onMute, onHangup, onExpand, onSmaller, takeFocus = false, onOpenConversation, group, shared,
}: Props) {
  const box = React.useRef<HTMLElement>(null);
  useToastFloor(box);
  React.useEffect(() => {
    if (takeFocus) box.current?.focus({ preventScroll: true });
  }, [takeFocus]);
  const who = name || (group ? tr("Group Call") : tr("Someone"));
  const status = phase === "in_call"
    ? fmtClock(elapsedS)
    : phase === "connecting" ? tr("Connecting…") : peerBusy ? tr("On another call…") : tr("Calling…");
  return (
    <section
      ref={box}
      tabIndex={-1}
      aria-label={group ? tv("Group call, {{name}}", { name: who }) : tv("Voice call with {{name}}", { name: who })}
      data-call-surface="bar"
      className={cn(
        "fixed inset-x-2 bottom-[max(calc(5rem+env(safe-area-inset-bottom)),var(--fab-floor,0px))] z-[66] flex flex-col rounded-2xl border border-border px-3 py-2 text-foreground shadow-[var(--shadow-l)] focus:outline-none md:inset-x-auto md:bottom-4 md:right-4 md:w-[420px]",
        // A conversation's name is longer than a person's.
        group && "md:w-[480px]",
        callGround(design),
      )}
    >
      <div className="flex items-center gap-2">
        <Avatar name={who} src={photo} className="bg-accent" />
        <button
          type="button"
          onClick={onExpand}
          className="min-w-0 flex-1 rounded-md text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          aria-label={tr("Open the Call")}
        >
          <span className="block truncate text-sm font-semibold">{who}</span>
          <span className="block truncate text-xs text-muted-foreground">
            <span className="font-mono tabular-nums">{group ? group.status : status}</span>
            {!!group?.people && ` · ${peopleWords(group.people)}`}
          </span>
        </button>
        {phase === "in_call" && (
          <Button variant="ghost" size="icon" className="h-9 w-9" onClick={onMute} disabled={group?.held} aria-pressed={muted}
            aria-label={muted ? tr("Unmute") : tr("Mute")} icon={null}>
            {muted ? <MicOffIcon width={16} height={16} /> : <MicIcon width={16} height={16} />}
          </Button>
        )}
        {onOpenConversation && (
          <Button variant="ghost" size="sm" onClick={onOpenConversation} icon={null} className="hidden sm:inline-flex">
            {tr("Conversation")}
          </Button>
        )}
        {onSmaller && (
          <Button variant="ghost" size="icon" className="h-9 w-9" onClick={onSmaller} aria-label={tr("Make Smaller")} icon={null}>
            <MinimizeIcon width={16} height={16} />
          </Button>
        )}
        <Button variant="ghost" size="icon" className="h-9 w-9" onClick={onExpand} aria-label={tr("Open the Call")} icon={null}>
          <ExpandIcon width={16} height={16} />
        </Button>
        <Button variant="destructive" size="icon" className="h-9 w-9" onClick={onHangup} aria-label={group ? trc("Leave", "call") : tr("End Call")} icon={null}>
          <PhoneDownIcon width={16} height={16} />
        </Button>
      </div>
      {/* In words, like everywhere a call shows (G0). Turning it on is on the call
          screen, one press away. */}
      {phase !== "dialing" && recordingEnabled !== null && <RecordingNotice group={!!group} recorded={recordingEnabled} started={recordingStarted} className="mt-1" />}
      <ReconnectingLine on={phase === "in_call" && recovering && !hold} />
      {group ? (
        <>
          <GroupNote text={group.note} />
          {group.beside}
        </>
      ) : (
        <>
          <HoldLine hold={phase === "in_call" ? hold : null} name={name} needsTap={micNeedsTap} />
          {shared}
          <OtherCallLines />
        </>
      )}
      <KeepScreenOnNote />
      {/* A row of its own under the controls, the full width of the bar: next
          to them the sentence lost its last word, and "muted" is the word. It
          is outside the button, whose aria-label would swallow it. The name is
          on the row above, so the short form is enough. */}
      <PeerMutedLine muted={peerMuted && phase === "in_call"} />
    </section>
  );
}
