/**
 * The call screen (calls audit PR-6; O4, F1–F5, F9): outgoing, connecting and
 * in the call.
 *
 * Solid and never a blocking layer on a desktop: a card at the bottom right,
 * so the dispatcher can open the shipment they are talking about. On a phone
 * it is a full solid screen. Either way, Minimise turns it into the docked
 * in-call bar (active-call-bar.tsx), which survives navigation.
 *
 * It looks the way the company chose (call-stage.tsx). Every banner sits in
 * the layout flow (F3), colours are tokens (F2) and the timer's accessible
 * name does not change every second (F9).
 *
 * The 29:00 line is the UX half of the 30-minute cap; the call's own clock
 * job ends it at the cap regardless.
 */
import * as React from "react";
import { tr, trc, tv } from "@/lib/i18n";
import { cn } from "@/lib/cn";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { AddPersonIcon, PhoneDownIcon, MicIcon, MicOffIcon, MinimizeIcon, NoiseFilterIcon, SpeakerIcon } from "@/components/ui/icons";
import { Tooltip } from "@/components/ui/tooltip";
import type { CallScreen } from "@/lib/smartcomm-api";
import type { QualitySample } from "./call-engine";
import type { Phase, SessionState } from "./call-session";
import { HoldLine, OtherCallLines } from "./call-beside";
import { usePageMark } from "@/lib/page-mark";
import { useIsTouch } from "@/lib/use-media-query";
import type { AudioState, PhoneRoute } from "./audio-route";
import type { Voices } from "./call-voice";
import { callGround } from "./call-ground";
import { CallKey, CallStage, type Person } from "./call-stage";
import {
  KeepScreenOnNote, PeerMutedLine, QualityLine, ReconnectingLine, RecordingChoice, RecordingNotice, SoundControl,
} from "./call-parts";
import { CallCover } from "./call-cover";
import { useCallCover } from "./use-call-cover";
import { fmtClock, noiseUnavailable, showsRecordingNotice } from "./call-time";
import { GroupAddPanel, type AddToCall } from "./group-add-panel";
import { ASIDE, KEYS_OVER, SPOKEN_OVER } from "./group-show-stage";

type Props = {
  design: CallScreen;
  name: string | null;
  photo?: string | null;
  /** The person holding this device, for the design that shows both. */
  me: Person;
  phase: Exclude<Phase, "idle" | "incoming" | "ended">;
  elapsedS: number;
  warning: boolean;
  muted: boolean;
  /** The other side's microphone is muted (`call:mute`). */
  peerMuted?: boolean;
  /** One of the two is away (point 17): nobody is heard, nothing is recorded. */
  hold?: SessionState["hold"];
  /** This phone gives the microphone back only for a tap. */
  micNeedsTap?: boolean;
  /** The person called is on another call: this one waits for them. */
  peerBusy?: boolean;
  /** Who is speaking, for the movement around their photo. */
  voices?: Voices;
  /** The sound control this device can offer, if any (audio-route.ts). */
  audio?: AudioState;
  onAudioRoute?: (route: PhoneRoute) => void;
  onAudioOutput?: (deviceId: string) => void;
  /** Is this call recorded: the company's switch and the caller's choice (G0). */
  recordingEnabled?: boolean;
  /** Recording has just been turned on during the call. */
  recordingStarted?: boolean;
  /** The caller's own control: theirs to use, busy, and why it did not take. */
  recordingChoice?: boolean;
  recordingBusy?: boolean;
  recordingProblem?: string | null;
  onChooseRecording?: (on: boolean) => void;
  /** Parts of this side's audio that never reached the server. */
  recordingLost?: number;
  quality?: QualitySample;
  /** Media dropped and is being recovered (§4.7). */
  recovering?: boolean;
  noise?: { enabled: boolean; status: "on" | "off" | "unavailable"; reason: string | null };
  /** When the other person is not online, the line that says so (§4.8): the
   *  caller's answer to "why is nobody picking up?". Empty when they are. */
  awayLine?: string;
  /** The browser refused to play the other side's voice (E4). */
  audioBlocked?: boolean;
  onTapToHear?: () => void;
  onHangup: () => void;
  onMute: () => void;
  onToggleNoise?: (on: boolean) => void;
  onMinimise?: () => void;
  /** Add Someone, where the company has group calls; `adding` while it is open,
   *  in the place of the two people. */
  onAdd?: () => void;
  adding?: AddToCall | null;
  /** A screen that is shared (pair-show-here.tsx), as on the screen of a group: the
   *  picture and where it stands, and the row above the keys. Without one nothing
   *  here is drawn differently. */
  picture?: React.ReactNode;
  pictureAt?: "in" | "beside" | "over" | "alone";
  aside?: boolean;
  share?: React.ReactNode;
};

