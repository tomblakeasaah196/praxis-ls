/**
 * The call, on the lock screen (owner, 29/12/2026).
 *
 * Locking Praxis does not end a call: the two people go on talking. The page
 * behind the lock is sealed and the session is over, so the call has a small bar
 * of its own here, with the time, Mute and End Call. It works by the key to this
 * one call (call-session.ts `keys`), never by the session that was just ended.
 *
 * NO NAME. Whoever stands at a locked screen is told that a call is on and
 * whether it is recorded, and nothing about whom it is with. Turning the
 * recording on needs the session, so it waits for the unlock.
 */
import * as React from "react";
import { tr, trc } from "@/lib/i18n";
import { Button } from "@/components/ui/button";
import { PhoneDownIcon, MicIcon, MicOffIcon } from "@/components/ui/icons";
import { endCallInAnyTab } from "@/lib/live-call";
import { useCall, hangup, setMuted } from "./call-session";
import { fmtClock } from "./call-time";
import { HoldLine } from "./call-beside";
import { KeepScreenOnNote, ReconnectingLine, RecordingNotice } from "./call-parts";
import { GroupNote } from "./group-lines";
import { countOn, peopleWords } from "./group-view";
import { groupIsHere, isEntering, noteOf, recordingOf, statusOf } from "./group-here";
import { ShownOnLock } from "./group-show-surfaces";
import { SharedOnLock } from "./pair-show-here";
import { leaveGroup, setGroupMuted, takeGroupMicrophoneBack, useGroupCall, useGroupPart } from "./group-session";

/** The dark ground of the lock screen, whatever the theme. */
const CARD = "call-ground flex w-full max-w-sm flex-col rounded-2xl border border-border bg-background px-3 py-2 text-foreground shadow-[var(--shadow-l)]";

export function LockCallBar() {
  const call = useCall();
  const group = useGroupPart((s) => (groupIsHere(s) ? "on" : s.phase === "ended" && !s.ended?.rang ? "ended" : null));
  if (group === "on") return <GroupOnLock />;
  if (call.phase === "ended" || (group === "ended" && call.phase === "idle")) {
    return <p role="status" className={CARD}>{tr("The call has ended")}</p>;
  }
  if (call.phase === "idle" || call.phase === "incoming") return null;
  const live = call.phase === "in_call";
  return (
    <section aria-label={tr("Voice Call")} data-call-surface="lock" className={CARD}>
      <div className="flex items-center gap-2">
        <p className="min-w-0 flex-1 font-mono text-sm tabular-nums" role={live ? "timer" : "status"}>
          {live ? fmtClock(call.elapsedS) : call.phase === "connecting" ? tr("Connecting…") : tr("Calling…")}
        </p>
        {live && (
          <Button variant="ghost" size="icon" className="h-9 w-9" onClick={() => setMuted(!call.muted)}
            aria-pressed={call.muted} aria-label={call.muted ? tr("Unmute") : tr("Mute")} icon={null}>
            {call.muted ? <MicOffIcon width={16} height={16} /> : <MicIcon width={16} height={16} />}
          </Button>
        )}
        <Button variant="destructive" size="sm" onClick={() => void hangup()} icon={<PhoneDownIcon width={14} height={14} />}>
          {tr("End Call")}
        </Button>
      </div>
      {call.phase !== "dialing" && <RecordingNotice recorded={call.recordingEnabled} started={call.recordingStarted} />}
      <ReconnectingLine on={live && call.recovering && !call.hold} />
      {live && <HoldLine hold={call.hold} needsTap={call.micNeedsTap} isPrivate />}
      {live && <SharedOnLock />}
      <KeepScreenOnNote className="mt-2" />
    </section>
  );
}

