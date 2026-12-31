/**
 * How a call reads in the Calls list and on its page. Pure, so the list, the
 * record and their tests share one vocabulary.
 */
import { tn, tr, trc, tv } from "@/lib/i18n";
import { dateDmy, timeFmt } from "@/lib/format";
import type { Tone } from "@/components/ui/pill";
import type {
  Call, CallListRow, CallSpeaker, CallTranscriptGap, CallTranscriptState, CallVoice, CallVoiceHeard, ChatCall,
} from "@/lib/smartcomm-api";

/** The other person's name, from this user's side of the call. */
export function peerOf(call: Pick<Call, "caller_id" | "caller_name" | "callee_name">, me: string | null): string | null {
  return (call.caller_id === me ? call.callee_name : call.caller_name) || null;
}

/**
 * A call's length, labelled: "17 min 33 s", "45 s", "1 h 2 min 5 s", or null
 * for a call that never connected (CALL-05). A bare "17:33" beside a date read
 * as the time of day, so the units are always written. The same words in
 * French ("min", "s", "h" are SI symbols), so no translation is needed.
 */
export function callDuration(seconds?: number | null): string | null {
  const s = Math.max(0, Math.round(Number(seconds) || 0));
  if (!s) return null;
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  if (h) return `${h} h ${m} min ${r} s`;
  if (m) return `${m} min ${r} s`;
  return `${r} s`;
}

/**
 * When a call started, in the reader's own time zone, day-first:
 * "16/12/2026, 23:11". Null when the row has no start.
 */
export function callStartedAt(iso?: string | null): string | null {
  if (!iso) return null;
  const when = dateDmy(iso);
  if (when === "—") return null;
  return `${when}, ${timeFmt(iso)}`;
}

/** What the labels below read of a call, whichever screen it is on. */
type HowItEnded = {
  status: string;
  end_reason?: string | null;
  connected_at?: string | null;
  duration_seconds?: number | null;
};

/**
 * True for a call that took place and whose connection was lost. Such a call
 * is never "failed" (owner, 29/12/2026): failed is only a call that never
 * connected. Until that day the server stored every lost call FAILED, so a
 * FAILED call with an answer and a length is read the same way. An answered
 * call whose sound never came has no length (smartcomm.call.service).
 */
export function callWasLost(call: HowItEnded): boolean {
  if (call.status === "ENDED") return call.end_reason === "disconnected";
  return call.status === "FAILED" && !!call.connected_at && Number(call.duration_seconds) > 0;
}

/** The three the server counts toward the unread badge (smartcomm.repo
 *  MISSED_STATUSES), for the person they rang. A declined call is a choice. */
const MISSED = new Set(["NO_ANSWER", "CANCELLED", "BUSY"]);

/** It took place, and ended because one of the two did not come back to it
 *  within the five minutes a hold may last (owner, 29/12/2026). */
const leftOnHold = (call: HowItEnded) => call.end_reason === "hold_timeout";

/** Call Back is offered on a call this reader missed, and to both on one that
 *  neither of them ended: lost, or left on hold. */
export function offersCallBack(call: HowItEnded, isCaller: boolean): boolean {
  return callWasLost(call) || leftOnHold(call) || (!isCaller && MISSED.has(call.status));
}

/** What happened to the call, in the reader's words. */
export function callOutcome(call: HowItEnded, isCaller: boolean): string {
  if (callWasLost(call)) return tr("Connection lost");
  switch (call.status) {
    case "RINGING": return tr("Ringing");
    case "IN_CALL": return tr("In progress");
    case "NO_ANSWER": return isCaller ? tr("No answer") : tr("Missed");
    case "CANCELLED": return isCaller ? tr("Cancelled") : tr("Missed");
    case "DECLINED": return tr("Declined");
    case "BUSY": return isCaller ? trc("Busy", "call") : tr("Missed");
    case "FAILED": return call.end_reason === "ice_failed" ? tr("Connection failed") : tr("Could not connect");
    default:
      if (call.end_reason === "max_duration") return tr("Ended at the time limit");
      if (leftOnHold(call)) return tr("Ended on hold");
      if (call.end_reason === "became_group") return tr("Became a group call");
      return tr("Ended");
  }
}

