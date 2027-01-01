/**
 * The screen of a group call (guide §3.12): who is on it, what each of them is
 * doing, and this person's own keys.
 *
 * It is the call screen of two people with more people in it: the same ground,
 * the same place on a computer and on a phone, the same keys in the same order,
 * and the black cover over it on a phone nobody touches (call-cover.tsx). What
 * is different is the reason for being different: Leave instead of End Call,
 * because the others go on, and a menu for whoever leads.
 *
 * LEAVING ASKS NOTHING. Ending it for everyone does.
 *
 * Eight people and a short phone: the people scroll, the keys never do.
 */
import * as React from "react";
import { tr, trc, tv } from "@/lib/i18n";
import { cn } from "@/lib/cn";
import { usePageMark } from "@/lib/page-mark";
import { useIsTouch } from "@/lib/use-media-query";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { DropdownItem, DropdownMenu, DropdownSeparator } from "@/components/ui/dropdown-menu";
import { MicIcon, MicOffIcon, MinimizeIcon, MoreVerticalIcon, NoiseFilterIcon, PhoneDownIcon, SpeakerIcon } from "@/components/ui/icons";
import { useConfirm } from "@/components/ui/use-confirm";
import type { CallScreen } from "@/lib/smartcomm-api";
import type { AudioState, PhoneRoute } from "./audio-route";
import type { QualitySample } from "./call-engine";
import { CallCover } from "./call-cover";
import { callGround } from "./call-ground";
import { KeepScreenOnNote, QualityLine, RecordingChoice, RecordingNotice, SoundControl } from "./call-parts";
import { CallKey } from "./call-stage";
import { fmtClock, noiseUnavailable } from "./call-time";
import type { VoiceStep } from "./call-voice";
import { GroupAddPanel, type AddToCall } from "./group-add-panel";
import { GroupPeople, type PeopleActions } from "./group-people";
import type { recordingOf } from "./group-here";
import { ASIDE, KEYS_OVER, SPOKEN_OVER } from "./group-show-stage";
import { endForAllWords, peopleWords, type GroupFace } from "./group-view";
import { useCallCover } from "./use-call-cover";

export type GroupStageProps = {
  design: CallScreen;
  /** The conversation it was started from; null for one that grew from a call of two. */
  title: string | null;
  faces: GroupFace[];
  voices: Record<string, VoiceStep | undefined>;
  /** How many are on it, this person included. */
  people: number;
  /** Null until a second person is there: a call of one has no clock. */
  elapsedS: number | null;
  /** On the way in: nobody is heard yet, whatever the clock says. */
  entering?: boolean;
  /** 5 or 1, for the minute each of them is announced. */
  minutesLeft?: 5 | 1 | null;
  muted: boolean;
  /** The host has locked the microphones, and I am not the host. */
  held?: boolean;
  /** I lead the call; `locked` is what the menu's second line would undo. */
  host?: boolean;
  locked?: boolean;
  recording: ReturnType<typeof recordingOf>;
  /** My own line has dropped and is being brought back. */
  recovering?: boolean;
  /** My phone gave the microphone to something else. */
  away?: boolean;
  micNeedsTap?: boolean;
  quality?: Pick<QualitySample, "state"> | null;
  /** The last thing that happened: somebody came, went, or was muted. */
  notice?: string | null;
  problem?: string | null;
  audio?: AudioState;
  noise?: { enabled: boolean; status: "on" | "off" | "unavailable"; reason: string | null };
  audioBlocked?: boolean;
  /** What happens beside this call: a caller, another group. */
  beside?: React.ReactNode;
  actions?: PeopleActions;
  onAdd?: () => void;
  /** Add Someone is open: it takes the place of the faces. */
  adding?: AddToCall | null;
  onChooseRecording?: (on: boolean) => void;
  onMute: () => void;
  onLeave: () => void;
  onMinimise?: () => void;
  onToggleNoise?: (on: boolean) => void;
  onAudioRoute?: (route: PhoneRoute) => void;
  onAudioOutput?: (deviceId: string) => void;
  onTapToHear?: () => void;
  onTakeMicrophoneBack?: () => void;
  onMuteAll?: () => void;
  onLock?: (locked: boolean) => void;
  onEndForAll?: () => void;
  /** A screen that somebody shows (group-show-surfaces.tsx): the picture, where it
   *  stands, and the row above the keys that shows one or says that I do. */
  picture?: React.ReactNode;
  pictureAt?: "in" | "beside" | "over" | "alone";
  /** `alone`, on a phone on its side: the keys have stepped aside. */
  aside?: boolean;
  share?: React.ReactNode;
  /** The same in the options of the host. */
  shareItem?: React.ReactNode;
  /** The host ends the picture of somebody else. */
  onStopScreen?: () => void;
};

