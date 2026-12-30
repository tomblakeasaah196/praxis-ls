/**
 * The incoming call (calls audit PR-6; O4, F1, F2, F6, F9, G5).
 *
 * A solid card, never a layer over the app: top-right on a desktop, so the
 * screen the person is working on stays usable, and top-centre on a phone,
 * where it can open to a full solid screen. It says who is calling and whether
 * the call will be recorded, in the design the company chose (call-stage.tsx),
 * and offers Decline, Answer and (when the call would be recorded) Answer
 * without recording.
 *
 * The 60-second window is the server's (the ring's own clock job ends the
 * row). In the caller's own conversation the thread's banner replaces this
 * card (comms-live), so there is only ever one Answer button.
 */
import * as React from "react";
import { tr } from "@/lib/i18n";
import { cn } from "@/lib/cn";
import { Button } from "@/components/ui/button";
import { PhoneIcon, PhoneDownIcon, ExpandIcon, MinimizeIcon } from "@/components/ui/icons";
import type { CallScreen } from "@/lib/smartcomm-api";
import { callGround } from "./call-ground";
import { CallKey, CallStage, type Person } from "./call-stage";
import { AnswerProblem, RecordingNotice } from "./call-parts";

type Props = {
  design: CallScreen;
  name: string | null;
  photo?: string | null;
  /** The person being called, for the design that shows both. */
  me: Person;
  /** Would this call be recorded if answered normally (the ring payload). */
  recordingEnabled?: boolean;
  onAccept: () => void;
  onAcceptWithoutRecording?: () => void;
  onDecline: () => void;
  /** Why the last press on Answer did not take; the phone goes on ringing. */
  problem?: string | null;
  /** The ring tone is silent until the page is tapped (autoplay rules). */
  soundBlocked?: boolean;
  onEnableSound?: () => void;
};

export function IncomingRing({
  design, name, photo, me, recordingEnabled = false,
  onAccept, onAcceptWithoutRecording, onDecline, problem = null, soundBlocked = false, onEnableSound,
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
          {recordingEnabled ? <RecordingNotice future /> : <span />}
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
          <CallStage design={design} me={me} peer={{ name: who, photo }} state="ringing" incoming titleId={titleId}>
            <p className={design === "route" ? "text-title font-semibold" : "text-base text-muted-foreground"}>
              {tr("Incoming voice call")}
            </p>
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
      {recordingEnabled && onAcceptWithoutRecording && (
        <Button variant="ghost" size="sm" onClick={onAcceptWithoutRecording} icon={null} className="-my-1 text-muted-foreground">
          {tr("Answer Without Recording")}
        </Button>
      )}
    </section>
  );
}
