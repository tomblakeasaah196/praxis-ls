/**
 * The transcript on a call's own page, loaded when it is asked for: the minutes
 * that are missing, the conversation, and in a group who is not in it and why.
 * For a call of two (call-record.tsx) and a group (group-record.tsx).
 */
import * as React from "react";
import { tr, tv } from "@/lib/i18n";
import { Panel } from "@/components/ui/panel";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { useToast } from "@/components/ui/toast";
import { useCan } from "@/lib/route-access";
import { LoadingRow } from "@/components/ui/states";
import { ScreenError } from "@/components/connection/screen-error";
import * as api from "@/lib/smartcomm-api";
import { isOneOfTwo, type CallSpeaker, type CallTranscriptView } from "@/lib/smartcomm-api";
import { clockOf, isConversation, speakerName } from "./call-labels";
import { NotInTranscript, RecordingStartedAt, TranscriptConversation } from "./transcript-conversation";

/** Each time somebody comes into a group their parts begin after another hundred:
 *  103 is the third of the second time. */
const STAY_NUMBERS = 100;

/**
 * The minutes with no transcript. A part that failed on both providers is
 * never retried automatically (owner decision O1); a settings administrator
 * who was on the call can run it once more from here. That is the server's
 * rule (`POST …/rerun` needs MOD-70 edit and a participant, audit C2), so the
 * button is drawn on the same two conditions and not for a reader of Settings.
 */
function MissingMinutes({ callId, view, onCall, onRerun }: {
  callId: string;
  view: CallTranscriptView;
  /** The reader was on it. */
  onCall: boolean;
  onRerun: () => void;
}) {
  const toast = useToast();
  const can = useCan("MOD-70");
  const canRerun = onCall && can("edit");
  const [queued, setQueued] = React.useState<string[]>([]);
  const gaps = view.gaps || [];
  if (!gaps.length) return null;
  const nameOf = (side: CallSpeaker) => speakerName(side, view.people?.find((p) => p.side === side)?.name);
  const partOf = (side: CallSpeaker, n: number) =>
    (view.recording || []).find((p) => p.side === side && p.part_index === n);
  const rerun = async (side: CallSpeaker, n: number) => {
    try {
      await api.rerunCallPart(callId, side, n);
      setQueued((q) => [...q, `${side}:${n}`]);
      toast.success(tr("Sent for transcription again. The transcript updates when it is done."));
      onRerun();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : tr("Could not re-run that part."));
    }
  };
  return (
    <Callout tone="warn">
      <p>{tr("Some minutes of this call could not be transcribed:")}</p>
      <ul className="mt-1 space-y-1">
        {gaps.map((g) => (
          <li key={`${g.side}-${g.from_s}`} className="flex flex-wrap items-center gap-2">
            <span>
              {nameOf(g.side)} · {clockOf(g.from_s)}–{clockOf(g.to_s)}
            </span>
            {canRerun && g.parts.map((n) => {
              const p = partOf(g.side, n);
              if (!p || p.status !== "FAILED" || p.purged) return null;
              const done = queued.includes(`${g.side}:${n}`);
              return (
                <Button key={n} size="sm" variant="outline" icon={null} disabled={done}
                  onClick={() => void rerun(g.side, n)}>
                  {done ? tr("Queued") : tv("Re-run Part {{n}}", { n: isOneOfTwo(g.side) ? n : n % STAY_NUMBERS })}
                </Button>
              );
            })}
          </li>
        ))}
      </ul>
    </Callout>
  );
}

/** The attributed transcript, loaded when asked for. */
export function TranscriptSection({ callId, onCall, photos }: {
  callId: string;
  onCall: boolean;
  /** A group's photos, by side. */
  photos?: Record<string, string | null | undefined>;
}) {
  const [open, setOpen] = React.useState(false);
  const [view, setView] = React.useState<CallTranscriptView | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  const load = React.useCallback(() => {
    setError(null);
    api.getCallTranscript(callId)
      .then(setView)
      .catch(() => setError(tr("The transcript is not available.")));
  }, [callId]);

  React.useEffect(() => {
    if (open && !view) load();
  }, [open, view, load]);

  return (
    <Panel
      title={tr("Transcript")}
      action={
        <Button variant="outline" size="sm" icon={null} onClick={() => setOpen((o) => !o)}>
          {open ? tr("Hide Transcript") : tr("Show Transcript")}
        </Button>
      }
    >
      {open && error && <ScreenError message={error} what={tr("Transcript")} onRetry={load} />}
      {open && !error && !view && <LoadingRow />}
      {open && view && <RecordingStartedAt view={view} className="mb-3 text-sm" />}
      {open && view && <div className="mb-3"><MissingMinutes callId={callId} view={view} onCall={onCall} onRerun={load} /></div>}
      {open && view && (
        view.sides.every((s) => !s.parts.length) ? (
          <p className="text-sm text-muted-foreground">{tr("No words were transcribed for this call.")}</p>
        ) : isConversation(view) ? (
          // Who said what, in order. A call with no sentence times keeps the
          // two blocks below (transcript-conversation.tsx).
          <TranscriptConversation turns={view.turns || []} photos={photos} />
        ) : (
          <div className="space-y-4">
            {view.sides.filter((s) => s.parts.length).map((s) => (
              <section key={s.side}>
                <h3 className="text-sm font-semibold text-foreground">
                  {isOneOfTwo(s.side) ? `${speakerName(s.side)}${s.name ? ` · ${s.name}` : ""}` : speakerName(s.side, s.name)}
                </h3>
                <div className="mt-1 space-y-1">
                  {s.parts.map((p) => (
                    <p key={p.part_index} className="text-sm text-foreground">
                      <span className="text-micro uppercase text-muted-foreground">{p.language}</span>{" "}
                      {p.text}
                      {!p.certified && (
                        <span className="text-micro text-muted-foreground"> ({tr("from the browser capture, unverified")})</span>
                      )}
                    </p>
                  ))}
                </div>
              </section>
            ))}
          </div>
        )
      )}
      {open && view?.people && <div className="mt-4 empty:hidden"><NotInTranscript people={view.people} gaps={view.gaps} /></div>}
    </Panel>
  );
}