/** Two of them side by side: on a phone each has 40 pixels of its own. */
const TOP_KEY = "h-10 w-10 text-muted-foreground md:h-8 md:w-8";

/** What the host can do to everybody at once. */
function HostMenu({ locked, shareItem, onMuteAll, onLock, onEndForAll, onStopScreen }: {
  locked: boolean; shareItem?: React.ReactNode; onMuteAll?: () => void; onLock?: (locked: boolean) => void; onEndForAll?: () => void; onStopScreen?: () => void;
}) {
  return (
    <DropdownMenu
      className="z-[80]"
      trigger={
        <Button variant="ghost" size="icon" className={TOP_KEY} aria-label={tr("Host Options")} icon={null}>
          <MoreVerticalIcon width={16} height={16} />
        </Button>
      }
    >
      {shareItem}
      <DropdownItem onSelect={onMuteAll}>{tr("Mute Everyone")}</DropdownItem>
      {/* @access:open the host of this call, on their own call: POST /calls/:id/lock needs only the Calls view, and the server refuses anyone but the host. */}
      <DropdownItem onSelect={() => onLock?.(!locked)}>{locked ? tr("Unlock Microphones") : tr("Lock Microphones")}</DropdownItem>
      {onStopScreen && <DropdownItem onSelect={onStopScreen}>{tr("Stop the Shared Screen")}</DropdownItem>}
      <DropdownSeparator />
      <DropdownItem destructive onSelect={onEndForAll}>{tr("End for Everyone")}</DropdownItem>
    </DropdownMenu>
  );
}

