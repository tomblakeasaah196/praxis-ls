/**
 * The incoming call (calls audit PR-6; O4, F1, F2, F6, F9, G5).
 *
 * A solid card, never a layer over the app: top-right on a desktop, so the
 * screen the person is working on stays usable, and top-centre on a phone,
 * where it can open to a full solid screen. It says who is calling and whether
 * the call is recorded, in the design the company chose (call-stage.tsx), and
 * offers Decline and Answer. The caller decides about the recording (G0): the
 * line changes here if they change their mind while it rings.
 *
 * The 60-second window is the server's (the ring's own clock job ends the
 * row). In the caller's own conversation the thread's banner replaces this
 * card (comms-live), so there is only ever one Answer button.
 *
 * A group's ring is the same card (`group`): the conversation it comes from,
 * who is calling it, and how many people are on it or being called.
 */
import * as React from "react";
import { tr, trc } from "@/lib/i18n";
import { cn } from "@/lib/cn";
import { Button } from "@/components/ui/button";
import { PhoneIcon, PhoneDownIcon, ExpandIcon, MinimizeIcon } from "@/components/ui/icons";
import type { CallScreen } from "@/lib/smartcomm-api";
import { callGround } from "./call-ground";
import { CallKey, CallStage, type Person } from "./call-stage";
import { AnswerProblem, RecordingNotice } from "./call-parts";
import { groupRingWords, peopleWords } from "./group-view";

type Props = {
  design: CallScreen;
  name: string | null;
  photo?: string | null;
  /** The person being called, for the design that shows both. */
  me: Person;
  /** Is this call recorded: the caller's choice, as it stands now. */
  recordingEnabled?: boolean;
  onAccept: () => void;
  onDecline: () => void;
  /** Why the last press on Answer did not take; the phone goes on ringing. */
  problem?: string | null;
  /** The ring tone is silent until the page is tapped (autoplay rules). */
  soundBlocked?: boolean;
  onEnableSound?: () => void;
  /** A group is calling. `chat` is null for one that is in no conversation; `also`
   *  is the one other person on it, whose name says more than "2 people". */
  group?: { chat: string | null; people: number; also?: string | null };
};

export function IncomingRing({
  design, name, photo, me, recordingEnabled = false,
  onAccept, onDecline, problem = null, soundBlocked = false, onEnableSound, group,
}: Props) {
  const [full, setFull] = React.useState(false);
  const who = name || tr("Someone");
  const titleId = React.useId();
  return (
    <section
      // An incoming call asks for an answer now: alertdialog, announced as
      // soon as it appears. Modal only when it has taken the whole screen.
      role="alertdialog"
      aria-modal={full ? "true" : "false"}
      aria-labelledby={titleId}
      data-call-surface="ring"
      className={cn(
        "fixed z-[70] flex flex-col gap-4 border border-border text-foreground shadow-[var(--shadow-l)]",
        callGround(design),
        full
          ? "inset-0 rounded-none p-6 md:inset-auto md:right-4 md:top-4 md:w-[380px] md:rounded-2xl md:px-5 md:pb-5 md:pt-3"
          : "inset-x-2 top-2 rounded-2xl px-5 pb-5 pt-3 md:inset-x-auto md:right-4 md:top-4 md:w-[380px]",
      )}
    >
      <div className={cn("flex flex-col", full && "flex-1 md:flex-none")}>
        <div className="flex min-h-8 items-center justify-between gap-3">
          <RecordingNotice group={!!group} recorded={recordingEnabled} />
          <Button
            variant="ghost"
            size="icon"
            className="-mr-2 h-8 w-8 text-muted-foreground md:hidden"
            onClick={() => setFull((v) => !v)}
            aria-label={full ? tr("Smaller") : tr("Full Screen")}
            icon={null}
          >
            {full ? <MinimizeIcon width={16} height={16} /> : <ExpandIcon width={16} height={16} />}
          </Button>
        </div>
        <div className={cn(full && "my-auto md:my-0")}>
          <CallStage design={design} me={me} peer={{ name: who, photo }} chat={group?.chat} state="ringing" incoming titleId={titleId}>
            <p className={design === "route" ? "text-title font-semibold" : "text-base text-muted-foreground"}>
              {group ? groupRingWords(name, !!group.chat) : tr("Incoming voice call")}
            </p>
            {group && <p className="mt-0.5 text-sm text-muted-foreground">{group.also ? trc("With {{name}}", "call", { name: group.also }) : peopleWords(group.people)}</p>}
          </CallStage>
        </div>
      </div>

      <AnswerProblem text={problem} />
      {soundBlocked && (
        <Button variant="outline" size="sm" onClick={onEnableSound} icon={null} className="self-center">
          {tr("Tap to Enable Ring Sound")}
        </Button>
      )}

      <div className={cn("flex items-start", design === "route" ? "gap-2" : "justify-center gap-12")}>
        <CallKey design={design} tone="end" wide icon={<PhoneDownIcon width={18} height={18} />} label={tr("Decline")} onClick={onDecline} />
        <CallKey design={design} tone="answer" wide icon={<PhoneIcon width={18} height={18} />} label={tr("Answer")} onClick={onAccept} />
      </div>
    </section>
  );
}