/**
 * Why a call ended, as a sentence, for the call's own page (audit D1's three
 * server-side enders plus the engine's).
 *
 * Only for the endings a person did not choose. A call someone hung up needs
 * no explanation, and a sentence under every call would make the one that
 * matters invisible. Returns null when there is nothing worth saying.
 *
 * This exists because the alternative is a support ticket: "the call just
 * stopped" is indistinguishable, from the outside, from a hang-up, a network
 * drop and the 30-minute cap, and the reason was previously only in a
 * database column.
 */
export function endReasonSentence(call: HowItEnded, isCaller: boolean): string | null {
  if (callWasLost(call)) {
    return tr("This call ended because the connection between the two devices was lost and did not come back. What was said until then is kept.");
  }
  switch (call.end_reason) {
    case "max_duration":
      return tr("This call reached the 30-minute limit and was ended automatically.");
    case "hold_timeout":
      return tr("This call was on hold for 5 minutes, so it was ended automatically. What was said until then is kept.");
    case "became_group":
      return tr("Somebody was added to this call, and it went on as a group call.");
    case "ice_failed":
      return tr("The audio connection could not be established. This is usually a network that blocks direct connections; if it keeps happening, your administrator may need to configure the call relay.");
    case "no_answer":
      return tr("Nobody answered within a minute.");
    case "busy":
      return isCaller ? tr("The person was already on another call.") : tr("You were on another call when this one came.");
    default:
      return null;
  }
}

/**
 * The one line for a call that never connected (audit C1): nothing was
 * recorded, so there is no summary to wait for and no transcript to open.
 * Null for a call that connected, or one still ringing or under way.
 *
 * `connected_at` decides, not the status alone: the server finalises a record
 * only for a call that connected (smartcomm.call.service, the terminal
 * transition), so a missed or declined call would otherwise read
 * "Transcribing the call…" for ever.
 */
export function notConnectedSentence(
  call: Pick<Call, "status" | "connected_at">,
  isCaller: boolean,
): string | null {
  if (call.connected_at) return null;
  switch (call.status) {
    case "NO_ANSWER":
      return isCaller ? tr("Nobody answered, so nothing was recorded.") : tr("You missed this call, so nothing was recorded.");
    case "CANCELLED":
      return isCaller
        ? tr("You cancelled the call before it was answered, so nothing was recorded.")
        : tr("You missed this call, so nothing was recorded.");
    case "DECLINED":
      return isCaller ? tr("The call was declined, so nothing was recorded.") : tr("You declined this call, so nothing was recorded.");
    case "BUSY":
      return isCaller
        ? tr("They were on another call, so nothing was recorded.")
        : tr("You were on another call, so nothing was recorded.");
    case "FAILED":
      return tr("The call could not connect, so nothing was recorded.");
    default:
      return null;
  }
}

/** The record pipeline's state as a label and a tone, or null when there is nothing to say. */
export function stateBadge(state?: CallTranscriptState | null, partial = false): { label: string; tone: Tone } | null {
  switch (state) {
    case "PENDING":
    case "PROCESSING": return { label: tr("Transcribing…"), tone: "blue" };
    case "TRANSCRIPTION_FAILED": return partial ? { label: tr("Transcript Incomplete"), tone: "warn" } : { label: tr("Transcript Failed"), tone: "bad" };
    case "NO_RECORDING": return { label: tr("Not Recorded"), tone: "mute" };
    default: return null;
  }
}

/** Whose words they are: their name, else what they were on a call of two. */
export function speakerName(side: CallSpeaker, name?: string | null): string {
  if (name) return name;
  return side === "caller" ? tr("Caller") : side === "callee" ? tr("Person Called") : tr("Someone");
}

