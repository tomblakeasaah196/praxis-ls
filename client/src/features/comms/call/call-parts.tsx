/**
 * Pieces every call surface shares (calls audit PR-6): the clock, the
 * recording notice, the quality line, the other side's microphone, the sound
 * control and the noise filter's honest status. Solid, token-coloured, in the
 * layout flow (F1, F2, F3).
 */
import { tr, tv } from "@/lib/i18n";
import { cn } from "@/lib/cn";
import { MicOffIcon, PhoneIcon } from "@/components/ui/icons";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { Checkbox } from "@/components/ui/checkbox";
import { InfoHint } from "@/components/ui/info-hint";
import { Field } from "@/components/ui/modal";
import { Select } from "@/components/ui/select";
import { Segmented } from "@/components/ui/segmented";
import type { QualitySample } from "./call-engine";
import type { AudioState, PhoneRoute } from "./audio-route";
import type { Phase } from "./call-session";
import { useKeepScreenOnNote } from "./call-awake";
import { qualityWords } from "./call-time";

/** A filled red dot while the call is recorded, an empty one while it is not. */
function RecordingDot({ on }: { on: boolean }) {
  return <span aria-hidden className={cn("inline-block h-2 w-2 flex-none rounded-full", on ? "bg-destructive" : "border border-current")} />;
}

/**
 * Whether the call is recorded, on every surface a call has and to everyone on
 * it (G0; owner, 29/12/2026): before the answer and during the whole call. It is
 * said both ways, so that no line at all never has to be read as an answer. The
 * line is announced, and again when it changes. What is done with the recording
 * is behind the ⓘ; which companies do it is on Settings → Calls. `started` is
 * the moment after it was turned on during the call. `theirs`: about the call of
 * somebody who waits, beside the words about the one that is on. `group`: more
 * than two people are told.
 */
export function RecordingNotice({ recorded, started = false, theirs = false, group = false, className }: {
  recorded: boolean; started?: boolean; theirs?: boolean; group?: boolean; className?: string;
}) {
  const words = theirs
    ? (recorded ? tr("Their call is recorded.") : tr("Their call is not recorded."))
    : !recorded ? tr("This call is not recorded.") : started ? tr("Recording started") : tr("This call is recorded.");
  return (
    <div className={cn("flex min-w-0 items-center gap-1.5 text-label text-muted-foreground", className)} data-call-recorded={recorded ? "true" : "false"}>
      <p role="status" className="flex min-w-0 items-center gap-1.5">
        <RecordingDot on={recorded} />
        <span className="min-w-0">{words}</span>
      </p>
      {recorded && (
        <InfoHint label={tr("About Recording")} panelClassName="z-[80]">
          {group
            ? tr("Everyone on the call is told. The recording is turned into a transcript and a summary, with outside services your company uses.")
            : tr("You are both told. The recording is turned into a transcript and a summary, with outside services your company uses.")}
        </InfoHint>
      )}
    </div>
  );
}

/**
 * The caller's own control (G0): a tick while it rings, both ways, and during
 * the call a button that turns the recording on. There is no way to turn it off,
 * so once it records nothing is offered. Only the caller of a call their company
 * can record ever has `choice`.
 */
export function RecordingChoice({
  phase, choice, recorded, busy = false, problem = null, onChoose, className,
}: {
  phase: Phase;
  choice: boolean;
  recorded: boolean;
  busy?: boolean;
  problem?: string | null;
  onChoose: (on: boolean) => void;
  className?: string;
}) {
  if (!choice) return null;
  const tick = phase === "outgoing";
  const button = phase === "in_call" && !recorded;
  if (!tick && !button && !problem) return null;
  return (
    <div className={cn("flex flex-col items-start gap-2", className)} data-call-record-choice={tick ? "tick" : button ? "button" : "none"}>
      {tick && <Checkbox checked={recorded} onCheckedChange={onChoose} label={tr("Record This Call")}
        /* One line, so the box sits on it; a finger's height on a phone; an
           outline that is seen on the call's dark ground when it is not ticked. */
        className="items-center [&_button]:mt-0 [&_button]:border-muted-foreground [&_label]:py-3 sm:[&_label]:py-1" />}
      {button && (
        // @access:open the caller's own call: turning its recording on needs only the Calls view that placed it, and the server refuses anyone but the caller.
        <Button variant="outline" size="sm" loading={busy} onClick={() => onChoose(true)} icon={<RecordingDot on />}>
          {tr("Record This Call")}
        </Button>
      )}
      {problem && <Callout tone="bad" className="self-stretch text-left">{problem}</Callout>}
    </div>
  );
}

const QUALITY: Record<QualitySample["state"], { bars: number; ink: string }> = {
  good: { bars: 3, ink: "bg-ok" },
  fair: { bars: 2, ink: "bg-warn" },
  poor: { bars: 1, ink: "bg-bad" },
};
/** There is no sound and it is being brought back (point 14), on every surface
 *  of the call. The live region stays; only the word comes and goes. */
export function ReconnectingLine({ on, className }: { on: boolean; className?: string }) {
  return (
    <p role="status" data-call-reconnecting={on ? "true" : "false"} className={cn("text-label text-warn", className)}>
      {on ? tr("Reconnecting…") : null}
    </p>
  );
}

const BAR_HEIGHT = ["h-[5px]", "h-2", "h-[11px]"];