export function CallOverlay({
  design, name, photo, me, phase, elapsedS, warning, muted, peerMuted = false, hold = null, micNeedsTap = false, peerBusy = false, voices, audio,
  recordingEnabled = false, recordingStarted = false, recordingChoice = false, recordingBusy = false, recordingProblem = null,
  onChooseRecording, recordingLost = 0,
  quality, recovering = false, noise, awayLine = "", audioBlocked = false,
  onTapToHear, onHangup, onMute, onToggleNoise, onMinimise, onAudioRoute, onAudioOutput, onAdd, adding = null,
  picture, pictureAt = "in", aside = false, share,
}: Props) {
  usePageMark("data-call-screen");
  const who = name || tr("Someone");
  const live = phase === "in_call";
  const soundId = React.useId();
  const [soundOpen, setSoundOpen] = React.useState(false);
  const hasSound = live && !!audio && audio.kind !== "none";
  // A change that did not take is said even if the panel was closed meanwhile.
  const soundShown = hasSound && (soundOpen || audio.failed);
  const calling = phase === "connecting" ? tr("Connecting…") : tr("Calling…");
  // On a phone the screen covers itself when nobody touches it (call-cover.tsx).
  // Not while the browser waits for a tap: to play the other person's voice, or
  // to give the microphone back.
  const box = React.useRef<HTMLElement>(null);
  const cover = useCallCover(box, useIsTouch() && !audioBlocked && !micNeedsTap && !picture, audio);
  const wide = !!picture && pictureAt === "beside";
  const alone = !!picture && pictureAt === "alone";
  const over = alone || (!!picture && pictureAt === "over");
  const small = !!picture && !wide && !adding;

  return (
    <section
      ref={box}
      role="dialog"
      aria-modal="false"
      aria-label={tv("Voice call with {{name}}", { name: who })}
      data-call-surface="screen"
      className={cn(
        "fixed inset-0 z-[70] flex flex-col p-6 text-foreground md:inset-auto md:bottom-4 md:right-4 md:max-h-[calc(100vh-2rem)] md:w-[380px] md:rounded-2xl md:border md:border-border md:px-5 md:pb-5 md:pt-3 md:shadow-[var(--shadow-l)]",
        cover.covered ? "overflow-hidden" : "overflow-y-auto",
        callGround(design),
        wide && "md:inset-4 md:max-h-none md:w-auto",
        over && "p-3 md:inset-0 md:max-h-none md:w-auto md:rounded-none md:border-0 md:p-3",
        alone && "overflow-hidden p-0 md:p-0",
      )}
    >
      {cover.covered && (
        <CallCover line={live ? fmtClock(elapsedS) : calling} byKeyboard={cover.byKeyboard} onOpen={cover.uncover} />
      )}
      {/* `inert` as the browser reads it: React 18 passes only a string through. */}
      <div {...(cover.covered ? { inert: "" } : {})} className={cn("flex flex-1 flex-col gap-5", picture && "min-h-0 gap-3", wide && "md:w-[300px] md:self-end", alone && "justify-end")}>
        <div className={cn("flex flex-1 flex-col md:flex-none", small && "flex-none", over && "hidden")}>
          <header className="flex min-h-8 items-center justify-between gap-3">
            {showsRecordingNotice(phase, recordingChoice)
              ? <RecordingNotice recorded={recordingEnabled} started={recordingStarted} />
              : <span />}
            <span className="-mr-2 flex flex-none items-center gap-1">
              {onAdd && !adding && (
                <Tooltip content={trc("Add Someone", "call")} side="bottom">
                  <Button variant="ghost" size="icon" className="tap-44 h-8 w-8 text-muted-foreground" onClick={onAdd} aria-label={trc("Add Someone", "call")} icon={null}>
                    <AddPersonIcon width={16} height={16} />
                  </Button>
                </Tooltip>
              )}
              {onMinimise && (
                <Button variant="ghost" size="icon" className="h-8 w-8 text-muted-foreground" onClick={onMinimise} aria-label={tr("Minimise Call")} icon={null}>
                  <MinimizeIcon width={16} height={16} />
                </Button>
              )}
            </span>
          </header>
          {adding && <GroupAddPanel {...adding} className="mt-2" />}
          <div className={cn("my-auto md:my-0", adding && "hidden")}>
            <CallStage
              design={design}
              small={small}
              me={me}
              peer={{ name: who, photo }}
              state={!live ? "ringing" : recovering || hold ? "broken" : "live"}
              voices={voices}
            >
              {live ? (
                <p className="text-title font-semibold tabular-nums" role="timer" aria-label={tr("Call duration")}>
                  {fmtClock(elapsedS)}
                </p>
              ) : (
                <p className={design === "route" ? "text-title font-semibold" : "text-base text-muted-foreground"} aria-live="polite">
                  {calling}
                </p>
              )}
              {!live && (peerBusy || awayLine) && (
                <p className="mt-0.5 text-sm text-muted-foreground" aria-live="polite">
                  {peerBusy ? tr("On another call. Waiting for an answer…") : awayLine}
                </p>
              )}
              {live && <HoldLine hold={hold} name={name} needsTap={micNeedsTap} />}
              <ReconnectingLine on={live && recovering && !hold} className="mt-0.5" />
              {live && quality && !hold && !recovering && <QualityLine quality={quality} />}
              {live && (
                // Both microphones, one under the other: mine, then theirs when
                // it is muted. Mine is in view only when it is muted; that it is
                // on is what the button says, and what a screen reader is told.
                <div className="flex flex-col items-center">
                  <p className={muted ? "mt-1 text-label text-foreground" : "sr-only"} aria-live="polite">
                    {muted ? tr("Your microphone is muted") : tr("Your microphone is on")}
                  </p>
                  <PeerMutedLine muted={peerMuted} name={name} />
                </div>
              )}
            </CallStage>
          </div>
        </div>

        {/* On a phone it takes the room that is free, and the keys stay under the thumb. */}
        <div className={small && !over ? "flex flex-1 flex-col justify-center md:contents" : "contents"}>{!adding && picture}</div>

        <div className={alone ? cn("flex flex-none flex-col gap-3 empty:hidden", SPOKEN_OVER) : "contents"}>
        <RecordingChoice
          phase={phase}
          choice={recordingChoice}
          recorded={recordingEnabled}
          busy={recordingBusy}
          problem={recordingProblem}
          onChoose={(on) => onChooseRecording?.(on)}
          className="items-center"
        />
        {/* Banners, in the flow: none can cover another or the timer (F3). */}
        <OtherCallLines />
        <KeepScreenOnNote />
        {recordingLost > 0 && (
          <Callout tone="warn">
            {tr("Part of this call's audio could not be uploaded: the transcript may be incomplete.")}
          </Callout>
        )}
        {warning && live && <Callout tone="warn">{tr("1 minute left")}</Callout>}
        {audioBlocked && (
          <Button size="sm" onClick={onTapToHear} icon={null} className="self-center">
            {tr("Tap to Hear")}
          </Button>
        )}
        {live && noise?.enabled && noise.status === "unavailable" && (
          <p role="status" className="text-center text-label text-warn">{noiseUnavailable(noise.reason)}</p>
        )}
        {hasSound && (
          <div id={soundId} hidden={!soundShown}>
            {soundShown && <SoundControl audio={audio} onRoute={onAudioRoute} onOutput={onAudioOutput} />}
          </div>
        )}
        </div>
        {!adding && share}

        <div className={cn("flex items-start", design === "route" ? "gap-2" : "justify-center gap-3", picture && "flex-none", alone && KEYS_OVER, aside && ASIDE)}>
          {live && (
            <CallKey
              design={design}
              icon={muted ? <MicOffIcon width={18} height={18} /> : <MicIcon width={18} height={18} />}
              label={muted ? trc("Unmute", "call") : trc("Mute", "call")}
              pressed={muted}
              onClick={onMute}
            />
          )}
          {live && noise && (
            <CallKey
              design={design}
              icon={<NoiseFilterIcon width={18} height={18} />}
              label={tr("Noise Filter")}
              pressed={noise.enabled}
              onClick={() => onToggleNoise?.(!noise.enabled)}
            />
          )}
          {hasSound && (
            <CallKey
              design={design}
              icon={<SpeakerIcon width={18} height={18} />}
              label={tr("Sound")}
              aria-expanded={soundShown}
              aria-controls={soundId}
              onClick={() => setSoundOpen((v) => !v)}
            />
          )}
          <CallKey
            design={design}
            tone="end"
            wide={!live}
            icon={<PhoneDownIcon width={18} height={18} />}
            label={tr("End Call")}
            onClick={onHangup}
          />
        </div>
      </div>
    </section>
  );
}
