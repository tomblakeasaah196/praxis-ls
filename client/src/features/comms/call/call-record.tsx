/**
 * One call: who, when, how long, its summary and its transcript. The record
 * of the call; the draft itself is also pinned in the conversation (owner
 * decision O3), which is where the summary notification lands.
 *
 * The house record shape (FRONTEND_GUIDE §3.11): one body, `CallRecord`, in
 * two shells. `CallRecordPage` is the route `/comms/calls/:callId`;
 * `CallRecordModal` is the phone sheet the Calls list opens with `?focus=`.
 * The body fetches everything by id.
 */
import * as React from "react";
import { useParams } from "react-router-dom";
import { AccessLink } from "@/components/ui/access-link";
import { tr, tv } from "@/lib/i18n";
import { dateTimeFmt } from "@/lib/format";
import { Dialog } from "@/components/ui/dialog";
import { Panel } from "@/components/ui/panel";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { useToast } from "@/components/ui/toast";
import { useCan } from "@/lib/route-access";
import { LoadingRow } from "@/components/ui/states";
import { ScreenError } from "@/components/connection/screen-error";
import { Record360Header, Record360Page } from "@/components/record-360";
import * as api from "@/lib/smartcomm-api";
import type { Call, CallRecordSide, CallTranscriptView } from "@/lib/smartcomm-api";
import type { GroupCallView } from "@/lib/group-call-api";
import { myUserId } from "./call-session";
import { CallSummaryEditor } from "./summary-draft";
import {
  callDuration, callOutcome, clockOf, endReasonSentence, isConversation, notConnectedSentence, offersCallBack, peerOf,
} from "./call-labels";
import { CallBackButton } from "./call-back-button";
import { CallStatePill } from "./call-state-pill";
import { GroupRecord } from "./group-record";
import { RecordingStartedAt, TranscriptConversation } from "./transcript-conversation";

