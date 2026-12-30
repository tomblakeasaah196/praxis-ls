/**
 * A call's transcript as a conversation: who said what, in order, with when.
 *
 * The server lays the two sides of a call on one clock and gathers what each
 * person said into turns (smartcomm.call.pipeline `buildTurns`). This draws
 * them: the time a turn began, the person, their words. It replaced "everything
 * the caller said, then everything the callee said", which a tenant read once
 * and asked for the order instead.
 *
 * Shown only when the transcript is `timed`. A call transcribed before the
 * times were kept has no turns, and both places that show a transcript keep
 * drawing its two blocks for it (owner decision: old calls stay as they are).
 */
import { tr, tv } from "@/lib/i18n";
import { cn } from "@/lib/cn";
import { Avatar } from "@/components/ui/avatar";
import { isOneOfTwo, type CallTranscriptGap, type CallTranscriptTurn, type CallTranscriptView, type CallVoiceHeard } from "@/lib/smartcomm-api";
import { clockOf, heardWords, speakerName } from "./call-labels";

/** The first line of a transcript whose recording was turned on during the call
 *  (G0): what was said before it is not missing, it was never recorded. */
export function RecordingStartedAt({ view, className }: { view: Pick<CallTranscriptView, "recording_started_s">; className?: string }) {
  if (!view.recording_started_s) return null;
  return (
    <p className={cn("text-muted-foreground", className)}>
      {tv("Recording started at {{time}}", { time: clockOf(view.recording_started_s) })}
    </p>
  );
}

/**
 * Who was on a group and is not in its transcript, and why: a name that is
 * nowhere in it would read as somebody who was not there, or was forgotten.
 * `gaps`: the missing minutes the page shows above. Whoever has some is named
 * with them, and is not named again here.
 */
export function NotInTranscript({ people = [], gaps = [], compact = false }: {
  people?: CallVoiceHeard[]; gaps?: CallTranscriptGap[]; compact?: boolean;
}) {
  if (people.length && people.every((p) => p.status === "DELETED")) {
    return <p className="text-sm text-muted-foreground">{tr("The words of this call were deleted: the time your company keeps them has passed.")}</p>;
  }
  const without = people.filter((p) => heardWords(p.status) && !gaps.some((g) => g.side === p.side));
  if (!without.length) return null;
  return (
    <section className={compact ? "text-xs" : "text-sm"} data-transcript="not-in-it">
      <p className="font-semibold text-foreground">{tr("Not in the Transcript")}</p>
      <ul className="mt-0.5 space-y-0.5">
        {without.map((p) => (
          <li key={p.side} className="break-words text-muted-foreground">
            <span className="text-foreground">{speakerName(p.side, p.name)}</span>
            {" · "}
            <span className={p.status === "NOT_RECORDED" || p.status === "NOT_TRANSCRIBED" ? "text-warn" : undefined}>{heardWords(p.status)}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function TranscriptConversation({ turns, compact = false, photos }: {
  turns: CallTranscriptTurn[];
  /** A group's photos, by side. */
  photos?: Record<string, string | null | undefined>;
  /** The card in a chat thread: the same conversation, a size smaller. */
  compact?: boolean;
}) {
  const body = compact ? "text-xs" : "text-sm";
  return (
    <ol className={cn("list-none", compact ? "space-y-2" : "space-y-3")} data-transcript="conversation">
      {turns.map((t, i) => {
        const who = speakerName(t.side, t.name);
        return (
          <li key={`${t.side}-${t.at_s}-${i}`} className="grid grid-cols-[2.75rem_minmax(0,1fr)] gap-x-3">
            <time className={cn("pt-0.5 font-mono tabular-nums text-muted-foreground", compact ? "text-micro" : "text-xs")}>
              {clockOf(t.at_s)}
            </time>
            <div className="min-w-0">
              {/* Two people, told apart by more than position: the caller's
                  name carries the accent ink, the callee's the plain one. A
                  group is told apart by its faces. */}
              <div className={cn("font-semibold", body, t.side === "caller" ? "text-primary-ink" : "text-foreground")}>
                {!compact && !isOneOfTwo(t.side) && (
                  <Avatar name={who} src={photos?.[t.side]} size="sm" className="mr-1.5 inline-flex h-5 w-5 align-text-bottom text-[9px]" />
                )}
                {who}
                {t.exact === false && !t.gap && (
                  <span className="ml-1.5 text-micro font-normal text-muted-foreground">{tr("time approximate")}</span>
                )}
              </div>
              {t.gap ? (
                <div className={cn("italic text-muted-foreground", body)}>
                  {tv("Not transcribed until {{time}}", { time: clockOf(t.to_s ?? t.at_s) })}
                </div>
              ) : (
                <div className={cn("whitespace-pre-wrap text-foreground", body)}>{t.text}</div>
              )}
            </div>
          </li>
        );
      })}
    </ol>
  );
}