export function GroupStage({
  design, title, faces, voices, people, elapsedS, entering = false, minutesLeft = null, muted, held = false, host = false, locked = false,
  recording, recovering = false, away = false, micNeedsTap = false, quality = null, notice = null, problem = null,
  audio, noise, audioBlocked = false, beside, actions, onAdd, adding, onChooseRecording, onMute, onLeave, onMinimise, onToggleNoise,
  onAudioRoute, onAudioOutput, onTapToHear, onTakeMicrophoneBack, onMuteAll, onLock, onEndForAll,
  picture, pictureAt = "in", aside = false, share, shareItem, onStopScreen,
}: GroupStageProps) {
  usePageMark("data-call-screen");
  const name = title || tr("Group Call");
  const live = elapsedS !== null && !entering;
  const soundId = React.useId();
  const titleId = React.useId();
  const [soundOpen, setSoundOpen] = React.useState(false);
  const hasSound = !!audio && audio.kind !== "none";
  const soundShown = hasSound && (soundOpen || audio.failed);
  const waiting = entering ? tr("Connecting…") : faces.some((f) => f.state === "ringing") ? tr("Calling…") : tr("Waiting for others to join…");
  const box = React.useRef<HTMLElement>(null);
  const cover = useCallCover(box, useIsTouch() && !audioBlocked && !micNeedsTap && !picture, audio);
  const [confirm, confirmDialog] = useConfirm();
  const endForAll = async () => {
    const sure = await confirm({
      title: tr("End the call for everyone?"),
      body: endForAllWords(people),
      confirmLabel: tr("End for Everyone"),
      destructive: true,
      overCall: true,
    });
    if (sure) onEndForAll?.();
  };

  const clock = live ? (
    <p className="text-title font-semibold tabular-nums" role="timer" aria-label={tr("Call duration")}>{fmtClock(elapsedS)}</p>
  ) : (
    <p className={design === "route" ? "text-base font-semibold" : "text-base text-muted-foreground"} aria-live="polite">{waiting}</p>
  );
  // My own network, under the clock as with two people. Reconnecting takes its place.
  const mine = recovering ? (
    <p role="status" data-call-reconnecting="true" className={cn("text-label text-warn", design === "route" && "text-right")}>{tr("Connection lost. Reconnecting…")}</p>
  ) : quality && live && !away ? (
    <QualityLine quality={quality} />
  ) : null;
  const wide = !!picture && pictureAt === "beside";
  // On a phone it takes the place of everything but the keys.
  const alone = !!picture && pictureAt === "alone";
  const over = alone || (!!picture && pictureAt === "over");
  const tiny = !!picture && (!wide || faces.length > 4);
  const count = <p className="flex-none whitespace-nowrap text-label text-muted-foreground">{people > 0 && peopleWords(people)}</p>;

  return (
    <section
      ref={box}
      role="dialog"
      aria-modal="false"
      aria-label={tv("Group call, {{name}}", { name })}
      data-call-surface="screen"
      data-call-group=""
      className={cn(
        "fixed inset-0 z-[70] flex flex-col p-6 text-foreground md:inset-auto md:bottom-4 md:right-4 md:max-h-[calc(100dvh-2rem)] md:w-[380px] md:rounded-2xl md:border md:border-border md:px-5 md:pb-5 md:pt-3 md:shadow-[var(--shadow-l)]",
        cover.covered ? "overflow-hidden" : "overflow-y-auto",
        callGround(design),
        wide && "md:inset-4 md:max-h-none md:w-auto",
        over && "p-3 md:inset-0 md:max-h-none md:w-auto md:rounded-none md:border-0 md:p-3",
        alone && "overflow-hidden p-0 md:p-0",
      )}
    >
      {cover.covered && (
        <CallCover line={live ? fmtClock(elapsedS) : waiting} byKeyboard={cover.byKeyboard} onOpen={cover.uncover} />
      )}
      <div {...(cover.covered ? { inert: "" } : {})} className={cn("flex min-h-0 flex-1 flex-col gap-3", wide && "md:w-[300px] md:self-end", alone && "justify-end")}>
        <header className={cn("flex min-h-8 flex-none items-center justify-between gap-3", over && "hidden")}>
          {recording.said === null ? <span /> : <RecordingNotice group recorded={recording.said} started={recording.started} />}
          <span className="-mr-2 flex flex-none items-center gap-1">
            {host && <HostMenu locked={locked} shareItem={shareItem} onMuteAll={onMuteAll} onLock={onLock} onEndForAll={() => void endForAll()} onStopScreen={onStopScreen} />}
            {onMinimise && (
              <Button variant="ghost" size="icon" className={TOP_KEY} onClick={onMinimise} aria-label={tr("Minimise Call")} icon={null}>
                <MinimizeIcon width={16} height={16} />
              </Button>
            )}
          </span>
        </header>

        {design === "route" ? (
          <div className={cn("flex-none", over && "hidden")} data-call-design="route">
            <div className="flex items-baseline justify-between gap-4">
              <h2 id={titleId} className="min-w-0 break-words text-lg font-semibold">{name}</h2>
              <div className="flex-none text-right">{clock}</div>
            </div>
            <div className="flex items-center justify-between gap-4">{count}{mine}</div>
          </div>
        ) : (
          <div className={cn("flex flex-none flex-col items-center text-center", over && "hidden")} data-call-design="portrait">
            <h2 id={titleId} className="max-w-full break-words text-title font-semibold">{name}</h2>
            <div className="flex flex-wrap items-baseline justify-center gap-x-2">{clock}{live && count}{tiny && mine}</div>
            {!live && count}
            {!tiny && mine}
          </div>
        )}

        {/* What just happened. The line keeps its place when it is empty, so
            nothing under it moves each time somebody comes or goes. */}
        <p role="status" className="sr-only">{held ? tr("The host has locked the microphones.") : null}</p>
        <p role="status" data-group-notice="" className={cn("-my-1 min-h-5 flex-none break-words text-label text-foreground", design === "portrait" && "text-center", over && "hidden")}>
          {notice}
        </p>
        {!adding && picture}

        <div className={cn("-mx-2 flex min-h-[8.5rem] flex-1 flex-col overflow-y-auto px-2 md:flex-auto", tiny && !adding && "min-h-[4.5rem] flex-auto", over && "hidden")}>
          {adding
            ? <GroupAddPanel {...adding} />
            // On a phone the photos stand in the middle of what is left; with
            // more of them than fit, the margins are gone and they scroll.
            : <GroupPeople design={design} tiny={tiny} faces={faces} voices={voices} onAdd={onAdd} actions={actions} className={design === "portrait" ? "my-auto pb-2" : undefined} />}
        </div>

        <div className={cn("flex flex-none flex-col gap-3 empty:hidden", alone && SPOKEN_OVER)}>
          {held && <p aria-hidden className="text-center text-label text-foreground">{tr("The host has locked the microphones.")}</p>}
          {away && (
            <div className="flex flex-col items-center gap-2 text-center">
              <p role="status" className="text-label text-foreground">{tr("This device has stopped the microphone. The others read that you are on another call.")}</p>
              {micNeedsTap && (
                <Button size="sm" onClick={onTakeMicrophoneBack} icon={null}>{tr("Turn the Microphone On")}</Button>
              )}
            </div>
          )}
          {!alone && <RecordingChoice {...recording.choosing} onChoose={(on) => onChooseRecording?.(on)} className="items-center" />}
          {problem && <Callout tone="bad">{problem}</Callout>}
          {beside}
          <KeepScreenOnNote />
          {recording.lost > 0 && !alone && (
            <Callout tone="warn">{tr("Part of this call's audio could not be uploaded: the transcript may be incomplete.")}</Callout>
          )}
          {minutesLeft !== null && live && (
            <Callout tone="warn">{minutesLeft === 1 ? tr("1 minute left") : tr("5 minutes left")}</Callout>
          )}
          {audioBlocked && (
            <Button size="sm" onClick={onTapToHear} icon={null} className="self-center">{tr("Tap to Hear")}</Button>
          )}
          {noise?.enabled && noise.status === "unavailable" && (
            <p role="status" className="text-center text-label text-warn">{noiseUnavailable(noise.reason)}</p>
          )}
          {hasSound && (
            <div id={soundId} hidden={!soundShown}>
              {soundShown && <SoundControl audio={audio} onRoute={onAudioRoute} onOutput={onAudioOutput} />}
            </div>
          )}
        </div>
        {!adding && share}

        <div className={cn("flex flex-none items-start", design === "route" ? "gap-2" : "justify-center gap-3", alone && KEYS_OVER, aside && ASIDE)}>
          <CallKey
            design={design}
            icon={muted ? <MicOffIcon width={18} height={18} /> : <MicIcon width={18} height={18} />}
            label={muted ? trc("Unmute", "call") : trc("Mute", "call")}
            pressed={muted}
            disabled={held}
            onClick={onMute}
          />
          {noise && (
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
          <CallKey design={design} tone="end" icon={<PhoneDownIcon width={18} height={18} />} label={trc("Leave", "call")} onClick={onLeave} />
        </div>
      </div>
      {confirmDialog}
    </section>
  );
}
