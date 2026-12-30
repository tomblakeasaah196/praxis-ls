/**
 * A group call outside its own screen: the line in its conversation, the mark in
 * the list of chats, the question while I am on another call, and what is said
 * when it was cut (guide §3.12, §3.13).
 *
 * These take plain values and know no store: `thread-call-strip.tsx`,
 * `team-chat.tsx`, `call-beside.tsx` and `comms-live.tsx` give them theirs.
 *
 * THE QUIET WAY IN. Whoever was not ticked, was busy or said no sees that a call
 * is on, how many are on it and whether it is recorded, and one button. Nothing
 * rings and nothing moves; it is there while the call is, and gone with it.
 */
import * as React from "react";
import { tr, trc, tv } from "@/lib/i18n";
import { cn } from "@/lib/cn";
import { useToastFloor } from "@/lib/toast-floor";
import { Button } from "@/components/ui/button";
import { ExpandIcon, MicIcon, MicOffIcon, PhoneDownIcon, PhoneIcon, XIcon } from "@/components/ui/icons";
import { AnswerProblem, RecordingNotice } from "./call-parts";
import { ringingFor, RING_WINDOW_S } from "./call-time";
import { fullWords, groupRingWords, inProgressWords, inviteWords, peopleWords, whoIsOn } from "./group-view";

/** One line that comes and goes: always in the tree, so it is announced. */
export function GroupNote({ text, className }: { text?: string | null; className?: string }) {
  return (
    <p role="status" data-group-note={text ? "true" : "false"} className={cn("min-w-0 break-words text-label text-foreground", className)}>
      {text || null}
    </p>
  );
}

const STRIP = "flex flex-col gap-1.5 border-b border-border bg-card px-4";

/** A call that this person is not on: how many are, who, and whether it is recorded. */
export function CallGoingOn({ people, names, recorded, full = null }: {
  people: number; names: (string | null)[]; recorded: boolean; full?: number | null;
}) {
  const who = whoIsOn(names, people);
  return (
    <>
      <span aria-hidden className="grid h-8 w-8 flex-none place-items-center rounded-full bg-ok-fill/12 text-ok">
        <PhoneIcon width={15} height={15} />
      </span>
      <div className="min-w-0 flex-1 basis-40">
        <p role="status" className="text-sm font-semibold">{inProgressWords(people)}</p>
        {who && <p className="break-words text-xs text-muted-foreground">{who}</p>}
        <RecordingNotice group recorded={recorded} className="mt-0.5" />
        {/* Always there, so that it is read out when the last place is taken. */}
        <p role="status" className="text-xs text-foreground">{full ? fullWords(full) : null}</p>
      </div>
    </>
  );
}

