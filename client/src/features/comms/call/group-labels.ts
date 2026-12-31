/**
 * How a group call reads in the Calls list and on its own page, as call-labels.ts
 * does for a call of two. From this reader's side: the same call is "Missed" to
 * somebody it rang and "Ended" to those who were on it.
 */
import { tr, trc } from "@/lib/i18n";
import type { GroupCallView, GroupPerson } from "@/lib/group-call-api";
import { whoIsOn } from "./group-view";

/** The conversation it was in; one that grew from a call of two has none, and
 *  goes by the others who were asked in. */
export function groupTitle(call: Pick<GroupCallView, "channel_name" | "people">, me: string | null): string {
  if (call.channel_name) return call.channel_name;
  const others = call.people.filter((p) => p.user_id !== me).sort((a, b) => a.seat - b.seat);
  return whoIsOn(others.map((p) => p.name ?? null), others.length) || tr("Group Call");
}

const NOT_THERE = new Set(["RINGING", "BUSY", "MISSED", "DECLINED", "DND"]);
/** On it at some moment. Somebody who waited for it and never came was not. */
export const wasOn = (call: Pick<GroupCallView, "connected_at">, p: Pick<GroupPerson, "state">): boolean =>
  !!call.connected_at && !NOT_THERE.has(p.state);

export function groupOutcome(call: Pick<GroupCallView, "status" | "end_reason" | "my_state" | "connected_at">): string {
  if (call.status === "RINGING") return tr("Ringing");
  if (call.status === "IN_CALL") return tr("In progress");
  if (call.my_state === "MISSED" || call.my_state === "BUSY") return tr("Missed");
  if (call.my_state === "DECLINED") return tr("Declined");
  switch (call.status) {
    case "NO_ANSWER": return tr("No answer");
    case "CANCELLED": return tr("Cancelled");
    case "FAILED": return call.connected_at ? tr("Connection lost") : tr("Could not connect");
    default: return call.end_reason === "max_duration" ? tr("Ended at the time limit") : tr("Ended");
  }
}

/** Why it ended, where nobody on it simply left. */
export function groupEndSentence(reason: string | null | undefined): string | null {
  switch (reason) {
    case "ended_by_host": return tr("The host ended this call for everyone.");
    case "max_duration": return tr("This call reached the 30-minute limit and was ended automatically.");
    case "call_server": return tr("This call was cut because the call server stopped answering. It was not ended by anyone on it.");
    case "no_answer": return tr("Nobody came to this call.");
    default: return null;
  }
}

const SURELY_WRITTEN_MS = 60 * 60_000;

/**
 * Where this reader finds the summary: their own draft to check, on the record,
 * or nowhere yet, with the words that say why. `transcript`: there is one, or
 * there will be, and it is open to them.
 */
export function summaryIsWhere(
  call: Pick<GroupCallView, "status" | "connected_at" | "caller_id" | "from_call_id" | "my_state" | "may_read" | "recording_enabled" | "transcription_state"
    | "draft_status" | "summary_update_available" | "ended_at">,
  me: string | null,
  now = Date.now(),
): { at: "draft" | "record" | "coming" | "none"; words: string | null; transcript: boolean } {
  const { draft_status: draft, transcription_state: state } = call;
  const none = (words: string, transcript = false) => ({ at: "none" as const, words, transcript });
  if (!draft && (!call.recording_enabled || state === "NO_RECORDING")) return none(tr("This call was not recorded, so there is no summary."));
  if (call.may_read === false) {
    return none(call.my_state === "REMOVED"
      ? tr("You were taken out of this call, so its transcript and summary are not open to you.")
      : tr("Its summary and transcript are for the people who were on this call."));
  }
  if (call.status === "RINGING" || call.status === "IN_CALL") return none(tr("The summary is written once the call is over."));
  if (!call.connected_at) return none(tr("Nobody came to this call, so nothing was recorded."));
  if (!draft && state === "TRANSCRIPTION_FAILED") return none(tr("The transcript could not be produced, so there is no summary."), true);
  // One that grew from a call of two is sent nowhere: nobody has it to check.
  const mine = call.caller_id === me && !call.from_call_id;
  if (draft === "KEPT" || (draft === "SENT" && !(mine && call.summary_update_available))) return { at: "record", words: null, transcript: true };
  if (mine && draft) return { at: "draft", words: null, transcript: true };
  if (draft === "DISCARDED") return none(tr("The person who started the call chose not to send a summary."), true);
  // Transcribed long ago and no summary: there is none, or its time has passed.
  if (!draft && state === "CERTIFIED" && call.ended_at && now - new Date(call.ended_at).getTime() > SURELY_WRITTEN_MS) {
    return none(tr("There is no summary for this call."), true);
  }
  return {
    at: "coming", transcript: true,
    words: draft ? tr("The person who started the call checks the summary first. It appears here once they have sent it.")
      : tr("The summary is being written. It appears here when it is ready."),
  };
}

/** What became of one person, on the call's page. */
export function placeWords(p: Pick<GroupPerson, "state">, live: boolean): string {
  switch (p.state) {
    case "RINGING": return trc("Ringing", "call");
    case "MISSED": return tr("Did not answer");
    case "DECLINED": return tr("Declined");
    case "BUSY": return tr("On another call");
    case "DND": return tr("Not taking calls");
    case "REMOVED": return tr("Removed by the host");
    case "LEFT": return live ? tr("Left the call") : tr("Was on the call");
    default: return live ? tr("On the call") : tr("Was on the call");
  }
}
