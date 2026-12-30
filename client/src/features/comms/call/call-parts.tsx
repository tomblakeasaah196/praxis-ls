/**
 * Pieces every call surface shares (calls audit PR-6): the clock, the
 * recording notice, the quality line, the other side's microphone, the sound
 * control and the noise filter's honest status. Solid, token-coloured, in the
 * layout flow (F1, F2, F3).
 */
import { tr, trc, tv } from "@/lib/i18n";
import { cn } from "@/lib/cn";
import { MicOffIcon, PhoneIcon } from "@/components/ui/icons";
import { Callout } from "@/components/ui/callout";
import { InfoHint } from "@/components/ui/info-hint";
import { Field } from "@/components/ui/modal";
import { Select } from "@/components/ui/select";
import { Segmented } from "@/components/ui/segmented";
import type { QualitySample } from "./call-engine";
import type { AudioState, PhoneRoute } from "./audio-route";
import { useKeepScreenOnNote } from "./call-awake";

/**
 * That the call is recorded, in as few words as say it (decision row 5; F6;
 * owner, 26/12/2026). Everyone on a call must be told, and everyone is: the
 * line is always there and is announced. What is done with the recording is
 * behind the ⓘ, and which companies do it is on Settings → Calls, for the
 * people who administer it. `future` is the ring's version: the call WILL be
 * recorded if answered normally.
 */
export function RecordingNotice({ future = false }: { future?: boolean }) {
  return (
    <div className="flex min-w-0 items-center gap-1.5 text-label text-muted-foreground">
      <p role="status" className="flex min-w-0 items-center gap-1.5">
        <span aria-hidden className="inline-block h-2 w-2 flex-none rounded-full bg-destructive" />
        {future ? tr("Will be recorded") : trc("Recorded", "call")}
      </p>
      <InfoHint label={tr("About Recording")} panelClassName="z-[80]">
        {tr("You are both told. The recording is turned into a transcript and a summary, with outside services your company uses.")}
      </InfoHint>
    </div>
  );
}

const QUALITY: Record<QualitySample["state"], { bars: number; ink: string; words: string }> = {
  good: { bars: 3, ink: "bg-ok", words: "Good connection" },
  fair: { bars: 2, ink: "bg-warn", words: "Fair connection" },
  poor: { bars: 1, ink: "bg-bad", words: "Poor connection" },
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

/** The link quality from getStats (§3.4): bars, colour AND words, never colour alone. */
export function QualityLine({ quality }: { quality: QualitySample }) {
  const { bars, ink, words } = QUALITY[quality.state];
  return (
    <p className="flex items-center justify-center gap-1.5 text-label text-muted-foreground" aria-live="polite">
      <span aria-hidden className="flex items-end gap-[2px]">
        {BAR_HEIGHT.map((height, i) => (
          <span key={height} className={cn("w-[3px] rounded-[1px]", height, i < bars ? ink : "bg-border")} />
        ))}
      </span>
      {tr(words)}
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