/** Why somebody who was on a group is not in its transcript; null when they are. */
export function heardWords(status: CallVoiceHeard["status"]): string | null {
  switch (status) {
    case "SAID_NOTHING": return tr("Did not speak");
    case "NOT_RECORDED": return tr("Not recorded: nothing came from their device");
    case "NOT_TRANSCRIBED": return tr("Their words could not be transcribed");
    case "PENDING": return tr("Their words are still being transcribed");
    case "NOTHING_TO_RECORD": return tr("Not on the call, or only for a moment, while it was recorded");
    case "ERASED": return tr("Their words were deleted");
    case "DELETED": return tr("Their words were deleted: the time your company keeps them has passed");
    default: return null;
  }
}

/** The summary's badge on a list row: what, if anything, is waiting for this user. */
export function summaryBadge(row: Pick<CallListRow, "draft_status" | "summary_update_available">, isCaller: boolean): { label: string; tone: Tone } | null {
  if (!isCaller || !row.draft_status) return null;
  if (row.draft_status === "PENDING_REVIEW") return { label: tr("Summary to Review"), tone: "warn" };
  if (row.draft_status === "SENT" && row.summary_update_available) return { label: tr("Update Available"), tone: "warn" };
  if (row.draft_status === "SENT") return { label: tr("Summary Sent"), tone: "ok" };
  return null;
}

/** A group's: the starter's as above, and for everybody else on it where it is to be read. */
export function groupSummaryBadge(
  row: Pick<CallListRow, "draft_status" | "summary_update_available"> & { may_read?: boolean }, isCaller: boolean,
): { label: string; tone: Tone } | null {
  if (row.may_read === false) return null;
  if (row.draft_status === "KEPT" || (!isCaller && row.draft_status === "SENT")) return { label: tr("Summary Ready"), tone: "ok" };
  return summaryBadge(row, isCaller);
}

/** "02:05" from seconds into a side's recording. */
export function clockOf(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}

/**
 * The minutes with no transcript, for the caller (the editor is the caller's):
 * "02:00 to 04:00 on your side", in a group "02:00 to 04:00 (Berthe)". Empty when
 * nothing is missing.
 */
export function gapsSentence(gaps: CallTranscriptGap[], people: CallVoice[] | null = null): string {
  if (!gaps.length) return "";
  const spans = gaps
    .map((g) => {
      const span = { from: clockOf(g.from_s), to: clockOf(g.to_s) };
      if (people) return tv("{{from}} to {{to}} ({{name}})", { ...span, name: speakerName(g.side, people.find((p) => p.side === g.side)?.name) });
      return tv(g.side === "caller" ? "{{from}} to {{to}} on your side" : "{{from}} to {{to}} on their side", span);
    })
    .join(", ");
  return tv("Not transcribed: {{spans}}. The draft says so. A settings administrator who was on this call can re-run those minutes from the call record.", { spans });
}

/**
 * Why a call's transcript is incomplete, in words (audit N4). The server sends
 * a code (C11), never a provider's own message.
 */
export function transcriptionReasonSentence(reason: string | null | undefined, group = false): string | null {
  switch (reason) {
    case "SIDE_NOT_RECORDED":
      if (group) return tr("Somebody on this call was not recorded, so the transcript does not have their words.");
      return tr("One side of this call was not recorded, so the transcript has only the other side.");
    case "PARTS_NOT_TRANSCRIBED":
      return tr("Part of this call could not be transcribed.");
    case "OVER_BUDGET":
      return tr("Part of this call was not transcribed: your company's daily call transcription allowance was used up.");
    case "TRANSCRIPTION_FAILED":
      return tr("This call could not be transcribed.");
    default:
      return null;
  }
}

/**
 * True when a transcript should be drawn as a conversation: the times of its
 * sentences were kept, so there are turns in order. A call transcribed before
 * that has none and keeps its two blocks (transcript-conversation.tsx).
 */
export function isConversation(view: { timed?: boolean; turns?: unknown[] } | null | undefined): boolean {
  return !!view && view.timed === true && Array.isArray(view.turns) && view.turns.length > 0;
}