export const CALLS_PATH = "/comms/calls";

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
  /** The reader is the caller or the person called. */
  onCall: boolean;
  onRerun: () => void;
}) {
  const toast = useToast();
  const can = useCan("MOD-70");
  const canRerun = onCall && can("edit");
  const [queued, setQueued] = React.useState<string[]>([]);
  const gaps = view.gaps || [];
  if (!gaps.length) return null;
  const partOf = (side: CallRecordSide, n: number) =>
    (view.recording || []).find((p) => p.side === side && p.part_index === n);
  const rerun = async (side: CallRecordSide, n: number) => {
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
              {g.side === "caller" ? tr("Caller") : tr("Person Called")} · {clockOf(g.from_s)}–{clockOf(g.to_s)}
            </span>
            {canRerun && g.parts.map((n) => {
              const p = partOf(g.side, n);
              if (!p || p.status !== "FAILED" || p.purged) return null;
              const done = queued.includes(`${g.side}:${n}`);
              return (
                <Button key={n} size="sm" variant="outline" icon={null} disabled={done}
                  onClick={() => void rerun(g.side, n)}>
                  {done ? tr("Queued") : tv("Re-run Part {{n}}", { n })}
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
function TranscriptSection({ callId, onCall }: { callId: string; onCall: boolean }) {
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
          <TranscriptConversation turns={view.turns || []} />
        ) : (
          <div className="space-y-4">
            {view.sides.filter((s) => s.parts.length).map((s) => (
              <section key={s.side}>
                <h3 className="text-sm font-semibold text-foreground">
                  {s.side === "caller" ? tr("Caller") : tr("Person Called")}
                  {s.name ? ` · ${s.name}` : ""}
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
    </Panel>
  );
}

/** What the person called reads about the caller's summary (C8). */
function calleeSummaryLine(status: Call["draft_status"]): string {
  if (status === "SENT") return tr("The summary was sent to your conversation.");
  if (status === "DISCARDED") return tr("The caller chose not to send a summary.");
  return tr("The caller reviews and sends the summary; it appears in your conversation when they do.");
}

export function CallRecord({ callId, variant }: { callId: string; variant: "page" | "modal" }) {
  const [call, setCall] = React.useState<Call | GroupCallView | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  const load = React.useCallback(() => {
    setError(null);
    api.getCall(callId)
      .then(setCall)
      .catch((e: unknown) => setError(e instanceof Error ? e.message : tr("This call could not be loaded.")));
  }, [callId]);

  React.useEffect(() => {
    load();
  }, [load]);

  if (error) return <ScreenError message={error} what={tr("Call")} onRetry={load} />;
  if (!call) return <LoadingRow />;
  if (call.kind === "GROUP") return <GroupRecord call={call} variant={variant} />;

  const me = myUserId();
  const isCaller = call.caller_id === me;
  const onCall = isCaller || call.callee_id === me;
  const peer = peerOf(call, me) || tr("Unknown");
  // A call nobody answered has nothing to summarise or transcribe (C1): one
  // line, no transcript, and no editor polling for a draft that never comes.
  const notConnected = notConnectedSentence(call, isCaller);
  // A draft is shown whenever one exists: an old call whose only words came
  // from the retired browser capture is NO_RECORDING now, and still has one.
  const hasDraft = !!call.draft_status;
  const recorded = hasDraft
    || (call.recording_enabled !== false && call.transcription_state !== "NO_RECORDING");
  // Why the call ended, when nobody chose it (FN-2). Null for a hang-up.
  const endedSentence = endReasonSentence(call, isCaller);
  const failedWithoutDraft = !hasDraft && call.transcription_state === "TRANSCRIPTION_FAILED";
  const meta = [
    dateTimeFmt(call.started_at),
    callDuration(call.duration_seconds),
    callOutcome(call, isCaller),
    isCaller ? tr("You called") : tr("They called you"),
  ];

  return (
    <div className="space-y-4">
      {variant === "page" ? (
        <Record360Header
          title={tv("Call with {{name}}", { name: peer })}
          pills={notConnected ? null : <CallStatePill state={call.transcription_state} />}
          meta={meta}
        />
      ) : (
        // The phone sheet's title is the name; the line under it is the same
        // date, length and outcome the page's header carries (C8).
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-sm text-muted-foreground">{meta.filter(Boolean).join(" · ")}</p>
          {!notConnected && <CallStatePill state={call.transcription_state} />}
        </div>
      )}
      {endedSentence && <Callout tone="info">{endedSentence}</Callout>}
      <p className="flex items-center gap-2 text-sm">
        <AccessLink
          to={`/comms?channel=${call.group_id}${isCaller && call.draft_status === "PENDING_REVIEW" ? `&summary=${call.call_id}` : ""}`}
          className="text-primary-ink hover:underline"
        >
          {tr("Open the Conversation")}
        </AccessLink>
        {onCall && offersCallBack(call, isCaller) && <CallBackButton groupId={call.group_id} name={peerOf(call, me)} />}
      </p>
      <Panel title={tr("Call Summary")}>
        {notConnected ? (
          <p className="text-sm text-muted-foreground">{notConnected}</p>
        ) : !recorded ? (
          <p className="text-sm text-muted-foreground">
            {tr("This call was not recorded, so there is no summary.")}
          </p>
        ) : failedWithoutDraft ? (
          <p className="text-sm text-muted-foreground">
            {tr("The transcript could not be produced, so there is no summary.")}
          </p>
        ) : isCaller ? (
          <CallSummaryEditor callId={callId} onChanged={load} />
        ) : (
          <p className="text-sm text-muted-foreground">{calleeSummaryLine(call.draft_status)}</p>
        )}
      </Panel>
      {recorded && !notConnected && <TranscriptSection callId={callId} onCall={onCall} />}
    </div>
  );
}

/** `/comms/calls/:callId`: the desktop shell, and where the notification lands. */
export function CallRecordPage() {
  const { callId = "" } = useParams();
  return (
    <Record360Page basePath={CALLS_PATH} backLabel={tr("Calls")} id={callId}>
      <CallRecord callId={callId} variant="page" />
    </Record360Page>
  );
}

/** The phone sheet, opened from the Calls list with `?focus=`. */
export function CallRecordModal({
  id,
  title,
  onClose,
}: {
  id: string;
  /** From the list row, so the sheet names itself on the first frame. */
  title?: string | null;
  onClose: () => void;
}) {
  return (
    <Dialog open onClose={onClose} size="xl" title={title || tr("Call")}>
      <CallRecord callId={id} variant="modal" />
    </Dialog>
  );
}
