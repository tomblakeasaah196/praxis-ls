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