/** "45 sec", "4 min": how long a call lasted, said the way a chat says it. */
export function callLengthWords(seconds?: number | null): string | null {
  const s = Math.max(0, Math.round(Number(seconds) || 0));
  if (!s) return null;
  if (s < 60) return tv("{{count}} sec", { count: s });
  return tv("{{count}} min", { count: Math.round(s / 60) });
}

/**
 * How a call reads INSIDE a chat: the list's preview line and the thread's call
 * line (owner decision, 8 Dec 2026: WhatsApp's "Missed voice call"). From the
 * reader's side, so the same call is "Missed voice call" to the person it rang
 * and "Voice call, no answer" to the person who rang.
 *
 * `missed` is what the Calls list calls "Missed" (MISSED above).
 */
export function chatCallLabel(
  call: HowItEnded & { caller_id: string; callee_id: string | null },
  me: string | null,
): { text: string; missed: boolean; outgoing: boolean; callBack: boolean } {
  const outgoing = !!me && call.caller_id === me;
  const missed = !outgoing && MISSED.has(call.status);
  const callBack = offersCallBack(call, outgoing);
  const length = callLengthWords(call.duration_seconds);
  if (callWasLost(call)) {
    const text = length ? tv("Voice call, {{length}}, connection lost", { length }) : tr("Voice call, connection lost");
    return { text, missed, outgoing, callBack };
  }
  if (leftOnHold(call)) {
    const text = length ? tv("Voice call, {{length}}, ended on hold", { length }) : tr("Voice call, ended on hold");
    return { text, missed, outgoing, callBack };
  }
  let text: string;
  switch (call.status) {
    case "RINGING":
      text = tr("Voice call, ringing");
      break;
    case "IN_CALL":
      text = tr("Voice call in progress");
      break;
    case "NO_ANSWER":
    case "CANCELLED":
      text = outgoing
        ? call.status === "NO_ANSWER" ? tr("Voice call, no answer") : tr("Cancelled voice call")
        : tr("Missed voice call");
      break;
    case "DECLINED":
      text = outgoing ? tr("Voice call declined") : tr("Declined voice call");
      break;
    case "BUSY":
      text = outgoing ? tr("Voice call, busy") : tr("Missed voice call");
      break;
    case "FAILED":
      text = tr("Voice call failed");
      break;
    default:
      text = outgoing ? tr("Outgoing voice call") : tr("Incoming voice call");
      if (length) text = `${text}, ${length}`;
  }
  return { text, missed, outgoing, callBack };
}

/** Everybody who was on it, the ones who came for a minute included. */
export const wereOnIt = <P extends { joined_at?: string | null }>(people: P[] | undefined): P[] =>
  (people || []).filter((p) => !!p.joined_at);

/**
 * A group call inside its conversation: "Group call, 12 min, 5 people". Never
 * missed and never "yours": the conversation had a call. It is the way to the
 * record only for those who were on it (`mine`), as the server has it.
 */
export function groupCallLabel(
  call: HowItEnded & Pick<ChatCall, "people">,
  me: string | null,
): { text: string; mine: boolean } {
  const on = wereOnIt(call.people);
  const mine = !!me && on.some((p) => p.user_id === me);
  if (call.status === "RINGING" || call.status === "IN_CALL") return { text: tr("Group call in progress"), mine: false };
  if (!call.connected_at) return { text: tr("Group call, nobody joined"), mine };
  if (call.end_reason === "call_server") {
    const cut = callLengthWords(call.duration_seconds);
    return { text: cut ? tv("Group call, {{length}}, connection lost", { length: cut }) : tr("Group call, connection lost"), mine };
  }
  const length = callLengthWords(call.duration_seconds) || tv("{{count}} sec", { count: 0 });
  return { text: tn(on.length, "Group call, {{length}}, {{n}} person", "Group call, {{length}}, {{n}} people", { length }), mine };
}