/** The three bars alone. Whoever draws them says the words beside them. */
export function QualityBars({ state, className }: { state: QualitySample["state"]; className?: string }) {
  const { bars, ink } = QUALITY[state];
  return (
    <span aria-hidden className={cn("flex items-end gap-[2px]", className)} data-call-bars={bars}>
      {BAR_HEIGHT.map((height, i) => (
        <span key={height} className={cn("w-[3px] rounded-[1px]", height, i < bars ? ink : "bg-border")} />
      ))}
    </span>
  );
}

/** The link quality from getStats (§3.4): bars, colour AND words, never colour alone. */
export function QualityLine({ quality, className }: { quality: Pick<QualitySample, "state">; className?: string }) {
  return (
    <p className={cn("flex items-center justify-center gap-1.5 text-label text-muted-foreground", className)} aria-live="polite">
      <QualityBars state={quality.state} />
      {qualityWords(quality.state)}
    </p>
  );
}

/**
 * The other side's microphone is muted (`call:mute`): the reason for the
 * silence, said in words beside an icon. Without it a muted colleague and a
 * dead line look the same.
 *
 * The live region is ALWAYS in the tree and only its content comes and goes,
 * which is what makes a screen reader announce the sentence when it appears.
 * Empty, it has no height, so it takes no room in the flow. `name` is left
 * out where the person's name is already the line above (the bar, the strip).
 *
 * It wraps and is never truncated: the sentence ends in "muted", and an
 * ellipsis there leaves a line that says nothing.
 */
export function PeerMutedLine({ muted, name, className }: { muted: boolean; name?: string | null; className?: string }) {
  return (
    <p aria-live="polite" data-call-peer-muted={muted ? "true" : "false"} className={cn("min-w-0 text-xs text-foreground", className)}>
      {muted && (
        <span className="mt-1 flex items-start gap-1.5">
          <MicOffIcon width={12} height={12} className="mt-0.5 flex-none" />
          <span className="min-w-0 break-words">
            {name ? tv("{{name}}'s microphone is muted", { name }) : tr("Their microphone is muted")}
          </span>
        </span>
      )}
    </p>
  );
}

/**
 * Somebody rang while this call was on, and was told it is busy (owner,
 * 29/12/2026): their name, quietly, for as long as the call lasts. The call
 * itself is in the list as a missed one, with Call Back. Like the line above,
 * the live region is always there and only its content comes and goes.
 */
export function CalledMeanwhileLine({ called, className }: { called: { name: string | null } | null | undefined; className?: string }) {
  return (
    <p aria-live="polite" data-call-meanwhile={called ? "true" : "false"} className={cn("min-w-0 text-xs text-foreground", className)}>
      {called && (
        <span className="mt-1 flex items-start gap-1.5">
          <PhoneIcon width={12} height={12} aria-hidden className="mt-0.5 flex-none" />
          <span className="min-w-0 break-words">
            {called.name ? tv("{{name}} called", { name: called.name }) : tr("Someone called")}
          </span>
        </span>
      )}
    </p>
  );
}

/** Why Answer did not take, on a phone that goes on ringing: said on the ring,
 *  beside the buttons, so Answer can be pressed again. */
export function AnswerProblem({ text }: { text: string | null | undefined }) {
  return text ? <Callout tone="bad">{text}</Callout> : null;
}

/** Said once per call, on a phone that will not keep its screen on (call-awake.ts). */
export function KeepScreenOnNote({ className }: { className?: string }) {
  if (!useKeepScreenOnNote()) return null;
  return (
    <Callout tone="warn" className={className}>
      {tr("Keep the screen on during this call. When it goes dark, this phone stops the microphone.")}
    </Callout>
  );
}

const ROUTE_LABEL: Record<PhoneRoute, string> = {
  speaker: "Speaker",
  earpiece: "Earpiece",
  headset: "Headset",
};

/**
 * Where the call's sound plays (audio-route.ts). One control or none: a
 * Speaker / Earpiece switch on an Android phone, an output device chooser on
 * a desktop that has more than one. A change that did not take says so in a
 * line under the control, and the sound stays where it was.
 */
export function SoundControl({
  audio, onRoute, onOutput,
}: {
  audio: AudioState;
  onRoute?: (route: PhoneRoute) => void;
  onOutput?: (deviceId: string) => void;
}) {
  if (audio.kind === "none") return null;
  return (
    <div className="flex flex-col" data-call-sound={audio.kind}>
      {audio.kind === "route" ? (
        <Segmented
          label={tr("Call Sound")}
          value={audio.current}
          onChange={(route) => onRoute?.(route)}
          className="self-start"
          options={audio.routes.map((r) => ({
            value: r.route,
            label: tr(ROUTE_LABEL[r.route]),
            disabled: audio.busy,
          }))}
        />
      ) : (
        <Field label={tr("Sound Output")}>
          <Select
            value={audio.current}
            disabled={audio.busy}
            onChange={(e) => onOutput?.(e.target.value)}
          >
            {audio.outputs.map((o, i) => (
              <option key={o.deviceId || "default"} value={o.deviceId}>
                {o.deviceId === "" ? tr("System Default") : o.label || tv("Output {{n}}", { n: i })}
              </option>
            ))}
          </Select>
        </Field>
      )}
      <p role="status" className="text-xs text-warn">
        {audio.failed && (
          <span className="mt-1 block">
            {tr("The sound could not be switched. It is still playing where it was.")}
          </span>
        )}
      </p>
    </div>
  );
}