/** The top of the conversation, for its members who are not on the call. */
export function GroupJoinLine({ people, names, recorded, mayJoin, full = null, elsewhere = false, busy = false, problem = null, onJoin }: {
  people: number;
  names: (string | null)[];
  recorded: boolean;
  /** Somebody the host took out sees that it is on, and no way in. */
  mayJoin: boolean;
  /** Every place is taken, and this is how many there are: no way in until one
   *  is free. It would end the call I am on, for nothing. */
  full?: number | null;
  /** I am on another call: joining this one ends that one. */
  elsewhere?: boolean;
  busy?: boolean;
  problem?: string | null;
  onJoin: () => void;
}) {
  return (
    <section aria-label={tr("Group Call")} data-call-surface="thread-join" className={cn(STRIP, "py-2.5")}>
      {/* On a phone a long button goes under the words instead of squeezing them. */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <CallGoingOn people={people} names={names} recorded={recorded} full={full} />
        {mayJoin && !full && (
          // @access:open the call is in this person's own conversation: POST /calls/:id/join needs only the Calls view, and the line is shown to its members alone.
          <Button variant="confirm" size="sm" loading={busy} onClick={onJoin} icon={null} className="ml-auto flex-none">
            {elsewhere ? tr("End and Join") : tr("Join")}
          </Button>
        )}
      </div>
      <AnswerProblem text={problem} />
    </section>
  );
}

/** The top of the conversation while its call rings here. */
export function GroupRingLine({ from, inAChat = true, people, recorded, secondsLeft, problem = null, onAnswer, onDecline }: {
  from: string | null;
  inAChat?: boolean;
  people: number;
  recorded: boolean;
  secondsLeft: number;
  problem?: string | null;
  onAnswer: () => void;
  onDecline: () => void;
}) {
  return (
    <section aria-label={tr("Incoming group call")} data-call-surface="thread-ring" className={cn(STRIP, "py-3")}>
      <div className="flex flex-wrap items-center gap-2">
        <p className="min-w-0 flex-1 basis-60 text-sm">
          <span className="font-semibold">{groupRingWords(from, inAChat)}</span>{" "}
          <span className="text-muted-foreground">
            {peopleWords(people)} · {tv("ringing {{time}}", { time: ringingFor(RING_WINDOW_S - secondsLeft) })}
          </span>
        </p>
        {/* @access:open declining a call that is ringing YOU: it needs only the Calls view, and the ring reaches only someone who holds it. */}
        <span className="flex flex-none gap-2">
          <Button variant="destructive" size="sm" onClick={onDecline} icon={<PhoneDownIcon width={14} height={14} />}>
            {tr("Decline")}
          </Button>
          <Button variant="confirm" size="sm" onClick={onAnswer} icon={<PhoneIcon width={14} height={14} />}>
            {tr("Answer")}
          </Button>
        </span>
      </div>
      <AnswerProblem text={problem} />
      <RecordingNotice group recorded={recorded} />
    </section>
  );
}

/** The top of the conversation while I am on its call and its screen is away. */
export function GroupLiveLine({ status, people, muted, canSpeak = true, canMute = true, recorded, recordingStarted = false, note, children, onMute, onOpen, onLeave }: {
  /** The clock, or what it is waiting for. */
  status: string;
  people: number;
  muted: boolean;
  /** False while the host holds the microphones. */
  canSpeak?: boolean;
  canMute?: boolean;
  /** Null where the tick below says it, or nobody knows yet. */
  recorded: boolean | null;
  recordingStarted?: boolean;
  note?: string | null;
  children?: React.ReactNode;
  onMute: () => void;
  onOpen: () => void;
  onLeave: () => void;
}) {
  return (
    <section aria-label={tr("Group Call")} data-call-surface="thread-live" className={cn(STRIP, "gap-0 py-2")}>
      <div className="flex items-center gap-2">
        <p className="min-w-0 flex-1 break-words text-sm">
          <span className="font-semibold">{tr("Group Call")}</span>{" "}
          <span className="whitespace-nowrap text-muted-foreground">
            <span className="font-mono tabular-nums">{status}</span>{people > 0 && ` · ${peopleWords(people)}`}
          </span>
        </p>
        {canMute && (
          <Button variant="ghost" size="icon" className="h-8 w-8" onClick={onMute} disabled={!canSpeak}
            aria-pressed={muted} aria-label={muted ? tr("Unmute") : tr("Mute")} icon={null}>
            {muted ? <MicOffIcon width={15} height={15} /> : <MicIcon width={15} height={15} />}
          </Button>
        )}
        <Button variant="ghost" size="icon" className="h-8 w-8" onClick={onOpen} aria-label={tr("Open the Call")} icon={null}>
          <ExpandIcon width={15} height={15} />
        </Button>
        <Button variant="destructive" size="sm" onClick={onLeave} icon={<PhoneDownIcon width={14} height={14} />}>
          {trc("Leave", "call")}
        </Button>
      </div>
      {recorded !== null && <RecordingNotice group recorded={recorded} started={recordingStarted} />}
      <GroupNote text={note} />
      {children}
    </section>
  );
}

/**
 * In the list of chats, in place of the last message: a call is on here. The row
 * is narrow and French is long, so the eye gets the short form and a screen
 * reader the sentence. With `joinable`, the two lines leave room at their end for
 * GroupCallJoinKey, which is laid over them; the unread marks stand beside the
 * time then (team-chat.tsx).
 */
export function GroupCallPreview({ people, recorded, joinable = true, children }: {
  people: number; recorded: boolean; joinable?: boolean;
  /** The row's unread marks, when there is no button in their place. */
  children?: React.ReactNode;
}) {
  return (
    <span className={cn("mt-0.5 block min-w-0", joinable && "pr-[5.5rem]")} data-group-call-mark="">
      <span className="sr-only">{inProgressWords(people)}</span>
      <span aria-hidden className="flex min-w-0 items-center gap-1 text-[11.5px] font-medium text-ok">
        <PhoneIcon width={11} height={11} className="shrink-0" />
        <span className="min-w-0 truncate">{tr("Call in progress")}</span>
        <span className="shrink-0">· {people}</span>
      </span>
      <span className="flex min-w-0 items-center justify-between gap-1 text-[11px] text-muted-foreground">
        <span className="sr-only">{recorded ? tr("This call is recorded.") : tr("This call is not recorded.")}</span>
        <span aria-hidden className="min-w-0 truncate">{recorded ? trc("Recorded", "call") : trc("Not recorded", "call")}</span>
        {children}
      </span>
    </span>
  );
}

/** Its button. A sibling laid over the row, because a row is a button itself. */
export function GroupCallJoinKey({ name, busy = false, onJoin, className }: {
  name: string; busy?: boolean; onJoin: () => void; className?: string;
}) {
  return (
    // @access:open the call is in this person's own conversation: POST /calls/:id/join needs only the Calls view.
    <Button
      variant="confirm"
      size="sm"
      loading={busy}
      onClick={onJoin}
      icon={null}
      aria-label={tv("Join the call in {{name}}", { name })}
      className={cn("h-7 px-2.5 text-xs", className)}
    >
      {tr("Join")}
    </Button>
  );
}

/** A group wants me while I am on another call: quietly, with its one action. */
export function GroupInviteLine({ from, chat, recorded, full = null, busy = false, onEndAndJoin, className }: {
  from: string | null; chat: string | null; recorded: boolean; busy?: boolean; onEndAndJoin: () => void; className?: string;
  /** Every place is taken: said in the place of the button. */
  full?: number | null;
}) {
  return (
    <div data-call-other="group" className={cn("mt-1.5 flex min-w-0 flex-col text-sm text-foreground", className)}>
      <div className="flex min-w-0 items-center gap-2">
        <p aria-live="polite" className="flex min-w-0 flex-1 items-start gap-1.5">
          <PhoneIcon width={12} height={12} aria-hidden className="mt-1 flex-none" />
          <span className="min-w-0 break-words">{inviteWords(from, chat)}</span>
        </p>
        {!full && (
          // @access:open a call that reached YOU: joining it needs only the Calls view.
          <Button variant="confirm" size="sm" className="flex-none" loading={busy} onClick={onEndAndJoin} icon={null}>
            {tr("End and Join")}
          </Button>
        )}
      </div>
      <RecordingNotice group recorded={recorded} theirs className="pl-[18px]" />
      <p role="status" className="pl-[18px] text-label text-foreground">{full ? fullWords(full) : null}</p>
    </div>
  );
}

/**
 * The call is gone for this device, and the way back to it or to a new one. It
 * stays until it is answered, so it covers neither the message box nor, on a
 * phone, the bar of the app.
 */
export function GroupCutCard({ text, recorded, full = null, action, busy = false, onAction, onDismiss }: {
  text: string;
  /** How many places it has, while none of them is free. */
  full?: number | null;
  /** Said of a call that this person has not been on yet. */
  recorded?: boolean;
  action?: string | null;
  busy?: boolean;
  onAction?: () => void;
  onDismiss: () => void;
}) {
  const card = React.useRef<HTMLDivElement>(null);
  useToastFloor(card);
  return (
    <div
      ref={card}
      role="status"
      data-call-surface="cut"
      className="fixed bottom-[max(calc(5rem+env(safe-area-inset-bottom)),var(--fab-floor,0px))] left-1/2 z-[65] md:bottom-[max(1rem,var(--fab-floor,0px))] flex w-[92vw] max-w-md -translate-x-1/2 flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-border bg-card p-3 shadow-[var(--shadow-l)] motion-safe:animate-fade-in"
    >
      <div className="min-w-0 flex-1 basis-40 text-sm text-foreground">
        <p>{text}</p>
        {recorded !== undefined && <RecordingNotice group recorded={recorded} />}
        {full && <p>{fullWords(full)}</p>}
      </div>
      <span className="ml-auto flex flex-none items-center gap-1">
      {action && onAction && (
        // @access:open back into a call this person was on, or the panel that starts one, which checks for itself.
        <Button variant="outline" size="sm" className="shrink-0" loading={busy} onClick={onAction} icon={null}>
          {action}
        </Button>
      )}
      <Button variant="ghost" size="icon" className="h-8 w-8 shrink-0" onClick={onDismiss} aria-label={tr("Dismiss")} icon={null}>
        <XIcon width={14} height={14} />
      </Button>
      </span>
    </div>
  );
}
