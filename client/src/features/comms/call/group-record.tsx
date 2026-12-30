/**
 * The record of a group call: when, how long, how it ended, its summary, its
 * transcript and who was there. The body of call-record.tsx for `kind = GROUP`,
 * in the same two shells.
 *
 * Everybody who was called to it may open it, somebody added from outside the
 * conversation included. The way to the conversation is only for its members,
 * and what was said is only for those who were on it: not for somebody the host
 * took out, who would read what was said after them (guide §3.8, chapter G4).
 */
import * as React from "react";
import { AccessLink } from "@/components/ui/access-link";
import { Avatar } from "@/components/ui/avatar";
import { Callout } from "@/components/ui/callout";
import { Panel } from "@/components/ui/panel";
import { Pill } from "@/components/ui/pill";
import { Record360Header } from "@/components/record-360";
import { ScreenError } from "@/components/connection/screen-error";
import { LoadingRow } from "@/components/ui/states";
import { dateTimeFmt } from "@/lib/format";
import type { GroupCallView } from "@/lib/group-call-api";
import { tr, trc, tv } from "@/lib/i18n";
import { getCallSummary, getChannel, type CallSpeaker, type CallSummaryView } from "@/lib/smartcomm-api";
import { callDuration } from "./call-labels";
import { provenanceLabel } from "./call-provenance";
import { myUserId, useCall } from "./call-session";
import { CallStatePill } from "./call-state-pill";
import { groupEndSentence, groupOutcome, groupTitle, placeWords, summaryIsWhere, wasOn } from "./group-labels";
import { peopleWords } from "./group-view";
import { CallSummaryEditor } from "./summary-draft";
import { SummaryWords } from "./summary-words";
import { TranscriptSection } from "./transcript-section";

/** Is this conversation one of the reader's own? Nothing is offered until it is known. */
function useMayOpen(groupId: string | null): boolean {
  const [may, setMay] = React.useState(false);
  React.useEffect(() => {
    setMay(false);
    if (!groupId) return;
    let here = true;
    getChannel(groupId).then(() => here && setMay(true), () => {
      /* @silent:parse — not a member, or no answer: the link is left out. */
    });
    return () => {
      here = false;
    };
  }, [groupId]);
  return may;
}

/** The summary as everybody who was on it reads it, once it is final. */
function SummaryOnRecord({ callId }: { callId: string }) {
  const [view, setView] = React.useState<CallSummaryView | null>(null);
  const [error, setError] = React.useState(false);
  const load = React.useCallback(() => {
    setError(false);
    getCallSummary(callId).then(setView, () => setError(true));
  }, [callId]);
  React.useEffect(load, [load]);
  if (error) return <ScreenError message={tr("The summary could not be loaded.")} what={tr("Call Summary")} onRetry={load} />;
  if (!view) return <LoadingRow />;
  if (!view.summary) return null;
  const nameOf = (side: CallSpeaker | null) => view.people?.find((p) => p.side === side)?.name || null;
  return (
    <div>
      <p className="text-micro text-muted-foreground">{provenanceLabel(view.summary.provenance)}</p>
      <SummaryWords summary={view.summary} who={nameOf} />
      <p className="mt-3 text-xs text-muted-foreground">
        {view.summary.draft_status === "KEPT"
          ? tr("This summary stays on the call's record. It is not sent to a conversation.")
          : tr("This summary has been sent to the conversation.")}
      </p>
    </div>
  );
}

const ASK_AGAIN_MS = 15_000;

export function GroupRecord({ call, variant, onChanged }: { call: GroupCallView; variant: "page" | "modal"; onChanged?: () => void }) {
  const me = myUserId();
  const { summaryTick } = useCall();
  const summary = summaryIsWhere(call, me);
  const again = React.useRef(onChanged);
  again.current = onChanged;
  // It is told when the summary is there; one that never hears it asks.
  const heard = React.useRef(summaryTick);
  React.useEffect(() => {
    if (heard.current === summaryTick) return;
    heard.current = summaryTick;
    again.current?.();
  }, [summaryTick]);
  React.useEffect(() => {
    if (summary.at !== "coming") return;
    const timer = setInterval(() => again.current?.(), ASK_AGAIN_MS);
    return () => clearInterval(timer);
  }, [summary.at]);
  const mayOpen = useMayOpen(call.group_id);
  const live = call.status === "RINGING" || call.status === "IN_CALL";
  const people = [...call.people].sort((a, b) => a.seat - b.seat);
  const on = people.filter((p) => wasOn(call, p)).length;
  const why = groupEndSentence(call.end_reason);
  const photos = Object.fromEntries(people.map((p) => [`p${p.seat}`, p.avatar_ref]));
  const pill = summary.transcript ? <CallStatePill state={call.transcription_state} partial={!!call.draft_status} /> : null;
  const meta = [
    dateTimeFmt(call.started_at), callDuration(call.duration_seconds), groupOutcome(call), on ? peopleWords(on) : null,
  ];
  return (
    <div className="space-y-4">
      {variant === "page" ? (
        <Record360Header title={tv("Group call: {{name}}", { name: groupTitle(call, me) })} pills={pill} meta={meta} />
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-sm text-muted-foreground">{meta.filter(Boolean).join(" · ")}</p>
          {pill}
        </div>
      )}
      {why && <Callout tone="info">{why}</Callout>}
      {mayOpen && (
        <p className="text-sm">
          <AccessLink to={`/comms?channel=${call.group_id}`} className="text-primary-ink hover:underline">
            {tr("Open the Conversation")}
          </AccessLink>
        </p>
      )}
      <Panel title={tr("Call Summary")}>
        {summary.at === "draft" ? <CallSummaryEditor callId={call.call_id} onChanged={onChanged} refreshKey={summaryTick} />
          : summary.at === "record" ? <SummaryOnRecord key={call.draft_status} callId={call.call_id} />
            : <p className="text-sm text-muted-foreground">{summary.words}</p>}
      </Panel>
      {summary.transcript && <TranscriptSection callId={call.call_id} onCall photos={photos} />}
      <Panel title={tr("People")}>
        <ul className="divide-y divide-border">
          {people.map((p) => (
            <li key={p.user_id} className="flex min-w-0 items-center gap-3 py-2 first:pt-0 last:pb-0">
              <Avatar name={p.name || tr("Someone")} src={p.avatar_ref} />
              <span className="min-w-0 flex-1">
                <span className="block break-words text-sm font-medium text-foreground">
                  {p.user_id === me ? tr("You") : p.name || tr("Someone")}
                </span>
                <span className="block text-xs text-muted-foreground">{placeWords(p, live)}</span>
              </span>
              {p.user_id === call.host_id && <Pill tone="mute">{trc("Host", "call")}</Pill>}
            </li>
          ))}
        </ul>
      </Panel>
    </div>
  );
}