/** The group this device is on. What is said of it names nobody (group-session.ts). */
function GroupOnLock() {
  const g = useGroupCall();
  const recording = recordingOf(g);
  return (
    <LockGroupBar
      status={statusOf(g)}
      live={!isEntering(g) && g.elapsedS !== null}
      people={g.call ? countOn(g.call) : 0}
      muted={g.muted}
      held={g.held}
      recovering={g.recovering && g.arrived}
      away={g.away}
      micNeedsTap={g.micNeedsTap}
      note={noteOf(g)}
      recorded={recording.recorded}
      recordingStarted={recording.started}
      onMute={() => setGroupMuted(!g.muted)}
      onLeave={() => void leaveGroup()}
      onTakeMicrophoneBack={() => void takeGroupMicrophoneBack()}
    >
      <ShownOnLock />
    </LockGroupBar>
  );
}

/** A group call on the lock screen: the time, how many, Mute and Leave. No name,
 *  no face, and not the conversation it is in. */
export function LockGroupBar({ status, live, people, muted, held = false, recovering = false, away = false, micNeedsTap = false, note, recorded, recordingStarted = false, onMute, onLeave, onTakeMicrophoneBack, children }: {
  /** The clock, or what it is waiting for. */
  status: string;
  live: boolean;
  people: number;
  muted: boolean;
  /** The microphones are locked: nobody opens theirs. */
  held?: boolean;
  recovering?: boolean;
  away?: boolean;
  micNeedsTap?: boolean;
  /** What was just done to this person, without saying who did it. */
  note?: string | null;
  /** Null while nobody knows yet. */
  recorded: boolean | null;
  recordingStarted?: boolean;
  onMute: () => void;
  onLeave: () => void;
  onTakeMicrophoneBack?: () => void;
  children?: React.ReactNode;
}) {
  return (
    <section aria-label={tr("Group Call")} data-call-surface="lock" className={CARD}>
      <div className="flex items-center gap-2">
        <p className="min-w-0 flex-1 truncate text-sm">
          <span className="font-mono tabular-nums" role={live ? "timer" : "status"}>{status}</span>
          {people > 0 && <span className="text-muted-foreground"> · {peopleWords(people)}</span>}
        </p>
        <Button variant="ghost" size="icon" className="h-9 w-9" onClick={onMute} disabled={held}
          aria-pressed={muted} aria-label={muted ? tr("Unmute") : tr("Mute")} icon={null}>
          {muted ? <MicOffIcon width={16} height={16} /> : <MicIcon width={16} height={16} />}
        </Button>
        <Button variant="destructive" size="sm" onClick={onLeave} icon={<PhoneDownIcon width={14} height={14} />}>
          {trc("Leave", "call")}
        </Button>
      </div>
      {recorded !== null && <RecordingNotice group recorded={recorded} started={recordingStarted} />}
      <GroupNote text={note ?? (held ? tr("The host has locked the microphones.") : null)} className="mt-1" />
      <ReconnectingLine on={live && recovering && !away} />
      {away && <GroupNote text={tr("On hold: this device has stopped the microphone")} className="mt-1" />}
      {away && micNeedsTap && (
        <Button size="sm" className="mt-2 self-start" onClick={onTakeMicrophoneBack} icon={null}>{tr("Turn the Microphone On")}</Button>
      )}
      {children}
      <KeepScreenOnNote className="mt-2" />
    </section>
  );
}

/**
 * "Not you?" on the lock screen, while the person who locked it is on a call:
 * signing in as somebody else ends it, so it is asked. Here, and not in a
 * dialog: everything outside the lock screen is sealed, a dialog included.
 */
export function LeaveCallQuestion({ onStay, onLeave }: { onStay: () => void; onLeave: () => void }) {
  const [busy, setBusy] = React.useState(false);
  return (
    <section role="alertdialog" aria-label={tr("End the call?")} className={`${CARD} gap-3 py-3`}>
      <p className="text-sm">{tr("A call is still on. Signing in as someone else ends it.")}</p>
      <div className="flex justify-end gap-2">
        <Button variant="outline" size="sm" disabled={busy} onClick={onStay} icon={null}>
          {tr("Keep Talking")}
        </Button>
        <Button
          variant="destructive"
          size="sm"
          disabled={busy}
          icon={null}
          onClick={() => {
            setBusy(true);
            void endCallInAnyTab().finally(onLeave);
          }}
        >
          {tr("End Call")}
        </Button>
      </div>
    </section>
  );
}
